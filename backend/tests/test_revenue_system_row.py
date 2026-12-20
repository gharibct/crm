"""The hidden system revenue rows and the revenue-based pipeline (decision 2026-12-16): every active line has exactly
one System Generated row, which reports count and the Revenue tab never lists. Together they hold value - the rows
people entered. Revenue always equals the value: services/opportunity_delivery.reconcile_revenue / balance_revenue."""

from datetime import date, timedelta
from uuid import UUID, uuid4

from sqlalchemy import delete, select, update

from app.core.db import AsyncSessionLocal
from app.models.opportunity import Opportunity, OpportunityLineItem, OpportunityRevenueTerm
from app.services.opportunity_delivery import line_shares
from app.services.reference import load_config
from scripts.backfill_system_revenue import backfill
from scripts.patch_line_system_revenue import align_statuses, patch
from scripts.reconcile_revenue import reconcile_all
from tests.helpers import (
    API,
    convert,
    create_lead,
    create_opportunity,
    fy_date,
    line,
    move,
    opportunity_payload,
    unschedule,
)

URL = f"{API}/opportunities"


async def _tab(client, opp_id: str) -> dict:
    return (await client.get(f"{URL}/{opp_id}/revenue")).json()


async def _system(opp_id: str) -> list[tuple[int | None, float]]:
    """(line number, amount) of the hidden rows, straight from the database: the API never lists them."""
    term = OpportunityRevenueTerm
    async with AsyncSessionLocal() as db:
        rows = await db.execute(
            select(OpportunityLineItem.line_number, term.amount)
            .select_from(term).outerjoin(OpportunityLineItem, OpportunityLineItem.id == term.line_item_id)
            .where(term.opportunity_id == UUID(opp_id), term.system_generated.is_(True))
            .order_by(OpportunityLineItem.line_number))
        return [(n, float(a)) for n, a in rows.tuples()]


async def _system_terms(opp_id: str) -> list[OpportunityRevenueTerm]:
    async with AsyncSessionLocal() as db:
        return list((await db.execute(select(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp_id),
            OpportunityRevenueTerm.system_generated.is_(True)))).scalars())


async def _lines(client, opp_id: str) -> list[dict]:
    return (await client.get(f"{URL}/{opp_id}/line-items")).json()


async def _quarter_end(d: date) -> date:
    async with AsyncSessionLocal() as db:
        return (await load_config(db)).quarter_of(d).end


def _row(ids, line_id: str | None, amount: float, **extra) -> dict:
    return {"line_item_id": line_id, "description": "Line milestone", "revenue_type_id": str(ids["REVENUE_STREAM:One-time"]),
            "revenue_date": fy_date(2), "amount": amount, **extra}


def _two_lines(ids) -> list[dict]:
    return [line(ids, 60_000), line(ids, 40_000, sbu="INFRA", product="MAXIMO")]


async def test_each_line_gets_a_hidden_row(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=_two_lines(ids))
    assert await _system(opp["id"]) == [(1, 60_000), (2, 40_000)]
    for row in await _system_terms(opp["id"]):
        assert (row.status, row.period_type, row.description) == ("Projected", "Quarter", "System generated revenue record")
        assert row.revenue_date == await _quarter_end(date.today())
    tab = await _tab(seller, opp["id"])
    assert tab["items"] == [] and (tab["total"], tab["unscheduled"], tab["auto_scheduled"]) == (0, 100_000, 100_000)


async def test_expected_close_date_is_required(seller, seeded_db):
    ids = seeded_db
    body = opportunity_payload(ids)
    del body["expected_close_date"]
    assert (await seller.post(URL, json=body)).status_code == 422
    opp = await create_opportunity(seller, ids)
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": None})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "EXPECTED_CLOSE_REQUIRED"
    lead = await create_lead(seller, ids)
    no_date = await seller.post(f"{API}/leads/{lead['id']}/convert", json={
        "sub_stage_id": str(ids["stage:Opportunity Identification"]),
        "first_line": {"item_type": "Services", "offering_value_id": str(ids["val:GENAI"])}})
    assert no_date.status_code == 422


