"""Change history (decision 2026-12-18, services/opportunity_changes.py): a screen that changes the expected close date
or a saved line's value must give the reason; what, when, by whom and why are listed on GET /changes."""

from datetime import date, timedelta

from tests.helpers import API, create_opportunity, first_line_id, line, move

URL = f"{API}/opportunities"
TODAY = date.today()


async def _changes(c, opp_id: str) -> list[dict]:
    resp = await c.get(f"{URL}/{opp_id}/changes")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_close_date_needs_a_reason_and_is_logged(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    new_close = (TODAY + timedelta(days=60)).isoformat()
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": new_close})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "CHANGE_REASON_REQUIRED"
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": new_close, "change_reason": "  "})).status_code == 422
    assert await _changes(seller, opp["id"]) == []

    resp = await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": new_close, "change_reason": " Customer delayed go-live "})
    assert resp.status_code == 200, resp.text
    [row] = await _changes(seller, opp["id"])
    assert (row["field"], row["old_value"], row["new_value"]) == ("expected_close_date", opp["expected_close_date"], new_close)
    assert row["reason"] == "Customer delayed go-live" and row["changed_by_name"] and row["changed_at"]


async def test_unchanged_date_and_other_fields_need_no_reason(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": opp["expected_close_date"], "next_step": "Call"})
    assert resp.status_code == 200, resp.text
    assert await _changes(seller, opp["id"]) == []


async def test_line_value_change_is_logged_per_line(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, provisional_value=100_000)
    line_id = await first_line_id(seller, opp["id"])
    items = [{**line(ids, 150_000), "id": line_id}]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"line_items": items})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "CHANGE_REASON_REQUIRED"

    resp = await seller.patch(f"{URL}/{opp['id']}", json={"line_items": items, "change_reason": "Scope increased"})
    assert resp.status_code == 200, resp.text
    [row] = await _changes(seller, opp["id"])
    assert (row["field"], row["line_number"], row["old_value"], row["new_value"], row["reason"]) == (
        "line_value", 1, "100000.00", "150000.00", "Scope increased")

    # The same value again, or a change of another field of the line, is not a value change.
    again = [{**line(ids, 150_000, description="Renamed"), "id": line_id}]
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"line_items": again})).status_code == 200
    assert len(await _changes(seller, opp["id"])) == 1


async def test_adding_a_line_is_not_a_value_change(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    line_id = await first_line_id(seller, opp["id"])
    items = [{**line(ids, 100_000), "id": line_id}, line(ids, 20_000)]
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"line_items": items})).status_code == 200
    assert await _changes(seller, opp["id"]) == []


async def test_path_without_a_screen_logs_without_a_reason(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    line_id = await first_line_id(seller, opp["id"])
    assert (await seller.put(f"{URL}/{opp['id']}/line-items", json=[{**line(ids, 80_000), "id": line_id}])).status_code == 200
    [row] = await _changes(seller, opp["id"])
    assert (row["old_value"], row["new_value"], row["reason"]) == ("100000.00", "80000.00", None)


async def test_stage_change_with_a_new_close_date_needs_a_reason(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    new_close = (TODAY + timedelta(days=90)).isoformat()
    resp = await move(seller, opp["id"], ids, "Proposal Preparation", expected_close_date=new_close)
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "CHANGE_REASON_REQUIRED"
    resp = await move(seller, opp["id"], ids, "Proposal Preparation", expected_close_date=new_close, change_reason="Budget cycle")
    assert resp.status_code == 200, resp.text
    [row] = await _changes(seller, opp["id"])
    assert (row["field"], row["new_value"], row["reason"]) == ("expected_close_date", new_close, "Budget cycle")


async def test_changes_are_scoped(seller, seller2, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    assert (await seller2.get(f"{URL}/{opp['id']}/changes")).status_code == 404
