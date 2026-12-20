"""Ask CRMpulse resolution (docs/AI_ASSISTANT.md 8.4): period words against the fiscal calendar, names to ids inside
the caller's scope, Clarify on ambiguous or unknown names, and choices re-checked."""

from datetime import date
from uuid import uuid4

import pytest

from app.api.deps import build_scope
from app.core.db import AsyncSessionLocal
from app.models.accounts import Account
from app.models.config import AppSettings, FinancialYear
from app.models.users import User
from app.services.assistant.errors import Clarify
from app.schemas.enums import LookupCategory
from app.services.assistant.params import ClassificationParam, Period, Who
from app.services.assistant.periods import match_fy, resolve_period
from app.services.assistant.resolve import Resolver
from app.services.reference import ConfigSnapshot, load_config


def _cfg() -> ConfigSnapshot:
    years = [FinancialYear(id=uuid4(), label=f"FY{y % 100:02d}-{(y + 1) % 100:02d}", start_date=date(y, 4, 1),
                           end_date=date(y + 1, 3, 31), is_active=True) for y in (2025, 2026, 2027)]
    settings = AppSettings(id=uuid4(), company_name="X", current_fy_id=years[1].id, engagement_inactivity_months=6,
                           account_stale_days=60)
    return ConfigSnapshot(settings=settings, sub_stages={}, rates={}, financial_years=years, classifications=[],
                          values={}, value_links={})


TODAY = date(2026, 12, 11)  # FY26-27, Q3 (Oct-Dec), FY month 9


@pytest.mark.parametrize("relative,label,quarters,months", [
    ("this_quarter", "Q3 FY26-27", (3,), ()),
    ("last_quarter", "Q2 FY26-27", (2,), ()),
    ("next_quarter", "Q4 FY26-27", (4,), ()),
    ("this_month", "Dec 2026", (), (9,)),
    ("last_month", "Nov 2026", (), (8,)),
    ("this_fy", "FY26-27", (), ()),
    ("last_fy", "FY25-26", (), ()),
    ("next_fy", "FY27-28", (), ()),
    ("ytd", "FY26-27 year to date", (), tuple(range(1, 10))),
])
def test_relative_periods(relative, label, quarters, months):
    p = resolve_period(_cfg(), Period(relative=relative), today=TODAY)
    assert (p.label, p.quarters, p.months) == (label, quarters, months)


def test_default_period_is_this_quarter_and_quarters_cross_years():
    cfg = _cfg()
    assert resolve_period(cfg, None, today=TODAY).label == "Q3 FY26-27"
    # Q1 -> last quarter is Q4 of the previous year; Q4 -> next quarter is Q1 of the next one.
    assert resolve_period(cfg, Period(relative="last_quarter"), today=date(2026, 5, 2)).label == "Q4 FY25-26"
    assert resolve_period(cfg, Period(relative="next_quarter"), today=date(2027, 2, 2)).label == "Q1 FY27-28"
    assert resolve_period(cfg, Period(relative="last_month"), today=date(2026, 4, 9)).label == "Mar 2026"


def test_explicit_periods_month_names_and_fy_labels():
    cfg = _cfg()
    assert resolve_period(cfg, Period(fy="FY 2025-26", quarter=2), today=TODAY).label == "Q2 FY25-26"
    may = resolve_period(cfg, Period(month="May"), today=TODAY)  # calendar May = FY month 2
    assert may.months == (2,) and may.label == "May 2026" and may.dash_quarter == 1 and may.widened
    assert resolve_period(cfg, Period(fy="fy27-28", month=1), today=TODAY).label == "Jan 2028"
    assert resolve_period(cfg, Period(month="march"), today=TODAY).months == (12,)
    for text in ("FY26-27", "2026-27", "FY2026-27", "fy 26/27", "2026"):
        assert match_fy(cfg, text).label == "FY26-27", text


def test_unknown_or_missing_years_ask_back():
    cfg = _cfg()
    with pytest.raises(Clarify) as err:
        resolve_period(cfg, Period(fy="FY19-20"), today=TODAY)
    assert err.value.param == "period" and {o.label for o in err.value.options} == {"FY25-26", "FY26-27", "FY27-28"}
    cfg.settings.current_fy_id = cfg.financial_years[0].id  # FY25-26 current: no FY24-25 is configured
    with pytest.raises(Clarify):
        resolve_period(cfg, Period(relative="last_fy"), today=TODAY)
    # The user's pick comes back as an id and is used (an unknown id is ignored).
    chosen = cfg.financial_years[0]
    assert resolve_period(cfg, Period(fy="FY19-20"), today=TODAY, chosen_fy_id=str(chosen.id)).fy.id == chosen.id


