"""Revenue planning (decision 2026-12-17, services/revenue_planning.py): Split revenue replaces a line's projected rows
in one go; a new expected close date moves the projected rows dated after today by whole months; a line's new value
scales its projected rows in proportion. Screens must send the rows the user confirmed; other paths apply the proposal."""

from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.opportunity import OpportunityRevenueTerm
from app.services.revenue_planning import add_months, month_end, months_between, scale_amounts
from tests.helpers import API, create_opportunity, line, move

URL = f"{API}/opportunities"
TODAY = date.today()


def _iso(d: date) -> str:
    return d.isoformat()


def _row(ids, line_id: str, amount: float, when: date, description: str = "Milestone") -> dict:
    return {"line_item_id": line_id, "description": description, "revenue_type_id": str(ids["REVENUE_STREAM:One-time"]),
            "revenue_date": _iso(when), "amount": amount}


async def _lines(c, opp_id: str) -> list[dict]:
    return (await c.get(f"{URL}/{opp_id}/line-items")).json()


async def _items(c, opp_id: str) -> list[tuple[str, float]]:
    return [(r["revenue_date"], r["amount"]) for r in (await c.get(f"{URL}/{opp_id}/revenue")).json()["items"]]


async def _scheduled(c, ids, value: float = 100_000, rows: list[tuple[float, date]] = ()) -> tuple[dict, str]:
    opp = await create_opportunity(c, ids, provisional_value=value)
    line_id = (await _lines(c, opp["id"]))[0]["id"]
    for n, (a, d) in enumerate(rows, 1):  # one by one: a split must fill the line, these may leave part of it
        resp = await c.post(f"{URL}/{opp['id']}/revenue", json=_row(ids, line_id, a, d, f"M{n}"))
        assert resp.status_code == 201, resp.text
    return opp, line_id


# --- Pure rules --------------------------------------------------------------------------------------------------------


async def test_month_arithmetic():
    assert add_months(date(2027, 1, 31), 1) == date(2027, 2, 28)
    assert add_months(date(2027, 2, 28), 1) == date(2027, 3, 31)  # a month-end stays a month-end
    assert add_months(date(2027, 1, 15), -2) == date(2026, 11, 15)
    assert add_months(date(2027, 1, 30), 1) == date(2027, 2, 28)
    assert months_between(date(2026, 6, 15), date(2026, 8, 2)) == 2
    assert months_between(date(2027, 1, 1), date(2026, 12, 31)) == -1
    assert month_end(date(2028, 2, 3)) == date(2028, 2, 29)


async def test_scale_amounts():
    assert scale_amounts([30_000, 70_000], 150_000) == [45_000, 105_000]
    assert sum(scale_amounts([1, 1, 1], 100)) == 100
    assert scale_amounts([0, 0], 50) == [0, 0]


# --- Split revenue -----------------------------------------------------------------------------------------------------


async def test_plan_replaces_projected_rows(seller, seeded_db):
    ids = seeded_db
    later = month_end(TODAY + timedelta(days=60))
    opp, line_id = await _scheduled(seller, ids, rows=[(10_000, later)])
    plan = {"line_item_ids": [line_id], "rows": [_row(ids, line_id, 25_000, add_months(later, n)) for n in range(4)]}
    resp = await seller.post(f"{URL}/{opp['id']}/revenue/plan", json=plan)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert [r["amount"] for r in body["items"]] == [25_000] * 4 and body["unscheduled"] == 0


async def test_lines_report_what_the_system_rows_hold(seller, seeded_db):
    """The Overview flags a line whose revenue people haven't scheduled in full: `system_total` is what's left."""
    ids = seeded_db
    later = month_end(TODAY + timedelta(days=60))
    opp, line_id = await _scheduled(seller, ids, rows=[(30_000, later)])
    assert (await _lines(seller, opp["id"]))[0]["system_total"] == 70_000
    plan = {"line_item_ids": [line_id], "rows": [_row(ids, line_id, 50_000, later), _row(ids, line_id, 50_000, add_months(later, 1))]}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue/plan", json=plan)).status_code == 200
    line = (await _lines(seller, opp["id"]))[0]
    assert line["system_total"] == 0 and line["scheduled_total"] == 100_000


