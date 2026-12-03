"""Bookings split by financial year (decision 2026-12-03): a won deal's revenue in the year it closed is L0, booked at
the actual close date; revenue dated in later financial years is L0-X, booked in that year at its revenue date. Every
screen that counts won value uses it; won counts and win rates stay on the close date."""

from datetime import date
from uuid import uuid4

from app.core.db import AsyncSessionLocal
from app.models.config import FinancialYear
from app.services import bookings
from app.services.reference import load_config
from tests.helpers import API, create_opportunity, current_fy_start, win

OPPS = f"{API}/opportunities"


async def _next_fy() -> str:
    start = current_fy_start()
    fy = FinancialYear(id=uuid4(), label="FY-next", start_date=date(start.year + 1, 4, 1),
                       end_date=date(start.year + 2, 3, 31), is_active=True)
    async with AsyncSessionLocal() as db:
        db.add(fy)
        await db.commit()
    return str(fy.id)


async def _won_over_two_years(seller, ids) -> tuple[dict, str]:
    """Won today for 100,000, with 40,000 of its revenue in Q1 of next financial year (the system row keeps 60,000)."""
    next_fy = await _next_fy()
    opp = await create_opportunity(seller, ids, provisional_value=100_000, expected_close_date=date.today().isoformat())
    await win(seller, opp["id"], ids)
    later = {"description": "Year 2", "fy_id": next_fy, "revenue_type_id": str(ids["REVENUE_STREAM:Hardware"]),
             "period_type": "Quarter", "period": 1, "amount": 40_000}
    resp = await seller.post(f"{OPPS}/{opp['id']}/revenue", json=later)
    assert resp.status_code == 201, resp.text
    return opp, next_fy


def _kpi(body: dict, key: str):
    return next(k["value"] for k in body["kpis"] if k["key"] == key)


async def test_split_rules(seeded_db):
    async with AsyncSessionLocal() as db:
        cfg = await load_config(db)
    close = date.today()
    # A close date after every configured year has no known year end: everything is L0.
    far = date(close.year + 5, 1, 1)
    assert bookings.split(cfg, far, 100.0, [(far, 60.0), (date(far.year + 3, 1, 1), 40.0)]) == ((far, 100.0, "L0"),)
    next_start = date(current_fy_start().year + 1, 4, 1)
    await _next_fy()
    async with AsyncSessionLocal() as db:
        cfg = await load_config(db)
    parts = bookings.split(cfg, close, 100.0, [(close, 60.0), (next_start, 30.0), (date(next_start.year + 1, 6, 1), 10.0)])
    # L0 = value - L0-X; every later year (configured or not) is L0-X.
    assert parts == ((close, 60.0, "L0"), (next_start, 30.0, "L0-X"), (date(next_start.year + 1, 6, 1), 10.0, "L0-X"))
    assert bookings.split(cfg, None, 100.0, []) == ()


async def test_performance_books_each_year_its_part(seller, head, seeded_db):
    opp, next_fy = await _won_over_two_years(seller, seeded_db)
    this_year = (await head.get(f"{API}/dashboards/performance")).json()
    assert _kpi(this_year, "booked") == 60_000 and _kpi(this_year, "won") == 1
    later = (await head.get(f"{API}/dashboards/performance", params={"fy_id": next_fy})).json()
    # The later year books the L0-X revenue in its Q1, but it is not a new win.
    assert _kpi(later, "booked") == 40_000 and _kpi(later, "won") == 0
    assert later["quarterly"][0]["value"] == 40_000 and later["quarterly"][1]["value"] == 0

    # The drill behind the later year's bookings lists the deal.
    listed = (await head.get(OPPS, params={"state": "won", "booked_period": next_fy})).json()
    assert [o["id"] for o in listed["items"]] == [opp["id"]]
    assert (await head.get(OPPS, params={"state": "won", "closed_period": next_fy})).json()["total"] == 0


async def test_pipeline_and_reports_use_the_split(seller, head, seeded_db):
    _, next_fy = await _won_over_two_years(seller, seeded_db)
    pipe = (await head.get(f"{API}/dashboards/pipeline")).json()
    assert next(b for b in pipe["closed"] if b["key"] == "won")["value"] == 60_000
    later_pipe = (await head.get(f"{API}/dashboards/pipeline", params={"fy_id": next_fy})).json()
    assert later_pipe["quarters"][0]["won"] == 40_000

    report = (await head.get(f"{API}/reports/closed-won", params={"fy_id": next_fy})).json()
    [row] = report["rows"]
    assert row["funnel"] == "L0-X" and row["value"] == 40_000
    assert {k["key"]: k["value"] for k in report["kpis"]} == {"count": 0, "value": 40_000}


async def test_funnel_matrix_places_l0_and_l0x(seller, seeded_db):
    _, next_fy = await _won_over_two_years(seller, seeded_db)
    m = (await seller.get(f"{API}/dashboards/funnel-matrix", params={"outcome": "won", "all_years": "true"})).json()
    cells = {(r["bucket"], k): c for r in m["pivot"] if r["kind"] == "row" for k, c in r["cells"].items()}
    this_fy = str(seeded_db["fy"])
    assert cells[("L0", this_fy)] == {"count": 1, "value": 60_000}
    assert cells[("L0-X", next_fy)] == {"count": 1, "value": 40_000}
    assert m["deal_count"] == 1 and sorted(d["funnel"] for d in m["detail"]) == ["L0", "L0-X"]
