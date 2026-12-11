"""The system revenue row and the revenue-based pipeline: every opportunity has exactly one System Generated /
Projected / All row in the quarter of its expected close date (decision 2026-12-03). Nobody edits or removes it; it
holds value - the rows people entered. The open pipeline counts revenue rows, not the expected close date. Revenue
always equals the value: services/opportunity_delivery.reconcile_revenue / balance_revenue."""

from datetime import date, timedelta
from uuid import UUID, uuid4

from sqlalchemy import delete, select

from app.core.db import AsyncSessionLocal
from app.models.opportunity import OpportunityRevenueTerm
from app.services.reference import load_config
from scripts.backfill_system_revenue import backfill
from tests.helpers import API, convert, create_lead, create_opportunity, line, move, opportunity_payload, unschedule

URL = f"{API}/opportunities"


async def _rows(client, opp_id: str) -> list[dict]:
    return (await client.get(f"{URL}/{opp_id}/revenue")).json()["items"]


async def _quarter_end(d: date) -> str:
    async with AsyncSessionLocal() as db:
        return (await load_config(db)).quarter_of(d).end.isoformat()


async def test_created_with_a_system_row(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, provisional_value=120_000)
    [row] = await _rows(seller, opp["id"])
    assert row["system_generated"] and row["auto_sync"]
    assert row["description"] == "System generated revenue record" and row["revenue_type"] == "System Generated"
    assert (row["status"], row["period_type"], row["line_number"], row["amount"]) == ("Projected", "Quarter", None, 120_000)
    assert row["revenue_date"] == await _quarter_end(date.today())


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


async def test_system_row_follows_and_only_the_system_changes_it(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    later = date.today() + timedelta(days=200)
    items = [{**line(ids, 70_000), "id": (await seller.get(f"{URL}/{opp['id']}/line-items")).json()[0]["id"]}]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": later.isoformat(), "line_items": items})
    assert resp.status_code == 200, resp.text
    [system] = await _rows(seller, opp["id"])
    assert system["amount"] == 70_000 and system["revenue_date"] == await _quarter_end(later)

    # Nobody edits or removes it, and nobody can type a row as System Generated.
    edit = {"description": "Mine", "revenue_type_id": str(ids["REVENUE_STREAM:One-time"]), "fy_id": str(ids["fy"]),
            "period_type": "Quarter", "period": 4, "amount": 50_000}
    resp = await seller.put(f"{URL}/{opp['id']}/revenue/{system['id']}", json=edit)
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_SYSTEM_ROW"
    resp = await seller.delete(f"{URL}/{opp['id']}/revenue/{system['id']}")
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_SYSTEM_ROW"
    resp = await seller.post(f"{URL}/{opp['id']}/revenue", json={**edit, "revenue_type_id": str(ids["REVENUE_STREAM:System Generated"])})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REVENUE_TYPE_RESERVED"

    # A row of their own: the system row gives way and keeps following the date.
    mine = (await seller.post(f"{URL}/{opp['id']}/revenue", json=edit)).json()
    rows = {r["system_generated"]: r for r in mine["items"]}
    assert rows[True]["amount"] == 20_000 and rows[True]["revenue_date"] == await _quarter_end(later)

    # A higher value only raises the system row; their row stays as entered (no new rows).
    items[0]["line_value"] = 90_000
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"line_items": items})).status_code == 200
    assert sorted((r["system_generated"], r["amount"]) for r in await _rows(seller, opp["id"])) == [(False, 50_000), (True, 40_000)]
    # A lower value than their rows: their row is scaled down, the system row stays at 0 (still listed).
    items[0]["line_value"] = 30_000
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"line_items": items})).status_code == 200
    assert sorted((r["system_generated"], r["amount"]) for r in await _rows(seller, opp["id"])) == [(False, 30_000), (True, 0)]


async def test_added_row_takes_from_the_system_row(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    extra = {"description": "Milestone", "revenue_type_id": str(ids["REVENUE_STREAM:Implementation Services"]),
             "fy_id": str(ids["fy"]), "period_type": "Month", "period": 1, "amount": 10_000}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=extra)).status_code == 201
    assert next(r for r in await _rows(seller, opp["id"]) if r["system_generated"])["amount"] == 90_000
    line_id = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()[0]["id"]
    await seller.patch(f"{URL}/{opp['id']}", json={"line_items": [{**line(ids, 300_000), "id": line_id}]})
    amounts = {r["system_generated"]: r["amount"] for r in await _rows(seller, opp["id"])}
    assert amounts == {True: 290_000, False: 10_000}  # their row stays as entered


