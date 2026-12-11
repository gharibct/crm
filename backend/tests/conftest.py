import os
import tempfile
from datetime import UTC, date, datetime
from uuid import uuid4

# Must be set before `app` is imported: settings and the engine are built at import time.
_DB_FILE = os.path.join(tempfile.mkdtemp(), "test.db").replace(os.sep, "/")
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_DB_FILE}"
os.environ["ENABLE_SCHEDULER"] = "false"
os.environ["DOCUMENT_STORAGE_DIR"] = tempfile.mkdtemp()
os.environ["AUTH_TYPE"] = "no_password"

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.core.db import AsyncSessionLocal, Base, engine  # noqa: E402
from app.core.session import SESSION_COOKIE_NAME, create_session_token  # noqa: E402
from app.crud.users import user_crud  # noqa: E402
from app.main import app  # noqa: E402
from app.models.accounts import Account, Contact  # noqa: E402
from app.models.config import AppSettings, Currency, FinancialYear  # noqa: E402
from app.models.access import (  # noqa: E402
    CorporateTeam,
    CorporateTeamMember,
    SalesOrganization,
    VisibilityProfile,
)
from app.models.sales_structure import (  # noqa: E402
    ClassificationValue,
    ClassificationValueLink,
    Geography,
    Region,
    RegionAccountApprover,
)
from app.models.users import User  # noqa: E402
from app.schemas.enums import RoleCode  # noqa: E402
from app.schemas.users import UserCreate  # noqa: E402
from app.services.access import rebuild_effective_access  # noqa: E402
from scripts.baseline import seed_baseline  # noqa: E402

# (key, role) - one row per fixture user. seller2 / manager2 exist to prove scoping; geohead is a salesperson
# reporting straight to the Sales Head (a peer branch of manager / manager2).
_USERS = {
    "admin": RoleCode.ADMIN,
    "head": RoleCode.SALES_HEAD,
    "manager": RoleCode.SALES_MANAGER,
    "manager2": RoleCode.SALES_MANAGER,
    "seller": RoleCode.SALESPERSON,
    "seller2": RoleCode.SALESPERSON,
    "geohead": RoleCode.SALESPERSON,
    "presales": RoleCode.PRESALES,
    "finance": RoleCode.FINANCE,
}

# Sales User -> reporting manager (None = the Sales Head).
_REPORTS_TO = {"head": None, "manager": "head", "seller": "manager", "manager2": "head", "seller2": "manager2",
               "geohead": "head"}

# classification code -> [(value code, name, parent value code)]
_VALUES = {
    "SBU": [("DIGITAL", "Digital", None), ("INFRA", "Infrastructure", None)],
    "PRACTICE": [("AI", "AI & Data", None), ("CLOUD", "Cloud", None)],
    "OFFERING": [("GENAI", "GenAI Assistant", None), ("MIGRATION", "Cloud Migration", None)],
    "PRODUCT": [("MAXIMO", "IBM Maximo", None), ("SAPS4", "SAP S/4HANA", None)],
    "VERTICAL": [("BANKING", "Banking", None), ("ENERGY", "Energy", None)],
}


