"""Ownership transfer and history (services/ownership.py; docs/REQUIREMENTS.md, "Ownership transfer"): the record edit
screens and Bulk Ownership Transfer share one path, so the checks, history, audit and effect are the same."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select, update

from app.core.db import AsyncSessionLocal
from app.models.accounts import Account
from app.models.audit import UserActivityLog
from app.models.lead import Lead
from app.models.opportunity import Opportunity, OpportunityContributor
from tests.helpers import API, create_lead, create_opportunity, win

TODAY = date.today()


async def _backdate(model, record_id, days: int) -> None:
    """Records created in a test start today; move the creation back so a past effective date is allowed."""
    async with AsyncSessionLocal() as db:
        await db.execute(update(model).where(model.id == UUID(str(record_id)))
                         .values(created_at=datetime.now(UTC) - timedelta(days=days)))
        await db.commit()


async def _history(c, kind: str, record_id) -> list[tuple[str, str, str | None]]:
    rows = (await c.get(f"{API}/ownership/history/{kind}/{record_id}")).json()
    return [(r["owner_name"], r["from_date"], r["to_date"]) for r in rows]


def _iso(days_ago: int) -> str:
    return (TODAY - timedelta(days=days_ago)).isoformat()


async def test_edit_screen_transfer_records_periods_with_effective_date(seller, manager, head, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    await _backdate(Opportunity, opp["id"], 30)
    url = f"{API}/opportunities/{opp['id']}"
    assert await _history(seller, "opportunity", opp["id"]) == [("Seller", _iso(30), None)]

    body = {"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "Seller left the company"}
    # The reason is required, the date can't be in the future nor before the current owner took over.
    assert (await manager.patch(url, json={"owner_id": str(seeded_db["seller2"])})).json()["detail"]["code"] == "REASON_REQUIRED"
    for bad in (_iso(-1), _iso(31)):
        resp = await manager.patch(url, json={**body, "owner_effective_date": bad})
        assert resp.status_code == 422 and resp.json()["detail"]["code"] == "EFFECTIVE_DATE_INVALID"
    # Role without reassign: 403, as before.
    assert (await seller.patch(url, json=body)).status_code == 403

    resp = await manager.patch(url, json={**body, "owner_effective_date": _iso(10), "description": "handed over"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["owner_id"] == str(seeded_db["seller2"]) and resp.json()["description"] == "handed over"
    # Seller2 is in another branch, so the Sales Head reads the history now.
    assert (await manager.get(f"{API}/ownership/history/opportunity/{opp['id']}")).status_code == 404
    assert await _history(head, "opportunity", opp["id"]) == [("Seller", _iso(30), _iso(11)), ("Seller2", _iso(10), None)]
    rows = (await head.get(f"{API}/ownership/history/opportunity/{opp['id']}")).json()
    assert rows[-1]["reason"] == "Seller left the company" and rows[-1]["changed_by_name"] == "Manager"
    # The audit keeps the change, the reason and the date; both people are notified.
    audit = (await head.get(f"{API}/history/opportunity/{opp['id']}")).json()
    assert any(h["changes"].get("owner_id") == [str(seeded_db["seller"]), str(seeded_db["seller2"])] for h in audit)
    assert (await seller.get(f"{API}/notifications")).json()["items"][0]["type"] == "opportunity_reassigned"


async def test_new_owner_who_is_contributor_is_removed_from_contributors(seller, manager, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    url = f"{API}/opportunities/{opp['id']}"
    role = str(seeded_db["CONTRIBUTOR_ROLE:Presales Lead"])
    assert (await seller.patch(url, json={"contributors": [{"user_id": str(seeded_db["seller2"]), "role_id": role}]})).status_code == 200
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "Took over"})
    assert resp.status_code == 200, resp.text
    async with AsyncSessionLocal() as db:
        left = (await db.execute(select(OpportunityContributor).where(
            OpportunityContributor.opportunity_id == UUID(opp["id"])))).scalars().all()
    assert left == []


async def test_closed_records_keep_their_owner(seller, manager, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    await win(seller, opp["id"], seeded_db)
    resp = await manager.patch(f"{API}/opportunities/{opp['id']}",
                               json={"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "x"})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "OPPORTUNITY_CLOSED"


async def test_earlier_audited_owner_changes_are_kept_in_history(head, seller, seeded_db):
    """A record reassigned before ownership periods existed: its history is rebuilt from the audit log, and kept
    when it is transferred again."""
    lead = await create_lead(seller, seeded_db)
    await _backdate(Lead, lead["id"], 20)
    async with AsyncSessionLocal() as db:  # an owner change from before this feature: audit row only
        await db.execute(update(Lead).where(Lead.id == UUID(lead["id"])).values(owner_id=seeded_db["seller2"]))
        db.add(UserActivityLog(id=uuid4(), user_id=seeded_db["head"], action="lead.update", entity_type="lead",
                               entity_id=UUID(lead["id"]), created_at=datetime.now(UTC) - timedelta(days=10),
                               details={"changes": {"owner_id": [str(seeded_db["seller"]), str(seeded_db["seller2"])]},
                                        "owner_change_reason": "Old move"}))
        await db.commit()
    assert await _history(head, "lead", lead["id"]) == [("Seller", _iso(20), _iso(11)), ("Seller2", _iso(10), None)]
    resp = await head.patch(f"{API}/leads/{lead['id']}",
                            json={"owner_id": str(seeded_db["geohead"]), "owner_change_reason": "New move"})
    assert resp.status_code == 200, resp.text
    assert await _history(head, "lead", lead["id"]) == [
        ("Seller", _iso(20), _iso(11)), ("Seller2", _iso(10), _iso(1)), ("Geohead", _iso(0), None)]


async def test_bulk_candidates_and_permission(seller, manager, head, seeded_db):
    lead = await create_lead(seller, seeded_db)
    open_opp = await create_opportunity(seller, seeded_db)
    won = await create_opportunity(seller, seeded_db)
    await win(seller, won["id"], seeded_db)
    url = f"{API}/ownership/transfer/candidates"
    # A Sales Manager has no Bulk Ownership Transfer permission by default.
    assert (await manager.get(url, params={"from_user_id": str(seeded_db["seller"])})).status_code == 403
    body = (await head.get(url, params={"from_user_id": str(seeded_db["seller"])})).json()
    assert body["from_user_name"] == "Seller"
    assert {a["id"] for a in body["accounts"]} == {str(seeded_db["account"]), str(seeded_db["fresh_account"])}
    assert [x["id"] for x in body["leads"]] == [lead["id"]]
    assert [x["id"] for x in body["opportunities"]] == [open_opp["id"]]
    assert body["closed_opportunities"] == 1 and body["opportunities"][0]["blocked_reason"] is None
    assert body["opportunities"][0]["owner_since"] == TODAY.isoformat()


async def test_bulk_transfer_to_several_people_same_effect_as_edit(seller, seller2, head, seeded_db):
    lead = await create_lead(seller, seeded_db)
    opp = await create_opportunity(seller, seeded_db)
    for model, rid in ((Lead, lead["id"]), (Opportunity, opp["id"]), (Account, seeded_db["account"])):
        await _backdate(model, rid, 60)
    payload = {
        "from_user_id": str(seeded_db["seller"]), "effective_date": _iso(5), "reason": "Seller resigned",
        "items": [
            {"entity_type": "account", "id": str(seeded_db["account"]), "to_user_id": str(seeded_db["seller2"])},
            {"entity_type": "lead", "id": lead["id"], "to_user_id": str(seeded_db["seller2"])},
            {"entity_type": "opportunity", "id": opp["id"], "to_user_id": str(seeded_db["geohead"])},
        ],
    }
    resp = await head.post(f"{API}/ownership/transfer", json=payload)
    assert resp.status_code == 200, resp.text
    assert {k: resp.json()[k] for k in ("accounts", "leads", "opportunities")} == {"accounts": 1, "leads": 1, "opportunities": 1}

    assert await _history(head, "account", seeded_db["account"]) == [("Seller", _iso(60), _iso(6)), ("Seller2", _iso(5), None)]
    assert await _history(head, "opportunity", opp["id"]) == [("Seller", _iso(60), _iso(6)), ("Geohead", _iso(5), None)]
    assert (await head.get(f"{API}/leads/{lead['id']}")).json()["owner_id"] == str(seeded_db["seller2"])
    # The same audit entry as the edit screen, tagged with the batch.
    audit = (await head.get(f"{API}/history/lead/{lead['id']}")).json()
    change = next(h for h in audit if "owner_id" in h["changes"])
    assert change["changes"]["owner_id"] == [str(seeded_db["seller"]), str(seeded_db["seller2"])]
    # One summary notification per person, not one per record.
    inbox = (await seller2.get(f"{API}/notifications")).json()["items"]
    assert [n["type"] for n in inbox] == ["ownership_transferred_in"] and inbox[0]["title"] == "2 records transferred to you"
    assert [n["type"] for n in (await seller.get(f"{API}/notifications")).json()["items"]] == ["ownership_transferred_out"]


async def test_bulk_transfer_is_all_or_nothing(seller, head, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    won = await create_opportunity(seller, seeded_db)
    await win(seller, won["id"], seeded_db)
    payload = {
        "from_user_id": str(seeded_db["seller"]), "reason": "Seller resigned",
        "items": [
            {"entity_type": "opportunity", "id": opp["id"], "to_user_id": str(seeded_db["seller2"])},
            {"entity_type": "opportunity", "id": won["id"], "to_user_id": str(seeded_db["seller2"])},
        ],
    }
    resp = await head.post(f"{API}/ownership/transfer", json=payload)
    assert resp.status_code == 422
    detail = resp.json()["detail"]
    assert detail["code"] == "TRANSFER_BLOCKED" and [e["id"] for e in detail["errors"]] == [won["id"]]
    assert (await head.get(f"{API}/opportunities/{opp['id']}")).json()["owner_id"] == str(seeded_db["seller"])
    # A record that no longer belongs to the person is refused too.
    payload["items"] = [{"entity_type": "opportunity", "id": opp["id"], "to_user_id": str(seeded_db["seller2"])}]
    payload["from_user_id"] = str(seeded_db["seller2"])
    assert (await head.post(f"{API}/ownership/transfer", json=payload)).json()["detail"]["errors"][0]["message"].startswith(
        "It no longer belongs")
