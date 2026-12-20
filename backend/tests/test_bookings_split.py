"""Bookings under the two measures (decision 2026-12-11, replaces the L0 / L0-X year split of 2026-12-03).

- Sales: a won deal's whole value, booked at its actual close date.
- Revenue: each revenue row at its revenue date; revenue in a later financial year than the close is L0-X while the
  l0x_mode setting is 'later_year_and_extension' (the default), L0 under 'extension_only'.
Won counts and win rates stay on the close date under both."""

from datetime import date
from uuid import uuid4

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.config import AppSettings, FinancialYear
from app.schemas.enums import Measure
from app.services import bookings
from app.services.reference import get_settings, load_config
from tests.helpers import API, create_opportunity, current_fy_start, first_line_id, fy_date, win

OPPS = f"{API}/opportunities"


async def _next_fy() -> str:
    start = current_fy_start()
    fy = FinancialYear(id=uuid4(), label="FY-next", start_date=date(start.year + 1, 4, 1),
                       end_date=date(start.year + 2, 3, 31), is_active=True)
    async with AsyncSessionLocal() as db:
        db.add(fy)
        await db.commit()
    return str(fy.id)


async def _set_l0x_mode(mode: str) -> None:
    async with AsyncSessionLocal() as db:
        await get_settings(db)
        await db.execute(update(AppSettings).values(l0x_mode=mode))
        await db.commit()


async def _won_over_two_years(seller, ids) -> tuple[dict, str]:
    """Won today for 100,000, with 40,000 of its revenue in Q1 of next financial year (the system row keeps 60,000,
    dated today)."""
    next_fy = await _next_fy()
    opp = await create_opportunity(seller, ids, provisional_value=100_000, expected_close_date=date.today().isoformat())
    await win(seller, opp["id"], ids)
    later = {"line_item_id": await first_line_id(seller, opp["id"]), "description": "Year 2", "revenue_date": fy_date(2, years_on=1), "revenue_type_id": str(ids["REVENUE_STREAM:Hardware"]),
             "amount": 40_000}
    resp = await seller.post(f"{OPPS}/{opp['id']}/revenue", json=later)
    assert resp.status_code == 201, resp.text
    return opp, next_fy


def _kpi(body: dict, key: str):
    return next(k["value"] for k in body["kpis"] if k["key"] == key)


async def test_split_rules(seeded_db):
    close = date.today()
    next_start = date(current_fy_start().year + 1, 4, 1)
    await _next_fy()
    async with AsyncSessionLocal() as db:
        cfg = await load_config(db)
    slices = [(close, 60.0), (next_start, 30.0), (date(next_start.year + 1, 6, 1), 10.0)]
    # Sales: the whole value at the close date, whatever the revenue rows say.
    assert bookings.split(cfg, Measure.SALES, close, 100.0, slices) == ((close, 100.0, "L0"),)
    assert bookings.split(cfg, Measure.SALES, close, 100.0, slices, "L0-X") == ((close, 100.0, "L0-X"),)
    # Revenue: each row at its date; every later year (configured or not) is L0-X.
    assert bookings.split(cfg, Measure.REVENUE, close, 100.0, slices) == (
        (close, 60.0, "L0"), (next_start, 30.0, "L0-X"), (date(next_start.year + 1, 6, 1), 10.0, "L0-X"))
    # An extension deal is L0-X throughout; a won deal without revenue rows books its value at the close date.
    assert {c for _, _, c in bookings.split(cfg, Measure.REVENUE, close, 100.0, slices, "L0-X")} == {"L0-X"}
    assert bookings.split(cfg, Measure.REVENUE, close, 100.0, []) == ((close, 100.0, "L0"),)
    # A close date after every configured year has no known year end: nothing is in a later year.
    far = date(close.year + 5, 1, 1)
    assert bookings.split(cfg, Measure.REVENUE, far, 100.0, [(far, 60.0), (date(far.year + 3, 1, 1), 40.0)]) == (
        (far, 60.0, "L0"), (date(far.year + 3, 1, 1), 40.0, "L0"))
    assert bookings.split(cfg, Measure.SALES, None, 100.0, []) == ()

    await _set_l0x_mode("extension_only")
    async with AsyncSessionLocal() as db:
        cfg = await load_config(db)
    assert {c for _, _, c in bookings.split(cfg, Measure.REVENUE, close, 100.0, slices)} == {"L0"}


