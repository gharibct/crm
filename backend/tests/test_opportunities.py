from datetime import date, timedelta
from uuid import UUID

from tests.helpers import create_opp, opp_payload, win

URL = "/api/v1/opportunities"


async def test_create_assigns_code_owner_default_probability_and_history(seller, seeded_db):
    opp = await create_opp(seller, seeded_db)
    assert opp["code"].startswith("OPP-") and opp["code"].endswith("-0001")
    assert opp["owner_id"] == str(seeded_db["seller"]) and opp["probability"] == 10
    assert opp["stage_type"] == "open" and opp["value_base"] == 20_000_000 and opp["weighted_base"] == 2_000_000
    assert opp["account_name"] == "ABC Bank" and opp["can_edit"] is True
    history = (await seller.get(f"{URL}/{opp['id']}/history")).json()
    assert [h["note"] for h in history] == ["Opportunity created"]
    assert (await create_opp(seller, seeded_db))["code"].endswith("-0002")


async def test_validation(seller, seeded_db):
    ids = seeded_db
    no_dims = opp_payload(ids, dimensions={})
    assert (await seller.post(URL, json=no_dims)).status_code == 422  # Geography is mandatory
    assert (await seller.post(URL, json=opp_payload(ids, value=0))).status_code == 422
    won = opp_payload(ids, stage_id=str(ids["stage:Closed Won"]))
    assert (await seller.post(URL, json=won)).status_code == 422  # must start open
    proposal = opp_payload(ids, stage_id=str(ids["stage:Proposal"]))
    assert (await seller.post(URL, json=proposal)).status_code == 422  # close date mandatory from Proposal
    proposal["expected_close_date"] = (date.today() + timedelta(days=30)).isoformat()
    assert (await seller.post(URL, json=proposal)).status_code == 201
    wrong_value = opp_payload(ids, dimensions={str(ids["dim:Geography"]): str(ids["val:Banking"])})
    assert (await seller.post(URL, json=wrong_value)).status_code == 422


async def test_selling_is_not_restricted_by_org_membership(seller, seeded_db):
    """Scenario 2: a salesperson may sell in any geography and book to any unit."""
    opp = await create_opp(
        seller, seeded_db, org_unit_id=str(seeded_db["unit_b"]),
        dimensions={str(seeded_db["dim:Geography"]): str(seeded_db["val:India"])},
    )
    assert opp["org_unit_id"] == str(seeded_db["unit_b"])


async def test_scope_by_role(seller, seller2, manager, manager2, head, presales, seeded_db):
    mine = await create_opp(seller, seeded_db, contributors=[{"user_id": str(seeded_db["presales"]), "role": "Presales Lead"}])
    theirs = await create_opp(seller2, seeded_db, org_unit_id=str(seeded_db["unit_b"]))

    assert [o["id"] for o in (await seller.get(URL)).json()["items"]] == [mine["id"]]
    assert (await seller.get(f"{URL}/{theirs['id']}")).status_code == 404  # out of scope looks like not found
    assert (await seller.patch(f"{URL}/{theirs['id']}", json={"name": "x"})).status_code == 404

    assert {o["id"] for o in (await manager.get(URL)).json()["items"]} == {mine["id"]}
    assert {o["id"] for o in (await manager2.get(URL)).json()["items"]} == {theirs["id"]}
    assert (await head.get(URL)).json()["total"] == 2

    # A contributor sees the deal but cannot change it.
    contributed = (await presales.get(f"{URL}/{mine['id']}")).json()
    assert contributed["can_edit"] is False
    assert (await presales.patch(f"{URL}/{mine['id']}", json={"remarks": "x"})).status_code == 403
    assert (await manager.patch(f"{URL}/{mine['id']}", json={"remarks": "ok"})).status_code == 200


async def test_manager_sees_team_members_deals_in_other_units(seller, manager, manager2, seeded_db):
    """A team member's deal booked to another unit stays visible to their own manager."""
    elsewhere = await create_opp(seller, seeded_db, org_unit_id=str(seeded_db["unit_b"]))
    assert elsewhere["id"] in {o["id"] for o in (await manager.get(URL)).json()["items"]}
    assert elsewhere["id"] in {o["id"] for o in (await manager2.get(URL)).json()["items"]}