# --- Revenue always equals the value (decision 2026-12-03) -----------------------------------------------------------


def _line_row(ids, line_id: str, amount: float, **extra) -> dict:
    return {"line_item_id": line_id, "description": "Line milestone", "revenue_type_id": str(ids["REVENUE_STREAM:One-time"]),
            "fy_id": str(ids["fy"]), "period_type": "Month", "period": 2, "amount": amount, **extra}


async def _total(client, opp_id: str) -> float:
    return (await client.get(f"{URL}/{opp_id}/revenue")).json()["total"]


async def test_new_line_raises_the_one_system_row(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    first = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()[0]["id"]
    items = [{**line(ids, 100_000), "id": first}, line(ids, 20_000, sbu="INFRA", product="MAXIMO", description="Licences")]
    assert (await seller.put(f"{URL}/{opp['id']}/line-items", json=items)).status_code == 200
    rows = await _rows(seller, opp["id"])
    assert [(r["line_number"], r["amount"], r["system_generated"]) for r in rows] == [(None, 120_000, True)]
    assert await _total(seller, opp["id"]) == 120_000


async def test_line_value_change_leaves_rows_that_still_fit(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=[line(ids, 60_000), line(ids, 40_000, sbu="INFRA", product="MAXIMO")])
    lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=_line_row(ids, lines[1]["id"], 40_000))).status_code == 201
    by_line = {r["line_number"]: r["amount"] for r in await _rows(seller, opp["id"])}
    assert by_line == {None: 60_000, 2: 40_000}

    # Line 2 doubles and line 1 halves: line 2's row still fits, so it stays; the system row takes the rest.
    items = [{**line(ids, 30_000), "id": lines[0]["id"]}, {**line(ids, 80_000, sbu="INFRA", product="MAXIMO"), "id": lines[1]["id"]}]
    assert (await seller.put(f"{URL}/{opp['id']}/line-items", json=items)).status_code == 200
    by_line = {r["line_number"]: r["amount"] for r in await _rows(seller, opp["id"])}
    assert by_line == {None: 70_000, 2: 40_000} and await _total(seller, opp["id"]) == 110_000
    # Line 2 below its row: the row is scaled down to the line's value.
    items[1]["line_value"] = 25_000
    assert (await seller.put(f"{URL}/{opp['id']}/line-items", json=items)).status_code == 200
    by_line = {r["line_number"]: r["amount"] for r in await _rows(seller, opp["id"])}
    assert by_line == {None: 30_000, 2: 25_000} and await _total(seller, opp["id"]) == 55_000


async def test_dropped_line_stops_counting(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=[line(ids, 60_000), line(ids, 40_000, sbu="INFRA", product="MAXIMO")])
    lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=_line_row(ids, lines[1]["id"], 25_000))).status_code == 201
    drop = {"reason_id": str(ids["LOSS_REASON:No budget"])}
    assert (await seller.post(f"{URL}/{opp['id']}/line-items/{lines[1]['id']}/drop", json=drop)).status_code == 200
    # The dropped line's row stays as history (not counted); the All row covers the 60,000 left.
    by_line = {r["line_number"]: r["amount"] for r in await _rows(seller, opp["id"])}
    assert by_line == {None: 60_000, 2: 25_000} and await _total(seller, opp["id"]) == 60_000
    assert (await seller.post(f"{URL}/{opp['id']}/line-items/{lines[1]['id']}/restore")).status_code == 200
    by_line = {r["line_number"]: r["amount"] for r in await _rows(seller, opp["id"])}
    assert by_line == {None: 75_000, 2: 25_000} and await _total(seller, opp["id"]) == 100_000


async def test_closed_won_revenue_equals_the_won_value(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids, line_items=[line(ids, 60_000), line(ids, 40_000, sbu="INFRA", product="MAXIMO")])
    lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    resp = await move(seller, opp["id"], ids, "Closed Won", line_dispositions=[
        {"line_id": lines[1]["id"], "disposition": "dropped", "drop_reason_id": str(ids["LOSS_REASON:No budget"])}])
    assert resp.status_code == 200, resp.text
    assert resp.json()["estimated_value"] == 60_000 and await _total(seller, opp["id"]) == 60_000

    # After Closed Won revenue can still be added; the system row gives way and the total stays the won value.
    edit = {"description": "Phase 1", "revenue_type_id": str(ids["REVENUE_STREAM:One-time"]), "fy_id": str(ids["fy"]),
            "period_type": "Quarter", "period": 1, "amount": 20_000}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=edit)).status_code == 201
    assert await _total(seller, opp["id"]) == 60_000
    assert sorted((r["system_generated"], r["amount"]) for r in await _rows(seller, opp["id"])) == [(False, 20_000), (True, 40_000)]