async def test_hidden_rows_follow_and_only_the_system_changes_them(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    later = date.today() + timedelta(days=200)
    line_id = (await _lines(seller, opp["id"]))[0]["id"]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={
        "expected_close_date": later.isoformat(), "line_items": [{**line(ids, 70_000), "id": line_id}], "change_reason": "Test"})
    assert resp.status_code == 200, resp.text
    [system] = await _system_terms(opp["id"])
    assert float(system.amount) == 70_000 and system.revenue_date == await _quarter_end(later)

    # Nobody edits or removes it, nobody can type a row as System Generated, and every row needs a line.
    url = f"{URL}/{opp['id']}/revenue"
    for resp in (await seller.put(f"{url}/{system.id}", json=_row(ids, line_id, 1)), await seller.delete(f"{url}/{system.id}")):
        assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_SYSTEM_ROW"
    resp = await seller.post(url, json=_row(ids, line_id, 1, revenue_type_id=str(ids["REVENUE_STREAM:System Generated"])))
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_TYPE_RESERVED"
    assert (await seller.post(url, json=_row(ids, None, 1))).status_code == 422


async def test_added_row_takes_from_its_line(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=_two_lines(ids))
    first, second = await _lines(seller, opp["id"])
    resp = await seller.post(f"{URL}/{opp['id']}/revenue", json=_row(ids, second["id"], 10_000))
    assert resp.status_code == 201, resp.text
    assert [(r["line_number"], r["amount"]) for r in resp.json()["items"]] == [(2, 10_000)]
    assert (resp.json()["total"], resp.json()["auto_scheduled"]) == (10_000, 90_000)
    assert await _system(opp["id"]) == [(1, 60_000), (2, 30_000)]
    # Fully scheduled: the line's hidden row stays, at 0.
    row_id = resp.json()["items"][0]["id"]
    assert (await seller.put(f"{URL}/{opp['id']}/revenue/{row_id}", json=_row(ids, second["id"], 40_000))).status_code == 200
    assert await _system(opp["id"]) == [(1, 60_000), (2, 0)]
    # Deleting the row gives the amount back to the line.
    assert (await seller.delete(f"{URL}/{opp['id']}/revenue/{row_id}")).status_code == 200
    assert await _system(opp["id"]) == [(1, 60_000), (2, 40_000)]


async def test_lines_added_changed_and_removed(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    first = (await _lines(seller, opp["id"]))[0]["id"]
    url = f"{URL}/{opp['id']}/line-items"
    items = [{**line(ids, 100_000), "id": first}, line(ids, 20_000, sbu="INFRA", product="MAXIMO", description="Licences")]
    assert (await seller.put(url, json=items)).status_code == 200
    assert await _system(opp["id"]) == [(1, 100_000), (2, 20_000)]

    second = (await _lines(seller, opp["id"]))[1]["id"]
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=_row(ids, second, 20_000))).status_code == 201
    # Line 2 below its row: the row is scaled down to the line's value.
    changed = [{**line(ids, 30_000), "id": first}, {**line(ids, 15_000, sbu="INFRA", product="MAXIMO"), "id": second}]
    assert (await seller.put(url, json=changed)).status_code == 200
    assert await _system(opp["id"]) == [(1, 30_000), (2, 0)] and (await _tab(seller, opp["id"]))["total"] == 15_000
    # A removed line takes its rows with it.
    assert (await seller.put(url, json=changed[:1])).status_code == 200
    assert await _system(opp["id"]) == [(1, 30_000)] and (await _tab(seller, opp["id"]))["items"] == []


async def test_dropped_line_stops_counting(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=_two_lines(ids))
    second = (await _lines(seller, opp["id"]))[1]["id"]
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=_row(ids, second, 25_000))).status_code == 201
    drop = {"reason_id": str(ids["LOSS_REASON:No budget"])}
    assert (await seller.post(f"{URL}/{opp['id']}/line-items/{second}/drop", json=drop)).status_code == 200
    tab = await _tab(seller, opp["id"])
    assert (tab["total"], tab["auto_scheduled"]) == (0, 60_000)
    assert (await seller.post(f"{URL}/{opp['id']}/line-items/{second}/restore")).status_code == 200
    tab = await _tab(seller, opp["id"])
    assert (tab["total"], tab["auto_scheduled"]) == (25_000, 75_000)
    assert await _system(opp["id"]) == [(1, 60_000), (2, 15_000)]


