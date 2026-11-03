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
from app.models.config import AppSettings, Dimension, DimensionValue, FinancialYear  # noqa: E402
from app.models.customers import Account  # noqa: E402
from app.models.org import OrgUnit, OrgUnitMember  # noqa: E402
from app.schemas.enums import RoleCode  # noqa: E402
from app.schemas.users import UserCreate  # noqa: E402
from scripts.baseline import seed_baseline  # noqa: E402

# (key, role) - one row per fixture user. seller2 / manager2 exist to prove scoping.
_USERS = {
    "admin": RoleCode.ADMIN,
    "head": RoleCode.SALES_HEAD,
    "manager": RoleCode.SALES_MANAGER,
    "manager2": RoleCode.SALES_MANAGER,
    "seller": RoleCode.SALESPERSON,
    "seller2": RoleCode.SALESPERSON,
    "presales": RoleCode.PRESALES,
}


@pytest.fixture(autouse=True)
async def seeded_db():
    """Fresh schema + baseline config + a small sales world for every test.

    Org: root <- unit_a (manager; member seller) and unit_b (manager2; member
    seller2). One mandatory 'Geography' dimension (India / Middle East), one
    optional 'Vertical' (Banking / Energy), the current FY (Apr–Mar) and one
    account. Yields {key: id} for users and everything else created here."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)

    ids: dict[str, object] = {}
    async with AsyncSessionLocal() as db:
        base = await seed_baseline(db)
        for name, stage_id in base.stages.items():
            ids[f"stage:{name}"] = stage_id
        for (category, label), lookup_id in base.lookups.items():
            ids[f"{category.value}:{label}"] = lookup_id
        for key, code in _USERS.items():
            user = await user_crud.create(
                db,
                UserCreate(
                    ldap_username=key, full_name=key.title(), email=f"{key}@example.com", role_id=base.roles[code]
                ),
            )
            ids[key] = user.id

        today = date.today()
        fy_start = date(today.year if today.month >= 4 else today.year - 1, 4, 1)
        fy = FinancialYear(
            id=uuid4(), label="FY-current", start_date=fy_start, end_date=date(fy_start.year + 1, 3, 31), is_active=True
        )
        db.add(fy)
        ids["fy"] = fy.id

        now = datetime.now(UTC)
        for key, parent in (("root", None), ("unit_a", "root"), ("unit_b", "root")):
            unit = OrgUnit(
                id=uuid4(), name=key, code=key.upper(), parent_id=ids.get(parent), description=None, is_active=True,
                created_at=now, updated_at=now,
            )
            db.add(unit)
            await db.flush()
            ids[key] = unit.id
        for unit, user, role in (
            ("unit_a", "manager", "MANAGER"), ("unit_a", "seller", "MEMBER"),
            ("unit_b", "manager2", "MANAGER"), ("unit_b", "seller2", "MEMBER"),
        ):
            db.add(OrgUnitMember(id=uuid4(), org_unit_id=ids[unit], user_id=ids[user], member_role=role))

        for order, (name, mandatory, labels) in enumerate(
            (("Geography", True, ("India", "Middle East")), ("Vertical", False, ("Banking", "Energy"))), start=1
        ):
            dim = Dimension(id=uuid4(), name=name, description=None, sort_order=order, is_active=True, is_mandatory=mandatory)
            db.add(dim)
            await db.flush()
            ids[f"dim:{name}"] = dim.id
            for i, label in enumerate(labels, start=1):
                value = DimensionValue(id=uuid4(), dimension_id=dim.id, label=label, sort_order=i, is_active=True)
                db.add(value)
                ids[f"val:{label}"] = value.id

        account = Account(
            id=uuid4(), name="ABC Bank", industry="Banking", geography="Middle East", owner_id=ids["seller"],
            email=None, phone=None, city="Dubai", remarks=None, created_at=now, updated_at=now,
        )
        db.add(account)
        ids["account"] = account.id
        await db.flush()
        settings_row = await db.get(AppSettings, base.settings_id)
        settings_row.current_fy_id = fy.id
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