async def test_recognized_rows_are_never_moved(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    line_id = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()[0]["id"]
    booked = {**_line_row(ids, None, 30_000), "status": "Recognized"}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=booked)).status_code == 201
    await seller.put(f"{URL}/{opp['id']}/line-items", json=[{**line(ids, 50_000), "id": line_id}])
    amounts = {r["status"]: r["amount"] for r in await _rows(seller, opp["id"])}
    assert amounts == {"Recognized": 30_000, "Projected": 20_000}


async def test_convert_creates_the_row(seller, seeded_db):
    ids = seeded_db
    lead = await create_lead(seller, ids, bant_need="Automate customer service")
    resp = await convert(seller, lead["id"], ids)
    assert resp.status_code == 200, resp.text
    [row] = await _rows(seller, resp.json()["converted_opportunity_id"])
    assert row["system_generated"] and row["amount"] == 100_000


async def test_recurring_is_retired(seller, seeded_db):
    assert "REVENUE_STREAM:Recurring" not in seeded_db


async def test_pipeline_counts_revenue_dates(seller, seeded_db):
    """A deal whose revenue spans two quarters adds each part to its own quarter; the drill lists it in both."""
    ids = seeded_db
    opp = await create_opportunity(seller, ids, provisional_value=100_000)
    body = {"description": "Q1", "revenue_type_id": str(ids["REVENUE_STREAM:One-time"]), "fy_id": str(ids["fy"]),
            "period_type": "Quarter", "period": 1, "amount": 30_000}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=body)).status_code == 201
    body.update(description="Q3", period=3, amount=70_000)
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=body)).status_code == 201
    assert sorted(r["amount"] for r in await _rows(seller, opp["id"])) == [0, 30_000, 70_000]  # the system row stays at 0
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


async def test_reconcile_script_fixes_existing_data(seller, seeded_db):
    from scripts.reconcile_revenue import reconcile_all

    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    bare = await unschedule(seller, await create_opportunity(seller, ids, provisional_value=40_000))
    async with AsyncSessionLocal() as db:  # a legacy schedule above the value
        row = (await db.execute(select(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(opp["id"])))).scalar_one()
        row.amount = 130_000
        await db.commit()
    async with AsyncSessionLocal() as db:
        report, left = await reconcile_all(db, apply=True)
        await db.commit()
    assert {c for c, _, _ in report} >= {opp["code"], bare["code"]} and left == []
    assert await _total(seller, opp["id"]) == 100_000 and await _total(seller, bare["id"]) == 40_000

    # Old data with several system rows (one per line, one per gap) is folded into the one canonical row.
    old = await create_opportunity(seller, ids, provisional_value=50_000)
    line_id = (await seller.get(f"{URL}/{old['id']}/line-items")).json()[0]["id"]
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == UUID(old["id"])))).scalar_one()
        row.amount, row.line_item_id, row.revenue_type_id = 30_000, UUID(line_id), ids["REVENUE_STREAM:One-time"]
        db.add(OpportunityRevenueTerm(
            id=uuid4(), opportunity_id=row.opportunity_id, line_item_id=None, sr_no=row.sr_no + 1, description="gap",
            revenue_type_id=ids["REVENUE_STREAM:One-time"], period_type="Quarter", revenue_date=row.revenue_date,
            amount=20_000, amount_usd=20_000, status="Projected", remarks=None, system_generated=True, auto_sync=True))
        await db.commit()
    async with AsyncSessionLocal() as db:
        report, left = await reconcile_all(db, apply=True)
        await db.commit()
    assert old["code"] in {c for c, _, _ in report} and left == []
    [merged] = await _rows(seller, old["id"])
    assert (merged["line_number"], merged["amount"], merged["revenue_type"]) == (None, 50_000, "System Generated")
    async with AsyncSessionLocal() as db:
        again, _ = await reconcile_all(db, apply=False)
    assert not {opp["code"], bare["code"]} & {c for c, _, _ in again}