async def test_closed_won_revenue_equals_the_won_value(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=_two_lines(ids))
    first, second = await _lines(seller, opp["id"])
    resp = await move(seller, opp["id"], ids, "Closed Won", line_dispositions=[
        {"line_id": second["id"], "disposition": "dropped", "drop_reason_id": str(ids["LOSS_REASON:No budget"])}])
    assert resp.status_code == 200, resp.text
    assert resp.json()["estimated_value"] == 60_000 and (await _tab(seller, opp["id"]))["auto_scheduled"] == 60_000
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=_row(ids, first["id"], 20_000))).status_code == 201
    tab = await _tab(seller, opp["id"])
    assert (tab["total"], tab["auto_scheduled"]) == (20_000, 40_000)


async def test_recognized_rows_are_never_moved(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    line_id = (await _lines(seller, opp["id"]))[0]["id"]
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=_row(ids, line_id, 30_000))).status_code == 201
    async with AsyncSessionLocal() as db:  # Recognized comes only from migrated data
        await db.execute(update(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp["id"]),
            OpportunityRevenueTerm.system_generated.is_(False)).values(status="Recognized"))
        await db.commit()
    await seller.put(f"{URL}/{opp['id']}/line-items", json=[{**line(ids, 50_000), "id": line_id}])
    assert (await _tab(seller, opp["id"]))["total"] == 30_000 and await _system(opp["id"]) == [(1, 20_000)]


async def test_status_follows_the_stage(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    line_id = (await _lines(seller, opp["id"]))[0]["id"]
    url = f"{URL}/{opp['id']}/revenue"
    added = await seller.post(url, json=_row(ids, line_id, 30_000))
    assert [r["status"] for r in added.json()["items"]] == ["Projected"]
    await move(seller, opp["id"], ids, "Closed Won")
    assert [r["status"] for r in (await _tab(seller, opp["id"]))["items"]] == ["Confirmed"]
    assert [r.status for r in await _system_terms(opp["id"])] == ["Confirmed"]

    # Migrated won rows still say Projected: the patch sets them.
    async with AsyncSessionLocal() as db:
        await db.execute(update(OpportunityRevenueTerm).values(status="Projected"))
        await db.commit()
    async with AsyncSessionLocal() as db:
        assert (await align_statuses(db, apply=True))["Confirmed"] == 2
        await db.commit()
    assert [r["status"] for r in (await _tab(seller, opp["id"]))["items"]] == ["Confirmed"]
    async with AsyncSessionLocal() as db:
        assert (await align_statuses(db, apply=False)) == {"Confirmed": 0, "Projected": 0}


async def test_convert_creates_the_row(seller, seeded_db):
    ids = seeded_db
    lead = await create_lead(seller, ids, bant_need="Automate customer service")
    resp = await convert(seller, lead["id"], ids)
    assert resp.status_code == 200, resp.text
    assert await _system(resp.json()["converted_opportunity_id"]) == [(1, 100_000)]


async def test_line_shares():
    a, b, c = uuid4(), uuid4(), uuid4()
    assert line_shares(100, {a: 60, b: 40}, {}) == {a: 60, b: 40}
    assert line_shares(30, {a: 60, b: 40}, {a: 60, b: 10}) == {a: 0, b: 30}
    # Value above what the lines hold (migrated data): by line value; lines worth nothing: the first line.
    assert line_shares(50, {a: 0, b: 0}, {}) == {a: 50, b: 0}
    assert line_shares(50, {a: 30, b: 20}, {a: 30, b: 20}) == {a: 30, b: 20}
    assert sum(line_shares(100, {a: 1, b: 1, c: 1}, {}).values()) == 100


async def test_recurring_is_retired(seller, seeded_db):
    assert "REVENUE_STREAM:Recurring" not in seeded_db


async def test_pipeline_counts_revenue_dates(seller, seeded_db):
    """A deal whose revenue spans two quarters adds each part to its own quarter; the drill lists it in both."""
    ids = seeded_db
    opp = await create_opportunity(seller, ids, provisional_value=100_000)
    body = {"line_item_id": (await _lines(seller, opp["id"]))[0]["id"], "description": "Q1", "revenue_type_id": str(ids["REVENUE_STREAM:One-time"]), "revenue_date": fy_date(2),
            "amount": 30_000}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=body)).status_code == 201
    body.update(description="Q3", revenue_date=fy_date(8), amount=70_000)
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=body)).status_code == 201
    assert sorted(r["amount"] for r in (await _tab(seller, opp["id"]))["items"]) == [30_000, 70_000]
    assert await _system(opp["id"]) == [(1, 0)]
    dash = (await seller.get(f"{API}/dashboards/pipeline", params={"fy_id": str(ids["fy"])})).json()
    by_q = {q["label"].split()[0]: q for q in dash["quarters"]}
    assert by_q["Q1"]["pipeline"] + by_q["Q1"]["commit"] + by_q["Q1"]["best_case"] == 30_000
    assert by_q["Q3"]["pipeline"] + by_q["Q3"]["commit"] + by_q["Q3"]["best_case"] == 70_000
    assert by_q["Q2"]["count"] == 0
    for q in ("Q1", "Q3"):
        listed = (await seller.get(URL, params=by_q[q]["drill"])).json()
        assert [o["id"] for o in listed["items"]] == [opp["id"]]
    assert (await seller.get(URL, params=by_q["Q2"]["drill"])).json()["total"] == 0

    # No revenue rows (a legacy deal): "Not scheduled".
    await unschedule(seller, opp)
    dash = (await seller.get(f"{API}/dashboards/pipeline", params={"fy_id": str(ids["fy"])})).json()
    assert dash["no_close_date"]["label"] == "Not scheduled" and dash["no_close_date"]["count"] == 1
    listed = (await seller.get(URL, params=dash["no_close_date"]["drill"])).json()
    assert [o["id"] for o in listed["items"]] == [opp["id"]]