async def _resolver(ids, user: str, **kw) -> Resolver:
    db = AsyncSessionLocal()
    scope = await build_scope(db, await db.get(User, ids[user]))
    return Resolver(db=db, cfg=await load_config(db), scope=scope, **kw)


async def _add_account(name: str, ids, hidden: bool = False):
    from datetime import UTC, datetime

    async with AsyncSessionLocal() as db:
        now = datetime.now(UTC)
        db.add(Account(id=uuid4(), code=f"ACC-{uuid4().hex[:6]}", name=name, owner_id=ids["seller"], hq="Muscat",
                       geography_id=None, region_id=None, currency="USD", is_strategic=False, account_status="Approved",
                       lifecycle_status="Customer", engagement_status="Active", created_by=ids["seller"],
                       created_at=now, updated_at=now, is_hidden=hidden))
        await db.commit()


async def test_account_names_match_exact_then_prefix_then_contains(seeded_db):
    ids = seeded_db
    for name in ("Acme Oman LLC", "Acme Gulf Trading", "Hidden Acme", "Zenith Bank"):
        await _add_account(name, ids, hidden=name.startswith("Hidden"))
    r = await _resolver(ids, "seller")
    try:
        assert (await r.account("abc bank"))[1] == "ABC Bank"  # exact, any case
        assert (await r.account("zenith"))[1] == "Zenith Bank"  # starts with
        with pytest.raises(Clarify) as err:
            await r.account("acme")
        # Two Acmes to choose from; the hidden one is never offered (same accounts as the Accounts screen).
        assert err.value.param == "account" and {o.label for o in err.value.options} == {"Acme Oman LLC", "Acme Gulf Trading"}
        assert (await r.account("Acme Oman"))[1] == "Acme Oman LLC"  # normalized: the LLC suffix doesn't matter
        with pytest.raises(Clarify) as err:
            await r.account("Globex")
        assert err.value.prompt.startswith("No account matching 'Globex'")
        with pytest.raises(Clarify):
            await r.account("Hidden Acme")  # hidden = not found
    finally:
        await r.db.close()

    r = await _resolver(ids, "seller", choices={"account": str(ids["account"])})
    try:
        assert (await r.account("acme"))[0] == ids["account"]  # the pick wins, re-checked
    finally:
        await r.db.close()
    r = await _resolver(ids, "seller", choices={"account": str(uuid4())})
    try:
        with pytest.raises(Clarify):
            await r.account("acme")
    finally:
        await r.db.close()


async def test_people_are_matched_inside_the_scope_only(seeded_db):
    ids = seeded_db
    r = await _resolver(ids, "manager")
    try:
        who = await r.who(Who(kind="person", name="seller"))
        assert who.owner_id == ids["seller"] and who.label == "Seller"
        with pytest.raises(Clarify) as err:
            await r.who(Who(kind="person", name="Seller2"))  # another branch: not found, never "no access"
        assert "No person matching" in err.value.prompt
        assert (await r.who(None)).kind == "my_team"  # a manager's default
    finally:
        await r.db.close()
    r = await _resolver(ids, "seller", choices={"who": str(ids["seller2"])})
    try:
        with pytest.raises(Clarify):
            await r.who(None)  # a chosen id outside the scope is refused
        r.choices = {}
        assert (await r.who(None)).kind == "me"  # a salesperson's default
    finally:
        await r.db.close()


async def test_people_follow_the_callers_visibility_grants(seeded_db):
    """Someone who sees all sales data (all-data grant or opportunity.edit_all, like the screens) can name anyone;
    one with a grant on a single organization can name that organization's people only."""
    ids = seeded_db
    r = await _resolver(ids, "manager")
    try:
        r.scope.permissions = r.scope.permissions | {"opportunity.edit_all"}
        who = await r.who(Who(kind="person", name="Seller2"))  # another branch, now visible
        assert who.owner_id == ids["seller2"]
    finally:
        await r.db.close()


async def test_configuration_names(seeded_db):
    ids = seeded_db
    r = await _resolver(ids, "head")
    try:
        assert r.geography("middle east")[0] == ids["geo:ME"]
        assert r.region("uae")[0] == ids["reg:UAE"]
        with pytest.raises(Clarify):
            r.region("India South", geography_id=ids["geo:ME"])  # not a region of that geography
        cls = r.classification(ClassificationParam(code="sbu", value="digital"))
        assert cls[:2] == (ids["cls:SBU"], ids["val:DIGITAL"]) and cls[2].endswith("Digital")
        assert r.lookup("lead_source", LookupCategory.LEAD_SOURCE, "lead source", "web")[1] == "Website"
    finally:
        await r.db.close()