async def test_only_selling_roles_create(presales, seeded_db):
    assert (await presales.post(URL, json=opp_payload(seeded_db))).status_code == 403


async def test_assigning_to_others_needs_manager_role(seller, manager, seeded_db):
    assert (await seller.post(URL, json=opp_payload(seeded_db, owner_id=str(seeded_db["seller2"])))).status_code == 403
    assigned = await create_opp(manager, seeded_db, owner_id=str(seeded_db["seller"]))
    assert assigned["owner_id"] == str(seeded_db["seller"])
    inbox = (await seller.get("/api/v1/notifications")).json()["items"]
    assert inbox[0]["type"] == "opportunity_assigned"


async def test_probability_override_needs_role_and_justification(seller, manager, seeded_db):
    assert (await seller.post(URL, json=opp_payload(seeded_db, probability=50, probability_justification="why"))).status_code == 403
    assert (await manager.post(URL, json=opp_payload(seeded_db, probability=50))).status_code == 422
    opp = await create_opp(manager, seeded_db, probability=50, probability_justification="CIO verbal commitment")
    assert opp["probability"] == 50 and opp["probability_overridden"] is True
    reset = (await manager.patch(f"{URL}/{opp['id']}", json={"probability": 10})).json()
    assert reset["probability_overridden"] is False and reset["probability_justification"] is None


async def test_stage_change_rules_and_history(seller, seeded_db):
    ids = seeded_db
    opp = await create_opp(seller, ids)
    move = f"{URL}/{opp['id']}/stage"
    today = date.today()

    future = {"stage_id": str(ids["stage:Qualification"]), "effective_date": (today + timedelta(days=1)).isoformat()}
    assert (await seller.post(move, json=future)).status_code == 422
    too_early = {"stage_id": str(ids["stage:Qualification"]), "effective_date": (today - timedelta(days=3)).isoformat()}
    assert (await seller.post(move, json=too_early)).status_code == 422  # before creation
    needs_date = {"stage_id": str(ids["stage:Proposal"]), "effective_date": today.isoformat()}
    assert (await seller.post(move, json=needs_date)).status_code == 422
    needs_date["expected_close_date"] = (today + timedelta(days=40)).isoformat()
    moved = (await seller.post(move, json=needs_date)).json()
    assert moved["stage_name"] == "Proposal" and moved["probability"] == 60

    lost = {"stage_id": str(ids["stage:Closed Lost"]), "effective_date": today.isoformat()}
    assert (await seller.post(move, json=lost)).status_code == 422  # loss reason mandatory
    lost["loss_reason_id"] = str(ids["LOSS_REASON:No budget"])
    closed = (await seller.post(move, json=lost)).json()
    assert closed["stage_type"] == "lost" and closed["closed_date"] == today.isoformat()

    reopen = await seller.post(move, json={"stage_id": str(ids["stage:Negotiation"]), "effective_date": today.isoformat()})
    assert reopen.status_code == 422 and reopen.json()["detail"]["code"] == "OPPORTUNITY_CLOSED"
    history = (await seller.get(f"{URL}/{opp['id']}/history")).json()
    assert len(history) == 3


async def test_closed_opportunity_locks_commercial_fields(seller, seeded_db):
    opp = await create_opp(seller, seeded_db)
    await win(seller, opp["id"], seeded_db)
    locked = await seller.patch(f"{URL}/{opp['id']}", json={"value": 1})
    assert locked.status_code == 422 and locked.json()["detail"]["code"] == "OPPORTUNITY_CLOSED"
    ok = await seller.patch(f"{URL}/{opp['id']}", json={"remarks": "PO received", "description": "done"})
    assert ok.status_code == 200 and ok.json()["remarks"] == "PO received"