async def test_backfill_is_idempotent(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    async with AsyncSessionLocal() as db:
        await db.execute(delete(OpportunityRevenueTerm).where(OpportunityRevenueTerm.opportunity_id == UUID(opp["id"])))
        await db.commit()
    async with AsyncSessionLocal() as db:
        added, _ = await backfill(db, apply=True)
        await db.commit()
    assert opp["code"] in added
    async with AsyncSessionLocal() as db:
        again, _ = await backfill(db, apply=True)
        await db.commit()
        count = len((await db.execute(select(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp["id"])))).scalars().all())
    assert opp["code"] not in again and count == 1


async def _make_all_row(opp_id: str, amount: float) -> None:
    """Puts the opportunity back in the old shape: one All-lines system row, as on migrated data."""
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp_id)).order_by(OpportunityRevenueTerm.sr_no))).scalars())
        keep = rows[0]
        keep.line_item_id, keep.amount, keep.amount_usd = None, amount, amount
        await db.execute(delete(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp_id), OpportunityRevenueTerm.id != keep.id))
        await db.commit()


async def test_patch_moves_all_rows_onto_lines(seller, seeded_db, tmp_path):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=_two_lines(ids))
    # A migrated deal whose value differs from its lines (they are worth nothing): the total must not move.
    odd = await create_opportunity(seller, ids)
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(OpportunityLineItem).where(OpportunityLineItem.opportunity_id == UUID(odd["id"])))).scalar_one()
        row.line_value = 0
        (await db.get(Opportunity, UUID(odd["id"]))).estimated_value = 5_000
        await db.commit()
    await _make_all_row(opp["id"], 100_000)
    await _make_all_row(odd["id"], 5_000)
    backup = tmp_path / "old.csv"

    async with AsyncSessionLocal() as db:
        dry = await patch(db, apply=False)
    assert (dry["all_rows"], dry["opportunities"], dry["line_rows"]) == (2, 2, 3)
    assert await _system(opp["id"]) == [(None, 100_000)]
    async with AsyncSessionLocal() as db:
        await patch(db, apply=True, backup=str(backup))
        await db.commit()
    assert await _system(opp["id"]) == [(1, 60_000), (2, 40_000)] and await _system(odd["id"]) == [(1, 5_000)]
    assert sum(float(r.amount_usd) for r in await _system_terms(opp["id"])) == 100_000
    assert opp["code"] in backup.read_text(encoding="utf-8")
    async with AsyncSessionLocal() as db:
        assert (await patch(db, apply=True))["all_rows"] == 0


async def test_reconcile_script_fixes_existing_data(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    bare = await unschedule(seller, await create_opportunity(seller, ids, provisional_value=40_000))
    await _make_all_row(opp["id"], 130_000)  # an old All row above the value
    async with AsyncSessionLocal() as db:
        report, left = await reconcile_all(db, apply=True)
        await db.commit()
    assert {c for c, _, _ in report} >= {opp["code"], bare["code"]} and left == []
    assert await _system(opp["id"]) == [(1, 100_000)] and await _system(bare["id"]) == [(1, 40_000)]
    async with AsyncSessionLocal() as db:
        again, _ = await reconcile_all(db, apply=False)
    assert not {opp["code"], bare["code"]} & {c for c, _, _ in again}