@pytest.fixture(autouse=True)
async def seeded_db():
    """Fresh schema + baseline config + a small sales world for every test.

    Sales Organization GLOBAL headed by head: manager -> head, seller -> manager, manager2 -> head,
    seller2 -> manager2, geohead -> head. Corporate Users: admin (team EXEC, an all-data profile, read-only),
    presales and finance (no team). Geographies: ME (regions UAE, Oman) and IN (region India South).
    Classifications SBU (mandatory), Practice, Offering (independent of Practice),
    Vertical with two values each. Currencies USD and INR (1 INR = 0.012 USD). The
    current FY (Apr-Mar). Accounts: 'ABC Bank' (Approved, Banking, ME/UAE, owner
    seller, contact 'Asha Rao') and 'Fresh Co' (Fresh). Yields {key: id}."""
    async with engine.connect() as conn:
        # users <-> sales_organizations reference each other (sales_org_id / head_user_id), so the previous test's
        # rows block DROP TABLE in either order while SQLite enforces FKs. The pragma only applies outside a
        # transaction, hence connect() + explicit commit.
        await conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
        await conn.commit()
        await conn.exec_driver_sql("PRAGMA foreign_keys=ON")

    ids: dict[str, object] = {}
    async with AsyncSessionLocal() as db:
        base = await seed_baseline(db)
        for name, stage_id in base.stages.items():
            ids[f"stage:{name}"] = stage_id
        for (category, label), lookup_id in base.lookups.items():
            ids[f"{category.value}:{label}"] = lookup_id
        for code, cls_id in base.classifications.items():
            ids[f"cls:{code}"] = cls_id
        for key, code in _USERS.items():
            user = await user_crud.create(
                db,
                UserCreate(
                    ldap_username=key, full_name=key.title(), email=f"{key}@example.com", role_id=base.roles[code]
                ),
            )
            ids[key] = user.id
        db.add(Currency(id=uuid4(), code="INR", symbol="₹", rate_to_usd=0.012, is_active=True))

        today = date.today()
        fy_start = date(today.year if today.month >= 4 else today.year - 1, 4, 1)
        fy = FinancialYear(
            id=uuid4(), label="FY-current", start_date=fy_start, end_date=date(fy_start.year + 1, 3, 31), is_active=True
        )
        db.add(fy)
        ids["fy"] = fy.id

        now = datetime.now(UTC)
        for key, name in (("geo:ME", "Middle East"), ("geo:IN", "India")):
            geo = Geography(id=uuid4(), code=key[4:], name=name, description=None, is_active=True,
                            created_by=None, updated_by=None, created_at=now, updated_at=now)
            db.add(geo)
            ids[key] = geo.id
        await db.flush()
        for key, name, geo in (("reg:UAE", "UAE", "geo:ME"), ("reg:OMAN", "Oman", "geo:ME"), ("reg:SOUTH", "India South", "geo:IN")):
            region = Region(id=uuid4(), code=key[4:], name=name, geography_id=ids[geo], description=None,
                            is_active=True, created_by=None, updated_by=None, created_at=now, updated_at=now)
            db.add(region)
            ids[key] = region.id
        await db.flush()
        # Account approvers by region (decision 2026-12-11): UAE has two (manager, head), Oman the manager, India
        # South none (its accounts fall back to account.approve: Administrator).
        for reg, approver in (("reg:UAE", "manager"), ("reg:UAE", "head"), ("reg:OMAN", "manager")):
            db.add(RegionAccountApprover(id=uuid4(), region_id=ids[reg], user_id=ids[approver], created_at=now))
        org = SalesOrganization(id=uuid4(), code="GLOBAL", name="Global Sales", head_user_id=ids["head"],
                                is_active=True, created_at=now, updated_at=now)
        db.add(org)
        await db.flush()
        ids["org"] = org.id
        for key, boss in _REPORTS_TO.items():
            user = await db.get(User, ids[key])
            user.user_type, user.sales_org_id, user.reports_to_id = "SALES", org.id, ids[boss] if boss else None
        for key in ("admin", "presales", "finance"):
            (await db.get(User, ids[key])).user_type = "CORPORATE"
        everything = VisibilityProfile(id=uuid4(), code="DV-ALL", name="Executive Management", hierarchy_visibility=False,
                                       all_data=True, is_active=True, created_at=now, updated_at=now)
        db.add(everything)
        await db.flush()
        exec_team = CorporateTeam(id=uuid4(), code="EXEC", name="Executive Management", visibility_profile_id=everything.id,
                                  is_active=True, created_at=now, updated_at=now)
        db.add(exec_team)
        await db.flush()
        db.add(CorporateTeamMember(id=uuid4(), team_id=exec_team.id, user_id=ids["admin"]))
        ids["profile:all"], ids["team:exec"] = everything.id, exec_team.id
        for cls_code, values in _VALUES.items():
            for order, (code, name, parent) in enumerate(values, start=1):
                value = ClassificationValue(id=uuid4(), classification_id=ids[f"cls:{cls_code}"], code=code, name=name,
                                            description=None, sort_order=order, is_active=True)
                db.add(value)
                await db.flush()
                ids[f"val:{code}"] = value.id
                if parent:
                    db.add(ClassificationValueLink(id=uuid4(), value_id=value.id, parent_value_id=ids[f"val:{parent}"]))

        for key, code, name, status_, vertical in (("account", "ACC-T-1", "ABC Bank", "Approved", "val:BANKING"),
                                                   ("fresh_account", "ACC-T-2", "Fresh Co", "Pending Approval", None)):
            account = Account(
                id=uuid4(), code=code, name=name, owner_id=ids["seller"], account_type_id=None, parent_account_id=None,
                hq="Dubai", geography_id=ids["geo:ME"], region_id=ids["reg:UAE"],
                vertical_value_id=ids[vertical] if vertical else None, phone=None, website=None, currency="USD",
                billing_address=None, description=None, is_strategic=False, account_status=status_,
                lifecycle_status="Prospect", engagement_status="Active", last_interaction_date=None,
                verified_customer_since=None, created_by=ids["seller"], created_at=now, updated_at=now,
                # "Fresh Co" is a not-yet-approved account its creator has sent for approval (the Home queue shows it).
                submitted_at=now if status_ == "Pending Approval" else None,
            )
            db.add(account)
            ids[key] = account.id
        await db.flush()
        contact = Contact(
            id=uuid4(), code="CON-T-1", account_id=ids["account"], first_name="Asha", last_name="Rao",
            designation="CIO", department_id=ids["DEPARTMENT:IT"], email="asha@abc.example", mobile=None, office_phone=None,
            account_role_id=None, status="Active", remarks=None, created_by=ids["seller"], created_at=now, updated_at=now,
        )
        db.add(contact)
        ids["contact"] = contact.id
        await db.flush()
        settings_row = await db.get(AppSettings, base.settings_id)
        settings_row.current_fy_id = fy.id
        await rebuild_effective_access(db)
        await db.commit()
    return ids


def _client(user_id=None) -> AsyncClient:
    cookies = {SESSION_COOKIE_NAME: create_session_token(user_id)} if user_id else {}
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"X-API-Key": settings.api_key},
        cookies=cookies,
    )


@pytest.fixture
async def client():
    """Anonymous client (API key only, no session)."""
    async with _client() as c:
        yield c


@pytest.fixture
def as_user(seeded_db):
    """`async with as_user("manager") as c:` -> client signed in as that fixture user."""

    def make(key: str) -> AsyncClient:
        return _client(seeded_db[key])

    return make


def _fixture(key: str):
    @pytest.fixture(name=key)
    async def _f(as_user):
        async with as_user(key) as c:
            yield c

    return _f


admin = _fixture("admin")
head = _fixture("head")
manager = _fixture("manager")
manager2 = _fixture("manager2")
seller = _fixture("seller")
seller2 = _fixture("seller2")
presales = _fixture("presales")
geohead = _fixture("geohead")
finance = _fixture("finance")