async def test_plan_keeps_recognized_and_checks_the_line(seller, seeded_db):
    ids = seeded_db
    opp, line_id = await _scheduled(seller, ids, rows=[(40_000, TODAY - timedelta(days=40)), (20_000, TODAY + timedelta(days=40))])
    async with AsyncSessionLocal() as db:  # Recognized comes only from migrated data
        await db.execute(update(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp["id"]), OpportunityRevenueTerm.description == "M1")
            .values(status="Recognized"))
        await db.commit()
    url = f"{URL}/{opp['id']}/revenue/plan"
    for wrong in (70_000, 50_000):  # the line can schedule 60,000: a split must be exactly that, not more or less
        resp = await seller.post(url, json={"line_item_ids": [line_id], "rows": [_row(ids, line_id, wrong, TODAY)]})
        assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_SPLIT_UNEQUAL", resp.text
    resp = await seller.post(url, json={"line_item_ids": [line_id], "rows": [_row(ids, line_id, 60_000, TODAY)]})
    assert resp.status_code == 200, resp.text
    assert sorted(r["amount"] for r in resp.json()["items"]) == [40_000, 60_000]


async def test_plan_rows_must_be_on_the_chosen_lines(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=[line(ids, 60_000), line(ids, 40_000, sbu="INFRA", product="MAXIMO")])
    first, second = (await _lines(seller, opp["id"]))
    resp = await seller.post(f"{URL}/{opp['id']}/revenue/plan", json={
        "line_item_ids": [first["id"]], "rows": [_row(ids, second["id"], 1_000, TODAY)]})
    assert resp.status_code == 422


async def test_plan_needs_edit_rights(seller, seller2, seeded_db):
    ids = seeded_db
    opp, line_id = await _scheduled(seller, ids)
    body = {"line_item_ids": [line_id], "rows": [_row(ids, line_id, 1_000, TODAY)]}
    assert (await seller2.post(f"{URL}/{opp['id']}/revenue/plan", json=body)).status_code == 404
    assert (await seller2.post(f"{URL}/{opp['id']}/revenue/impact", json={"expected_close_date": _iso(TODAY)})).status_code == 404


# --- Revenue impact ----------------------------------------------------------------------------------------------------


async def test_close_date_moves_future_rows_only(seller, seeded_db):
    ids = seeded_db
    past, future = TODAY - timedelta(days=20), month_end(TODAY + timedelta(days=45))
    opp, line_id = await _scheduled(seller, ids, rows=[(30_000, past), (70_000, future)])
    new_close = add_months(TODAY, 2)
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"expected_close_date": _iso(new_close)})).json()
    assert preview["months"] == 2
    assert [(r["old_date"], r["new_date"]) for r in preview["rows"]] == [(_iso(future), _iso(add_months(future, 2)))]
    assert preview["lines"][0]["other_total"] == 30_000

    # A screen must confirm: nothing is saved without the rows.
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": _iso(new_close), "change_reason": "Test"})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_IMPACT_REQUIRED"
    assert (await seller.get(f"{URL}/{opp['id']}")).json()["expected_close_date"] == opp["expected_close_date"]

    rows = [{"id": r["id"], "revenue_date": r["new_date"], "amount": r["new_amount"]} for r in preview["rows"]]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={
        "expected_close_date": _iso(new_close), "revenue_rows": rows, "revenue_stamp": preview["stamp"], "change_reason": "Test"})
    assert resp.status_code == 200, resp.text
    assert await _items(seller, opp["id"]) == [(_iso(past), 30_000), (_iso(add_months(future, 2)), 70_000)]


async def test_confirmed_rows_can_be_adjusted(seller, seeded_db):
    ids = seeded_db
    future = month_end(TODAY + timedelta(days=45))
    opp, line_id = await _scheduled(seller, ids, rows=[(50_000, future), (50_000, add_months(future, 3))])
    new_close = add_months(TODAY, 1)
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"expected_close_date": _iso(new_close)})).json()
    first, second = preview["rows"]
    # The contract date of the first milestone stays; the second moves as proposed.
    rows = [{"id": first["id"], "revenue_date": first["old_date"], "amount": 50_000}]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={
        "expected_close_date": _iso(new_close), "revenue_rows": rows, "revenue_stamp": preview["stamp"], "change_reason": "Test"})
    assert resp.status_code == 200, resp.text
    assert await _items(seller, opp["id"]) == [(_iso(future), 50_000), (second["new_date"], 50_000)]


async def test_stale_preview_is_refused(seller, seeded_db):
    ids = seeded_db
    future = month_end(TODAY + timedelta(days=45))
    opp, line_id = await _scheduled(seller, ids, rows=[(50_000, future)])
    new_close = add_months(TODAY, 1)
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"expected_close_date": _iso(new_close)})).json()
    await seller.post(f"{URL}/{opp['id']}/revenue", json=_row(ids, line_id, 5_000, future))  # someone adds a row
    rows = [{"id": r["id"], "revenue_date": r["new_date"], "amount": r["new_amount"]} for r in preview["rows"]]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={
        "expected_close_date": _iso(new_close), "revenue_rows": rows, "revenue_stamp": preview["stamp"], "change_reason": "Test"})
    assert resp.status_code == 409 and resp.json()["detail"]["code"] == "REVENUE_CHANGED"


