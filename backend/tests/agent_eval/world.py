"""The fictional company the capture evals run in. Every name is made up. Builds a fresh schema in whatever database
app.core.db points to, so the caller must have set DATABASE_URL to a throw-away SQLite file before importing `app`."""

from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import build_scope
from app.core.config import settings
from app.core.db import AsyncSessionLocal, Base, engine
from app.crud.users import user_crud
from app.models.access import RolePermission, SalesOrganization
from app.models.accounts import Account, Contact
from app.models.config import AppSettings, Currency, FinancialYear
from app.models.sales_structure import ClassificationValue, Geography, Region
from app.models.users import User
from app.schemas.enums import LookupCategory, RoleCode
from app.schemas.lead import LeadCreate
from app.schemas.opportunity import OpportunityCreate
from app.schemas.users import UserCreate
from app.services import leads as lead_svc
from app.services import opportunities as opp_svc
from app.services.access import rebuild_effective_access
from app.services.reference import load_config
from scripts.baseline import seed_baseline

WRITER = "ravi"
_USERS = {"meera": ("Meera Nair", RoleCode.SALES_HEAD, None), "omar": ("Omar Haddad", RoleCode.SALES_MANAGER, "meera"),
          "ravi": ("Ravi Kumar", RoleCode.SALESPERSON, "omar"), "lina": ("Lina Costa", RoleCode.SALESPERSON, "omar")}
_REGIONS = {"UAE": "Middle East", "Oman": "Middle East", "Saudi Arabia": "Middle East", "India South": "India"}
_VALUES = {"SBU": ["Digital", "Infrastructure"], "PRACTICE": ["AI & Data", "Cloud"],
           "OFFERING": ["GenAI Assistant", "Cloud Migration", "Application Support"], "PRODUCT": ["IBM Maximo", "SAP S/4HANA"],
           "VERTICAL": ["Banking", "Energy", "Healthcare"]}
# account: (region, vertical, owner, contacts)
_ACCOUNTS = {
    "ABC Bank": ("UAE", "Banking", "ravi", [("Asha", "Rao"), ("Imran", "Khan")]),
    "Gulf Energy": ("Oman", "Energy", "ravi", [("Salim", "Harthy")]),
    "Gulf Telecom": ("Oman", None, "lina", [("Nadia", "Farsi")]),
    "Sunrise Hospitals": ("India South", "Healthcare", "ravi", [("Priya", "Menon")]),
    "Delta Logistics": ("UAE", None, "ravi", [("John", "Mathew")]),
}
# name: (account, owner, stage, SBU, offering, value)
_OPPORTUNITIES = {
    "Core banking upgrade": ("ABC Bank", "ravi", "Proposal Submission", "Digital", "Application Support", 400_000),
    "Plant asset management": ("Gulf Energy", "ravi", "Solution Development", "Infrastructure", "Cloud Migration", 250_000),
    "Patient portal": ("Sunrise Hospitals", "ravi", "Opportunity Identification", "Digital", "GenAI Assistant", 120_000),
    "Billing platform": ("Gulf Telecom", "lina", "Proposal Submission", "Digital", "Application Support", 300_000),
}
_LEADS = {"Route planning": ("Delta Logistics", "ravi", "Engaged"), "Branch chatbot": ("ABC Bank", "ravi", "Identified")}


def allow_sqlite_only() -> None:
    if not settings.database_url.startswith("sqlite"):
        raise SystemExit("The evals drop and rebuild the database: they only run on a temporary SQLite file.")


async def build() -> None:
    allow_sqlite_only()
    async with engine.connect() as conn:  # users and sales_organizations refer to each other: see tests/conftest.py
        await conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
        await conn.commit()
        await conn.exec_driver_sql("PRAGMA foreign_keys=ON")
    async with AsyncSessionLocal() as db:
        await _seed(db)
        await db.commit()