async def test_backdated_stage_change_cannot_precede_previous(seller, seeded_db):
    from app.core.db import AsyncSessionLocal
    from app.models.opportunity import Opportunity, OpportunityStageHistory

    opp = await create_opp(seller, seeded_db)
    # Pretend the deal was created 30 days ago so back-dating has room.
    async with AsyncSessionLocal() as db:
        row = await db.get(Opportunity, UUID(opp["id"]))
        row.created_at = row.created_at - timedelta(days=30)
        from sqlalchemy import update

        await db.execute(
            update(OpportunityStageHistory)
            .where(OpportunityStageHistory.opportunity_id == row.id)
            .values(effective_date=date.today() - timedelta(days=30))
        )
        await db.commit()
    move = f"{URL}/{opp['id']}/stage"
    ten_days_ago = (date.today() - timedelta(days=10)).isoformat()
    assert (await seller.post(move, json={"stage_id": str(seeded_db["stage:Qualification"]), "effective_date": ten_days_ago})).status_code == 200
    earlier = (date.today() - timedelta(days=20)).isoformat()
    assert (await seller.post(move, json={"stage_id": str(seeded_db["stage:Solutioning"]), "effective_date": earlier})).status_code == 422


async def test_filters_search_sort_and_paging(manager, seeded_db):
    ids = seeded_db
    geo, india, me = str(ids["dim:Geography"]), str(ids["val:India"]), str(ids["val:Middle East"])
    a = await create_opp(manager, ids, name="Alpha", value=5_000_000, dimensions={geo: india})
    b = await create_opp(manager, ids, name="Beta", value=9_000_000, dimensions={geo: me})
    await win(manager, b["id"], ids)

    assert (await manager.get(URL, params={"dim": f"{geo}:{india}"})).json()["total"] == 1
    assert [o["id"] for o in (await manager.get(URL, params={"status": "won"})).json()["items"]] == [b["id"]]
    assert (await manager.get(URL, params={"status": "open"})).json()["items"][0]["id"] == a["id"]
    assert (await manager.get(URL, params={"search": "alp"})).json()["total"] == 1
    assert (await manager.get(URL, params={"search": "ABC Bank"})).json()["total"] == 2
    assert [o["name"] for o in (await manager.get(URL, params={"sort": "value"})).json()["items"]] == ["Alpha", "Beta"]
    assert (await manager.get(URL, params={"period": str(ids["fy"])})).json()["total"] == 1  # only the won deal has a date
    assert (await manager.get(URL, params={"quarter": "none"})).json()["total"] == 1
    assert (await manager.get(URL, params={"org_unit_id": str(ids["root"])})).json()["total"] == 2  # includes sub-units
    page = (await manager.get(URL, params={"limit": 1, "skip": 1})).json()
    assert page["total"] == 2 and len(page["items"]) == 1
    assert (await manager.get(URL, params={"dim": "garbage"})).status_code == 422


async def test_export_csv(seller, seeded_db):
    await create_opp(seller, seeded_db)
    resp = await seller.get(f"{URL}/export")
    assert resp.status_code == 200 and resp.headers["content-type"].startswith("text/csv")
    lines = resp.text.strip().splitlines()
    assert lines[0].startswith("ID,Name,Account") and "Geography" in lines[0] and len(lines) == 2


async def test_inactive_dimension_value_kept_but_not_newly_chosen(admin, seller, seeded_db):
    ids = seeded_db
    opp = await create_opp(seller, ids)
    await admin.patch(f"/api/v1/config/dimensions/{ids['dim:Geography']}/values/{ids['val:Middle East']}", json={"is_active": False})
    # Editing other fields keeps the (now inactive) value.
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"dimensions": {str(ids["dim:Geography"]): str(ids["val:Middle East"])}})).status_code == 200
    assert (await seller.post(URL, json=opp_payload(ids))).status_code == 422


async def test_delete_is_admin_only_and_audited(seller, head, admin, seeded_db):
    opp = await create_opp(seller, seeded_db)
    assert (await head.delete(f"{URL}/{opp['id']}")).status_code == 403
    assert (await admin.delete(f"{URL}/{opp['id']}")).status_code == 204
    from sqlalchemy import select

    from app.core.db import AsyncSessionLocal
    from app.models.audit import UserActivityLog

    async with AsyncSessionLocal() as db:
        actions = (await db.execute(select(UserActivityLog.action).order_by(UserActivityLog.created_at))).scalars().all()
    assert actions == ["opportunity.create", "opportunity.delete"]
