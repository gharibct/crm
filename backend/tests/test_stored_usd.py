"""Stored exchange rate and USD values (decision 2026-12-08): set on save, read everywhere, never converted again.
conftest seeds INR at 1 INR = 0.012 USD."""

from sqlalchemy import select, update

from app.core.db import AsyncSessionLocal
from app.models.config import Currency
from app.models.opportunity import Opportunity, OpportunityRevenueTerm
from app.services.usd import entered
from tests.helpers import API, convert, create_lead, create_opportunity, line, win


async def _change_rate(rate: float) -> None:
    async with AsyncSessionLocal() as db:
        await db.execute(update(Currency).where(Currency.code == "INR").values(rate_to_usd=rate))
        await db.commit()


async def _lines(c, opp_id: str) -> list[dict]:
    return (await c.get(f"{API}/opportunities/{opp_id}/line-items")).json()


async def _read(c, opp_id: str) -> dict:
    return (await c.get(f"{API}/opportunities/{opp_id}")).json()


def test_entered_usd_rules():
    assert entered("USD", 100, 1, given=5) == 100  # one figure for a USD record
    assert entered("INR", 1000, 0.012, given=None) == 12
    assert entered("INR", 1000, 0.012, given=15) == 15
    assert entered("INR", 1000, 0.012, given=None, old_value=1000, old_usd=15) == 15  # unchanged value keeps it
    assert entered("INR", 2000, 0.012, given=None, old_value=1000, old_usd=15) == 24


async def test_header_is_the_sum_of_lines_and_a_line_usd_can_be_overwritten(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db, currency="INR", line_items=[
        line(seeded_db, 1_000_000), line(seeded_db, 500_000, line_value_usd=7_000)])
    assert (opp["exchange_rate"], opp["estimated_value"], opp["estimated_value_usd"]) == (0.012, 1_500_000, 19_000)
    assert [x["line_value_usd"] for x in await _lines(seller, opp["id"])] == [12_000, 7_000]
    revenue = (await seller.get(f"{API}/opportunities/{opp['id']}/revenue")).json()
    assert revenue["estimated_value_usd"] == 19_000
    async with AsyncSessionLocal() as db:  # the hidden system rows carry the same USD total
        rows = await db.execute(select(OpportunityRevenueTerm.amount_usd).where(OpportunityRevenueTerm.system_generated.is_(True)))
        assert sum(float(x) for x in rows.scalars()) == 19_000


async def test_an_admin_rate_change_applies_to_new_records_only(seller, seeded_db):
    old = await create_opportunity(seller, seeded_db, currency="INR", provisional_value=1_000_000)
    await _change_rate(0.02)
    new = await create_opportunity(seller, seeded_db, currency="INR", provisional_value=1_000_000, name="Second")
    assert (await _read(seller, old["id"]))["estimated_value_usd"] == 12_000
    assert (new["exchange_rate"], new["estimated_value_usd"]) == (0.02, 20_000)
    # A new value on the old record still uses its own rate.
    current = (await _lines(seller, old["id"]))[0]
    changed = line(seeded_db, 2_000_000, id=current["id"])
    assert (await seller.patch(f"{API}/opportunities/{old['id']}", json={"line_items": [changed], "change_reason": "Test"})).status_code == 200
    assert (await _read(seller, old["id"]))["estimated_value_usd"] == 24_000
    totals = (await seller.get(f"{API}/opportunities/summary")).json()["total"]
    assert totals["value_usd"] == 44_000  # stored figures, not converted at today's rate


async def test_a_migrated_header_stays_until_the_lines_change(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db, currency="INR", provisional_value=1_000_000)
    async with AsyncSessionLocal() as db:
        await db.execute(update(Opportunity).values(estimated_value=5_000_000, estimated_value_usd=79_365))
        await db.commit()
    current = (await _lines(seller, opp["id"]))[0]
    same = line(seeded_db, 1_000_000, id=current["id"])
    resp = await seller.patch(f"{API}/opportunities/{opp['id']}", json={"line_items": [same], "next_step": "Call"})
    assert resp.status_code == 200, resp.text
    assert (resp.json()["estimated_value"], resp.json()["estimated_value_usd"]) == (5_000_000, 79_365)
    resp = await seller.patch(f"{API}/opportunities/{opp['id']}", json={"line_items": [{**same, "line_value_usd": 13_000}]})
    assert (resp.json()["estimated_value"], resp.json()["estimated_value_usd"]) == (1_000_000, 13_000)


async def test_lead_usd_carries_through_convert_to_the_order(seller, seeded_db):
    lead = await create_lead(seller, seeded_db, stage="Qualification", currency="INR", provisional_value=1_000_000,
                             indicative_value_usd=15_000, bant_need="Automate")
    assert (lead["exchange_rate"], lead["indicative_value_usd"]) == (0.012, 15_000)
    await _change_rate(0.02)
    resp = await convert(seller, lead["id"], seeded_db)
    assert resp.status_code == 200, resp.text
    opp = await _read(seller, resp.json()["converted_opportunity_id"])
    assert (opp["exchange_rate"], opp["estimated_value_usd"]) == (0.012, 15_000)
    await win(seller, opp["id"], seeded_db)
    order = (await seller.get(f"{API}/orders", params={"opportunity_id": opp["id"]})).json()["items"][0]
    assert (order["order_value_usd"], order["exchange_rate"]) == (15_000, 0.012)
    async with AsyncSessionLocal() as db:
        assert (await db.execute(select(Opportunity.estimated_value_usd))).scalar_one() == 15_000