async def _seed(db: AsyncSession) -> None:
    now, today = datetime.now(UTC), date.today()
    stamp = {"created_at": now, "updated_at": now}
    base = await seed_baseline(db)
    users: dict[str, User] = {}
    for key, (name, role, _) in _USERS.items():
        users[key] = await user_crud.create(db, UserCreate(ldap_username=key, full_name=name, email=f"{key}@example.com",
                                                           role_id=base.roles[role]))
    for role in (RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER, RoleCode.SALESPERSON):
        for code in ("agent.capture", "agent.review"):
            db.add(RolePermission(id=uuid4(), role_id=base.roles[role], permission_code=code))
    for code, symbol, rate in (("INR", "₹", 0.012), ("AED", "AED", 0.2723), ("OMR", "OMR", 2.6)):
        db.add(Currency(id=uuid4(), code=code, symbol=symbol, rate_to_usd=rate, is_active=True))
    start = date(today.year if today.month >= 4 else today.year - 1, 4, 1)
    for year in (0, 1):
        first = date(start.year + year, 4, 1)
        fy = FinancialYear(id=uuid4(), label=f"FY{first.year % 100}-{first.year % 100 + 1}", start_date=first,
                           end_date=date(first.year + 1, 3, 31), is_active=True)
        db.add(fy)
        if year == 0:
            (await db.get(AppSettings, base.settings_id)).current_fy_id = fy.id
    org = SalesOrganization(id=uuid4(), code="GLOBAL", name="Global Sales", head_user_id=users["meera"].id, is_active=True, **stamp)
    db.add(org)
    await db.flush()
    for key, (_, _, boss) in _USERS.items():
        users[key].user_type, users[key].sales_org_id = "SALES", org.id
        users[key].reports_to_id = users[boss].id if boss else None
    geos, regions, values = {}, {}, {}
    for n, name in enumerate(dict.fromkeys(_REGIONS.values())):
        geos[name] = Geography(id=uuid4(), code=f"G{n}", name=name, description=None, is_active=True, created_by=None, updated_by=None, **stamp)
        db.add(geos[name])
    await db.flush()
    for n, (name, geo) in enumerate(_REGIONS.items()):
        regions[name] = Region(id=uuid4(), code=f"R{n}", name=name, geography_id=geos[geo].id, description=None, is_active=True,
                               created_by=None, updated_by=None, **stamp)
        db.add(regions[name])
    for cls, names in _VALUES.items():
        for order, name in enumerate(names, start=1):
            values[cls, name] = ClassificationValue(id=uuid4(), classification_id=base.classifications[cls], code=f"{cls}{order}", name=name,
                                                    description=None, sort_order=order, is_active=True)
            db.add(values[cls, name])
    await db.flush()
    accounts = {}
    for n, (name, (region, vertical, owner, people)) in enumerate(_ACCOUNTS.items(), start=1):
        accounts[name] = Account(
            id=uuid4(), code=f"ACC-E-{n}", name=name, owner_id=users[owner].id, account_type_id=None, parent_account_id=None, hq=None,
            geography_id=regions[region].geography_id, region_id=regions[region].id,
            vertical_value_id=values["VERTICAL", vertical].id if vertical else None, phone=None, website=None, currency="USD",
            billing_address=None, description=None, is_strategic=False, account_status="Approved", lifecycle_status="Prospect",
            engagement_status="Active", last_interaction_date=None, verified_customer_since=None, created_by=users[owner].id,
            submitted_at=None, **stamp)
        db.add(accounts[name])
        await db.flush()
        for m, (first, last) in enumerate(people, start=1):
            db.add(Contact(id=uuid4(), code=f"CON-E-{n}{m}", account_id=accounts[name].id, first_name=first, last_name=last,
                           designation=None, department_id=base.lookups[LookupCategory.DEPARTMENT, "IT"], email=f"{first.lower()}@customer.example",
                           mobile=None, office_phone=None, account_role_id=None, status="Active", remarks=None, created_by=users[owner].id, **stamp))
    await rebuild_effective_access(db)
    await db.flush()
    cfg = await load_config(db)
    for name, (account, owner, stage, sbu, offering, value) in _OPPORTUNITIES.items():
        await opp_svc.create(db, cfg, await build_scope(db, users[owner]), OpportunityCreate.model_validate({
            "name": name, "account_id": accounts[account].id, "sub_stage_id": base.stages[stage], "currency": "USD",
            "bant_need": "Replace the old system", "next_step": "Call the customer", "expected_close_date": today + timedelta(days=75),
            "classifications": {}, "line_items": [{"sbu_value_id": values["SBU", sbu].id, "item_type": "Services",
                                                   "offering_value_id": values["OFFERING", offering].id, "description": name, "line_value": value}]}))
    for name, (account, owner, stage) in _LEADS.items():
        await lead_svc.create(db, cfg, await build_scope(db, users[owner]), LeadCreate.model_validate({
            "name": name, "account_id": accounts[account].id, "sub_stage_id": base.stages[stage], "currency": "USD", "next_step": "Call",
            "classifications": {str(base.classifications["SBU"]): values["SBU", "Digital"].id}}))