async def test_performance_books_each_measure(seller, head, seeded_db):
    opp, next_fy = await _won_over_two_years(seller, seeded_db)
    # Revenue: each year books the revenue dated in it.
    this_year = (await head.get(f"{API}/dashboards/performance", params={"measure": "revenue"})).json()
    assert _kpi(this_year, "booked") == 60_000 and _kpi(this_year, "won") == 1
    later = (await head.get(f"{API}/dashboards/performance", params={"fy_id": next_fy, "measure": "revenue"})).json()
    # The later year books its revenue in its Q1, but it is not a new win.
    assert _kpi(later, "booked") == 40_000 and _kpi(later, "won") == 0
    assert later["quarterly"][0]["value"] == 40_000 and later["quarterly"][1]["value"] == 0

    # Sales: the whole value in the close year, nothing later.
    sales = (await head.get(f"{API}/dashboards/performance", params={"measure": "sales"})).json()
    assert _kpi(sales, "booked") == 100_000 and _kpi(sales, "won") == 1
    sales_later = (await head.get(f"{API}/dashboards/performance", params={"fy_id": next_fy, "measure": "sales"})).json()
    assert _kpi(sales_later, "booked") == 0

    # The drill behind the later year's revenue lists the deal; under sales it doesn't.
    listed = (await head.get(OPPS, params={"state": "won", "booked_period": next_fy, "measure": "revenue"})).json()
    assert [o["id"] for o in listed["items"]] == [opp["id"]]
    assert (await head.get(OPPS, params={"state": "won", "booked_period": next_fy, "measure": "sales"})).json()["total"] == 0
    assert (await head.get(OPPS, params={"state": "won", "closed_period": next_fy})).json()["total"] == 0


async def test_pipeline_and_reports_follow_the_measure(seller, head, seeded_db):
    _, next_fy = await _won_over_two_years(seller, seeded_db)
    pipe = (await head.get(f"{API}/dashboards/pipeline", params={"measure": "revenue"})).json()
    assert next(b for b in pipe["closed"] if b["key"] == "won")["value"] == 60_000
    later_pipe = (await head.get(f"{API}/dashboards/pipeline", params={"fy_id": next_fy, "measure": "revenue"})).json()
    assert later_pipe["quarters"][0]["won"] == 40_000
    # Shown apart (decision 2026-12-11): later-year revenue is L0-X under the default setting.
    assert later_pipe["quarters"][0]["won_l0x"] == 40_000 and later_pipe["hero"]["won_l0x"] == 40_000
    assert next(b for b in pipe["closed"] if b["key"] == "won")["value_l0x"] == 0
    sales_pipe = (await head.get(f"{API}/dashboards/pipeline", params={"measure": "sales"})).json()
    assert next(b for b in sales_pipe["closed"] if b["key"] == "won")["value"] == 100_000

    report = (await head.get(f"{API}/reports/closed-won", params={"fy_id": next_fy, "measure": "revenue"})).json()
    [row] = report["rows"]
    assert row["funnel"] == "L0-X" and row["value"] == 40_000
    assert {k["key"]: k["value"] for k in report["kpis"]} == {"count": 0, "value": 40_000, "l0": 0, "l0x": 40_000}

    perf = (await head.get(f"{API}/dashboards/performance", params={"fy_id": next_fy, "measure": "revenue"})).json()
    assert perf["booked_l0x"] == 40_000 and perf["quarterly"][0]["value_l0x"] == 40_000
    sp_params = {"fy_id": next_fy, "measure": "revenue"}
    sp = (await head.get(f"{API}/reports/salesperson-performance", params=sp_params)).json()
    [row] = sp["rows"]
    assert (row["l0"], row["l0x"], row["bookings"]) == (0, 40_000, 40_000)
    sales_sp = (await head.get(f"{API}/reports/salesperson-performance", params={"measure": "sales"})).json()
    [row] = sales_sp["rows"]
    assert (row["l0"], row["l0x"], row["bookings"]) == (100_000, 0, 100_000)


async def test_funnel_matrix_places_by_measure(seller, seeded_db):
    _, next_fy = await _won_over_two_years(seller, seeded_db)
    this_fy = str(seeded_db["fy"])
    params = {"outcome": "won", "all_years": "true"}
    m = (await seller.get(f"{API}/dashboards/funnel-matrix", params={**params, "measure": "revenue"})).json()
    cells = {(r["bucket"], k): c for r in m["pivot"] if r["kind"] == "row" for k, c in r["cells"].items()}
    assert cells[("L0", this_fy)] == {"count": 1, "value": 60_000}
    assert cells[("L0-X", next_fy)] == {"count": 1, "value": 40_000}
    assert m["deal_count"] == 1 and sorted(d["funnel"] for d in m["detail"]) == ["L0", "L0-X"]

    s = (await seller.get(f"{API}/dashboards/funnel-matrix", params={**params, "measure": "sales"})).json()
    cells = {(r["bucket"], k): c for r in s["pivot"] if r["kind"] == "row" for k, c in r["cells"].items()}
    assert cells[("L0", this_fy)] == {"count": 1, "value": 100_000}
    assert ("L0-X", next_fy) not in cells or cells[("L0-X", next_fy)]["value"] == 0

    # extension_only: the later year's revenue stays L0.
    await _set_l0x_mode("extension_only")
    e = (await seller.get(f"{API}/dashboards/funnel-matrix", params={**params, "measure": "revenue"})).json()
    cells = {(r["bucket"], k): c for r in e["pivot"] if r["kind"] == "row" for k, c in r["cells"].items()}
    assert cells[("L0", next_fy)] == {"count": 1, "value": 40_000}