async def test_confirmed_rows_may_not_exceed_the_line(seller, seeded_db):
    ids = seeded_db
    future = month_end(TODAY + timedelta(days=45))
    opp, line_id = await _scheduled(seller, ids, rows=[(50_000, future)])
    new_close = add_months(TODAY, 1)
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"expected_close_date": _iso(new_close)})).json()
    rows = [{"id": preview["rows"][0]["id"], "revenue_date": preview["rows"][0]["new_date"], "amount": 120_000}]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={
        "expected_close_date": _iso(new_close), "revenue_rows": rows, "revenue_stamp": preview["stamp"], "change_reason": "Test"})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_EXCEEDS_LINE"


async def test_line_value_scales_rows_both_ways(seller, seeded_db):
    ids = seeded_db
    future = month_end(TODAY + timedelta(days=45))
    opp, line_id = await _scheduled(seller, ids, rows=[(30_000, future), (30_000, add_months(future, 1))])
    items = [{**line(ids, 150_000), "id": line_id}]
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"line_items": items})).json()
    assert [r["new_amount"] for r in preview["rows"]] == [45_000, 45_000]  # 60% scheduled stays 60%
    assert (preview["lines"][0]["old_value"], preview["lines"][0]["new_value"]) == (100_000, 150_000)
    rows = [{"id": r["id"], "revenue_date": r["new_date"], "amount": r["new_amount"]} for r in preview["rows"]]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"line_items": items, "revenue_rows": rows, "revenue_stamp": preview["stamp"], "change_reason": "Test"})
    assert resp.status_code == 200, resp.text
    tab = (await seller.get(f"{URL}/{opp['id']}/revenue")).json()
    assert (tab["total"], tab["auto_scheduled"]) == (90_000, 60_000)

    # Down again, with no screen (PUT /line-items): applied as proposed.
    assert (await seller.put(f"{URL}/{opp['id']}/line-items", json=[{**line(ids, 50_000), "id": line_id}])).status_code == 200
    assert [a for _, a in await _items(seller, opp["id"])] == [15_000, 15_000]


async def test_recognized_rows_are_fixed_when_scaling(seller, seeded_db):
    ids = seeded_db
    opp, line_id = await _scheduled(seller, ids, rows=[(20_000, TODAY - timedelta(days=40)), (40_000, TODAY + timedelta(days=40))])
    async with AsyncSessionLocal() as db:
        await db.execute(update(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp["id"]), OpportunityRevenueTerm.description == "M1")
            .values(status="Recognized"))
        await db.commit()
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"line_items": [{**line(ids, 180_000), "id": line_id}]})).json()
    # The rest of the line (80,000, half scheduled) becomes 160,000: the projected row doubles.
    assert [(r["editable"], r["new_amount"]) for r in preview["rows"]] == [(False, 20_000), (True, 80_000)]


async def test_stage_change_moves_revenue(seller, seeded_db):
    ids = seeded_db
    future = month_end(TODAY + timedelta(days=45))
    opp, line_id = await _scheduled(seller, ids, rows=[(50_000, future)])
    new_close = add_months(TODAY, 3)
    resp = await move(seller, opp["id"], ids, "Client Meeting / Scope Discussion", expected_close_date=_iso(new_close), change_reason="Test")
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_IMPACT_REQUIRED"
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"expected_close_date": _iso(new_close)})).json()
    rows = [{"id": r["id"], "revenue_date": r["new_date"], "amount": r["new_amount"]} for r in preview["rows"]]
    resp = await move(seller, opp["id"], ids, "Client Meeting / Scope Discussion", expected_close_date=_iso(new_close), change_reason="Test",
                      revenue_rows=rows, revenue_stamp=preview["stamp"])
    assert resp.status_code == 200, resp.text
    assert await _items(seller, opp["id"]) == [(_iso(add_months(future, 3)), 50_000)]


async def test_no_rows_nothing_to_confirm(seller, seeded_db):
    ids = seeded_db
    opp, _ = await _scheduled(seller, ids)
    new_close = _iso(add_months(TODAY, 2))
    preview = (await seller.post(f"{URL}/{opp['id']}/revenue/impact", json={"expected_close_date": new_close})).json()
    assert preview["rows"] == []
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": new_close, "change_reason": "Test"})).status_code == 200
