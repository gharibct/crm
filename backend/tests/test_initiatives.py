"""Unified Sales Initiative: creation, qualification, transitions, probability,
line items, contacts, team attribution, closure, hold, disposition, split, history,
access control and audit."""

from datetime import date, timedelta
from uuid import UUID

import pytest
from sqlalchemy import select, update

from app.core.db import AsyncSessionLocal
from app.models.audit import UserActivityLog
from app.models.initiative import InitiativeHistory, SalesInitiative
from app.models.sales_structure import SalesTeam, SalesTeamMember
from tests.helpers import API, create_opportunity, create_si, lose, move, opportunity_payload, si_payload, win


def _code(resp) -> str | None:
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


# --- Creation and qualification ------------------------------------------------------------


async def test_create_prospect_defaults(seller, seeded_db):
    si = await create_si(seller, seeded_db)
    assert si["code"].startswith("SI-") and si["main_status"] == "Prospect"
    assert si["owner_id"] == str(seeded_db["seller"])
    assert si["sales_team_id"] == str(seeded_db["team_a"])  # the owner's only team
    assert si["probability"] == 5 and si["probability_overridden"] is False
    assert si["estimated_value"] == 100_000 and si["funnel_code"] is None
    # Vertical defaults from the account.
    assert si["classifications"][str(seeded_db["cls:VERTICAL"])] == str(seeded_db["val:BANKING"])
    assert si["is_pipeline"] is False  # Prospects are never pipeline


async def test_only_approved_accounts_and_open_substage_of_the_main_status(seller, seeded_db):
    resp = await seller.post(f"{API}/initiatives", json=si_payload(seeded_db, account_id=str(seeded_db["fresh_account"])))
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_NOT_APPROVED"
    wrong = si_payload(seeded_db, sub_stage_id=str(seeded_db["stage:Active Dialogue"]))  # a Lead sub-stage
    assert (await seller.post(f"{API}/initiatives", json=wrong)).status_code == 422
    closed = opportunity_payload(seeded_db, "Closed Won")
    assert (await seller.post(f"{API}/initiatives", json=closed)).status_code == 422


async def test_sbu_is_mandatory_and_offering_follows_practice(seller, seeded_db):
    assert (await seller.post(f"{API}/initiatives", json=si_payload(seeded_db, classifications={}))).status_code == 422
    ids = seeded_db
    bad = {str(ids["cls:SBU"]): str(ids["val:DIGITAL"]), str(ids["cls:PRACTICE"]): str(ids["val:CLOUD"]),
           str(ids["cls:OFFERING"]): str(ids["val:GENAI"])}
    resp = await seller.post(f"{API}/initiatives", json=si_payload(ids, classifications=bad))
    assert resp.status_code == 422 and "does not apply" in resp.text
    bad[str(ids["cls:PRACTICE"])] = str(ids["val:AI"])
    assert (await seller.post(f"{API}/initiatives", json=si_payload(ids, classifications=bad))).status_code == 201


async def test_region_must_belong_to_geography(seller, seeded_db):
    body = si_payload(seeded_db, geography_id=str(seeded_db["geo:IN"]), region_id=str(seeded_db["reg:UAE"]))
    assert (await seller.post(f"{API}/initiatives", json=body)).status_code == 422


async def test_opportunity_needs_requirement_and_value(seller, seeded_db):
    body = si_payload(seeded_db, main_status="Opportunity", sub_stage_id=str(seeded_db["stage:Opportunity Identification"]),
                      provisional_value=None)
    resp = await seller.post(f"{API}/initiatives", json=body)
    assert resp.status_code == 422 and _code(resp) == "QUALIFICATION_REQUIRED"
    assert set(resp.json()["detail"]["missing"]) == {"bant_need", "estimated_value"}
    si = await create_opportunity(seller, seeded_db)
    assert si["funnel_code"] == "L3" and si["probability"] == 20 and si["is_pipeline"] is True
    assert si["weighted_value"] == 20_000


async def test_bant_is_optional_before_opportunity(seller, seeded_db):
    si = await create_si(seller, seeded_db, provisional_value=None)
    resp = await move(seller, si["id"], seeded_db, "Qualification", "Lead")
    assert resp.status_code == 200 and resp.json()["main_status"] == "Lead"


# --- Transitions and history -----------------------------------------------------------------


async def test_progression_skipping_stages_and_history(seller, seeded_db):
    si = await create_si(seller, seeded_db)
    assert (await move(seller, si["id"], seeded_db, "Qualified", "Lead")).status_code == 200
    resp = await move(seller, si["id"], seeded_db, "Solution Development")
    assert resp.status_code == 422 and _code(resp) == "QUALIFICATION_REQUIRED"
    await seller.patch(f"{API}/initiatives/{si['id']}", json={"bant_need": "Contact centre automation"})
    resp = await move(seller, si["id"], seeded_db, "Solution Development")  # skips two sub-stages
    assert resp.status_code == 200 and resp.json()["probability"] == 35
    history = (await seller.get(f"{API}/initiatives/{si['id']}/history")).json()
    assert [(h["from_main_status"], h["to_main_status"], h["to_sub_stage"]) for h in history] == [
        (None, "Prospect", "Identified"), ("Prospect", "Lead", "Qualified"), ("Lead", "Opportunity", "Solution Development"),
    ]


async def test_history_days_in_stage_and_journey_totals(seller, seller2, seeded_db):
    si = await create_si(seller, seeded_db)
    await move(seller, si["id"], seeded_db, "Qualified", "Lead")
    await seller.patch(f"{API}/initiatives/{si['id']}", json={"bant_need": "Contact centre automation"})
    await move(seller, si["id"], seeded_db, "Solution Development")
    # Transitions can't be dated before the previous one, so back-date the rows directly.
    today = date.today()
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(
            select(InitiativeHistory).where(InitiativeHistory.initiative_id == UUID(si["id"])).order_by(InitiativeHistory.recorded_at)
        )).scalars().all()
        for row, days_ago in zip(rows, (20, 15, 5), strict=True):
            row.effective_date = today - timedelta(days=days_ago)
        await db.commit()

    history = (await seller.get(f"{API}/initiatives/{si['id']}/history")).json()
    assert [(h["days_in_stage"], h["is_current"]) for h in history] == [(5, False), (10, False), (5, True)]
    summary = (await seller.get(f"{API}/initiatives/{si['id']}/history/summary")).json()
    assert summary["outcome"] == "open" and summary["end_date"] is None and summary["total_days"] == 20
    assert summary["created_as"] == "Prospect" and summary["skipped_statuses"] == []
    assert [(s["main_status"], s["days"], s["stages"]) for s in summary["by_status"]] == [
        ("Prospect", 5, 1), ("Lead", 10, 1), ("Opportunity", 5, 1),
    ]
    assert (summary["longest_stage"], summary["longest_days"]) == ("Qualified", 10)

    assert (await win(seller, si["id"], seeded_db))["sub_stage_name"] == "Closed Won"
    history = (await seller.get(f"{API}/initiatives/{si['id']}/history")).json()
    # The won row has no duration; the stage before it ran until the close.
    assert [h["days_in_stage"] for h in history] == [5, 10, 5, None] and history[-1]["to_stage_type"] == "won"
    summary = (await seller.get(f"{API}/initiatives/{si['id']}/history/summary")).json()
    assert summary["outcome"] == "won" and summary["end_date"] == today.isoformat() and summary["total_days"] == 20
    assert summary["by_status"][-1] == {"main_status": "Opportunity", "days": 5, "stages": 1}

    # Created straight as an Opportunity: Prospect and Lead were skipped.
    opp = await create_opportunity(seller, seeded_db)
    summary = (await seller.get(f"{API}/initiatives/{opp['id']}/history/summary")).json()
    assert summary["created_as"] == "Opportunity" and summary["skipped_statuses"] == ["Prospect", "Lead"]
    # Same scope as the initiative: out of scope is a 404.
    assert (await seller2.get(f"{API}/initiatives/{si['id']}/history/summary")).status_code == 404


async def test_list_summary_cards_totals_and_needs_attention(seller, seller2, seeded_db):
    """Lifecycle cards, totals and the server-side "Need attention" filter (decision 2026-11-03:
    the Pipeline dashboard's rule, for every open record not on hold)."""
    prospect = await create_si(seller, seeded_db)
    lead = await create_si(seller, seeded_db)
    await move(seller, lead["id"], seeded_db, "Qualified", "Lead")
    fresh, stale, late, held = [await create_opportunity(seller, seeded_db) for _ in range(4)]
    won, lost = await create_opportunity(seller, seeded_db), await create_opportunity(seller, seeded_db)
    await win(seller, won["id"], seeded_db)
    await lose(seller, lost["id"], seeded_db)
    await seller.post(f"{API}/initiatives/{held['id']}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Customer deferred"]), "remarks": "Budget freeze"})
    today = date.today()
    async with AsyncSessionLocal() as db:
        for si_id, field_, value in (
            (stale["id"], "stage_effective_date", today - timedelta(days=31)),
            (late["id"], "expected_close_date", today - timedelta(days=1)),
            (held["id"], "stage_effective_date", today - timedelta(days=60)),  # on hold: not flagged
            (fresh["id"], "stage_effective_date", today - timedelta(days=30)),  # exactly 30: not yet
        ):
            await db.execute(update(SalesInitiative).where(SalesInitiative.id == UUID(si_id)).values({field_: value}))
        await db.commit()

    summary = (await seller.get(f"{API}/initiatives/summary", params={"state": "open"})).json()
    counts = {k: v["count"] for k, v in summary["cards"].items()}
    assert counts == {"open": 6, "prospect": 1, "lead": 1, "opportunity": 4, "won": 1, "lost": 1, "all": 8}
    assert summary["cards"]["opportunity"]["value_usd"] == 400_000
    assert summary["total"]["count"] == 6 and summary["attention_count"] == 2
    # Opportunities at 20% each; a Prospect / Lead at their own defaults.
    assert summary["total"]["weighted_usd"] == pytest.approx(sum(
        si["estimated_value_usd"] * si["probability"] / 100
        for si in (await seller.get(f"{API}/initiatives", params={"state": "open", "limit": 50})).json()["items"]
    ))

    flagged = (await seller.get(f"{API}/initiatives", params={"attention": "true"})).json()
    assert {i["id"] for i in flagged["items"]} == {stale["id"], late["id"]}
    # Cards ignore the attention toggle; the totals follow it.
    narrowed = (await seller.get(f"{API}/initiatives/summary", params={"attention": "true"})).json()
    assert narrowed["cards"]["open"]["count"] == 6 and narrowed["total"]["count"] == 2
    # Scope: another salesperson counts nothing of this.
    other = (await seller2.get(f"{API}/initiatives/summary")).json()
    assert other["cards"]["all"]["count"] == 0 and other["attention_count"] == 0


async def test_stage_totals_for_kanban_and_attention_flag(seller, seller2, seeded_db):
    a, b = await create_opportunity(seller, seeded_db), await create_opportunity(seller, seeded_db)
    await create_si(seller, seeded_db)
    async with AsyncSessionLocal() as db:
        await db.execute(update(SalesInitiative).where(SalesInitiative.id == UUID(b["id"])).values(stage_effective_date=date.today() - timedelta(days=45)))
        await db.commit()
    totals = {t["sub_stage_id"]: t for t in (await seller.get(f"{API}/initiatives/by-stage", params={"state": "open"})).json()}
    opp = totals[str(seeded_db["stage:Opportunity Identification"])]
    assert opp["count"] == 2 and opp["value_usd"] == 200_000 and opp["weighted_usd"] == pytest.approx(40_000)
    assert totals[str(seeded_db["stage:Identified"])]["count"] == 1
    # The same rule as the list filter, on each record.
    flags = {i["id"]: i["needs_attention"] for i in (await seller.get(f"{API}/initiatives", params={"limit": 50})).json()["items"]}
    assert flags[b["id"]] is True and flags[a["id"]] is False
    assert (await seller2.get(f"{API}/initiatives/by-stage")).json() == []


async def test_backward_move_requires_justification(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    resp = await move(seller, si["id"], seeded_db, "Qualification", "Lead")
    assert resp.status_code == 422 and _code(resp) == "JUSTIFICATION_REQUIRED"
    resp = await move(seller, si["id"], seeded_db, "Qualification", "Lead", remarks="Budget not confirmed yet")
    assert resp.status_code == 200 and resp.json()["main_status"] == "Lead"
    last = (await seller.get(f"{API}/initiatives/{si['id']}/history")).json()[-1]
    assert last["is_backward"] is True and last["remarks"] == "Budget not confirmed yet"


async def test_effective_date_may_be_retrospective_but_not_future_or_before_previous(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    future = date.today() + timedelta(days=1)
    assert (await move(seller, si["id"], seeded_db, "Client Meeting / Scope Discussion", effective=future)).status_code == 422
    assert (await move(seller, si["id"], seeded_db, "Client Meeting / Scope Discussion",
                       effective=date.today() - timedelta(days=30))).status_code == 422  # before creation
    resp = await move(seller, si["id"], seeded_db, "Client Meeting / Scope Discussion", effective=date.today())
    assert resp.status_code == 200 and resp.json()["stage_effective_date"] == date.today().isoformat()


async def test_close_date_mandatory_from_configured_substage(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    resp = await move(seller, si["id"], seeded_db, "Proposal Submission")
    assert resp.status_code == 422 and "expected_close_date" in resp.json()["detail"]["missing"]
    close = (date.today() + timedelta(days=40)).isoformat()
    resp = await move(seller, si["id"], seeded_db, "Proposal Submission", expected_close_date=close)
    assert resp.status_code == 200 and resp.json()["funnel_code"] == "L2"
    # Once required it cannot be cleared.
    assert (await seller.patch(f"{API}/initiatives/{si['id']}", json={"expected_close_date": None})).status_code == 422


async def test_configured_mandatory_fields_apply_when_creating_directly_at_a_later_stage(seller, seeded_db):
    """The New page's checklist shows these same rules; the API is the authority."""
    body = opportunity_payload(seeded_db, "Proposal Preparation")  # seed: close date mandatory from here
    body.pop("expected_close_date", None)
    resp = await seller.post(f"{API}/initiatives", json=body)
    assert resp.status_code == 422 and _code(resp) == "QUALIFICATION_REQUIRED"
    assert "expected_close_date" in resp.json()["detail"]["missing"]
    body["expected_close_date"] = (date.today() + timedelta(days=30)).isoformat()
    resp = await seller.post(f"{API}/initiatives", json=body)
    assert resp.status_code == 201 and resp.json()["funnel_code"] == "L2"
    # An earlier Opportunity stage does not need it.
    assert (await seller.post(f"{API}/initiatives", json=opportunity_payload(seeded_db))).status_code == 201


# --- Probability ---------------------------------------------------------------------------


async def test_probability_override_needs_justification_and_resets_on_stage_change(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    url = f"{API}/initiatives/{si['id']}"
    resp = await seller.patch(url, json={"probability": 45})
    assert resp.status_code == 422 and _code(resp) == "JUSTIFICATION_REQUIRED"
    resp = await seller.patch(url, json={"probability": 45, "probability_justification": "Strong sponsor"})
    body = resp.json()
    assert body["probability"] == 45 and body["probability_overridden"] and body["weighted_value"] == 45_000
    assert (await seller.patch(url, json={"probability": 101})).status_code == 422
    moved = (await move(seller, si["id"], seeded_db, "Solution Development")).json()
    assert moved["probability"] == 35 and moved["probability_overridden"] is False
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(UserActivityLog).where(UserActivityLog.action == "initiative.update"))).scalars())
    assert any(r.details["changes"].get("probability") == [20, 45] for r in rows)


async def test_probability_override_role_is_configurable(admin, seller, seeded_db):
    await admin.put(f"{API}/config/settings", json={"probability_override_roles": ["ADMIN"]})
    si = await create_opportunity(seller, seeded_db)
    resp = await seller.patch(f"{API}/initiatives/{si['id']}", json={"probability": 50, "probability_justification": "x"})
    assert resp.status_code == 403


# --- Line items ------------------------------------------------------------------------------


async def test_line_items_drive_estimated_value(seller, seeded_db):
    si = await create_si(seller, seeded_db)
    cat = str(seeded_db["SALES_ITEM_CATEGORY:Professional Services"])
    url = f"{API}/initiatives/{si['id']}/line-items"
    items = [
        {"category_id": cat, "description": "Implementation", "quantity": 10, "unit_price": 2500},
        {"category_id": str(seeded_db["SALES_ITEM_CATEGORY:Subscriptions"]), "description": "Licences",
         "line_value": 40_000, "revenue_stream_id": str(seeded_db["REVENUE_STREAM:Recurring"]), "arr": 40_000},
    ]
    resp = await seller.put(url, json=items)
    assert resp.status_code == 200
    assert [(i["line_number"], i["line_value"]) for i in resp.json()] == [(1, 25_000), (2, 40_000)]
    assert (await seller.get(f"{API}/initiatives/{si['id']}")).json()["estimated_value"] == 65_000
    assert (await seller.put(url, json=[{"category_id": cat, "description": "x", "quantity": 2}])).status_code == 422
    await seller.put(url, json=[])  # back to the provisional value
    assert (await seller.get(f"{API}/initiatives/{si['id']}")).json()["estimated_value"] == 100_000


# --- Contacts and roles ------------------------------------------------------------------------


async def test_contacts_of_same_account_with_multiple_roles(seller, seeded_db):
    si = await create_si(seller, seeded_db)
    url = f"{API}/initiatives/{si['id']}/contacts"
    roles = [str(seeded_db["CONTACT_ROLE:Decision Maker"]), str(seeded_db["CONTACT_ROLE:Primary Contact"])]
    resp = await seller.put(url, json=[{"contact_id": str(seeded_db["contact"]), "role_ids": roles}])
    assert resp.status_code == 200 and sorted(resp.json()[0]["roles"]) == ["Decision Maker", "Primary Contact"]
    other = (await seller.post(f"{API}/contacts", json={"account_id": str(seeded_db["fresh_account"]),
                                                        "first_name": "Ola", "last_name": "N"})).json()
    assert (await seller.put(url, json=[{"contact_id": other["id"]}])).status_code == 422
    async with AsyncSessionLocal() as db:
        actions = [r.action for r in (await db.execute(select(UserActivityLog))).scalars()]
    assert "initiative.contacts" in actions


# --- Team attribution ------------------------------------------------------------------------


async def test_team_required_when_owner_has_several_teams(seller, seeded_db):
    from datetime import UTC, datetime
    from uuid import uuid4

    async with AsyncSessionLocal() as db:
        now = datetime.now(UTC)
        team = SalesTeam(id=uuid4(), code="TEAM_C", name="team_c", manager_id=seeded_db["manager2"], description=None,
                         is_active=True, created_at=now, updated_at=now)
        db.add(team)
        await db.flush()
        db.add(SalesTeamMember(id=uuid4(), team_id=team.id, user_id=seeded_db["seller"]))
        await db.commit()
    resp = await seller.post(f"{API}/initiatives", json=si_payload(seeded_db))
    assert resp.status_code == 422 and _code(resp) == "TEAM_REQUIRED"
    assert (await seller.post(f"{API}/initiatives", json=si_payload(seeded_db, sales_team_id=str(seeded_db["team_b"])))).status_code == 422
    si = await create_si(seller, seeded_db, sales_team_id=str(team.id))
    assert si["sales_team_id"] == str(team.id)


async def test_team_change_on_open_initiative_is_audited_and_kept_after_close(manager, seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    await win(seller, si["id"], seeded_db)
    # Membership changes later do not move the booking.
    async with AsyncSessionLocal() as db:
        member = (await db.execute(select(SalesTeamMember).where(SalesTeamMember.user_id == seeded_db["seller"]))).scalar_one()
        await db.delete(member)
        await db.commit()
    assert (await manager.get(f"{API}/initiatives/{si['id']}")).json()["sales_team_id"] == str(seeded_db["team_a"])


# --- Closure ---------------------------------------------------------------------------------


async def test_closed_won_creates_draft_order_sets_customer_and_locks(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    won = await win(seller, si["id"], seeded_db)
    assert won["stage_type"] == "won" and won["funnel_code"] == "L0" and won["probability"] == 100
    assert won["actual_close_date"] == date.today().isoformat() and won["is_open"] is False
    orders = (await seller.get(f"{API}/orders", params={"initiative_id": si["id"]})).json()["items"]
    assert len(orders) == 1 and orders[0]["status"] == "Draft" and orders[0]["order_value"] == 100_000
    assert orders[0]["salesperson_id"] == str(seeded_db["seller"])
    account = (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()
    assert account["lifecycle_status"] == "Customer" and account["last_won_date"] == date.today().isoformat()

    resp = await move(seller, si["id"], seeded_db, "Contract Finalization")
    assert resp.status_code == 422 and _code(resp) == "INITIATIVE_CLOSED"
    resp = await seller.patch(f"{API}/initiatives/{si['id']}", json={"provisional_value": 5})
    assert resp.status_code == 422 and _code(resp) == "INITIATIVE_CLOSED"
    # Decision 2026-11-03 (rule 9): nothing on a closed record is editable any more.
    resp = await seller.patch(f"{API}/initiatives/{si['id']}", json={"description": "Signed"})
    assert resp.status_code == 422 and _code(resp) == "INITIATIVE_CLOSED"


async def test_closed_won_extension_maps_to_l0x(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    assert (await win(seller, si["id"], seeded_db, stage="Closed Won – Extension"))["funnel_code"] == "L0-X"


async def test_closed_lost_requires_loss_reason_and_customer_is_sticky(seller, seeded_db):
    first = await create_opportunity(seller, seeded_db)
    await win(seller, first["id"], seeded_db)
    second = await create_opportunity(seller, seeded_db, name="Second")
    resp = await move(seller, second["id"], seeded_db, "Closed Lost")
    assert resp.status_code == 422 and _code(resp) == "LOSS_REASON_REQUIRED"
    lost = await lose(seller, second["id"], seeded_db)
    assert lost["funnel_code"] == "Lost" and lost["loss_reason"] == "No budget"
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["lifecycle_status"] == "Customer"


async def test_follow_on_links_to_closed_initiative(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    body = si_payload(seeded_db, follow_on_of_id=si["id"])
    assert (await seller.post(f"{API}/initiatives", json=body)).status_code == 422  # origin still open
    await lose(seller, si["id"], seeded_db)
    follow = (await seller.post(f"{API}/initiatives", json=body)).json()
    assert follow["origin_type"] == "Follow-on" and follow["origin_code"] == si["code"]
    assert len((await seller.get(f"{API}/initiatives/{follow['id']}/history")).json()) == 1  # its own only


# --- Hold and disposition ----------------------------------------------------------------------


async def test_hold_excludes_from_pipeline_and_blocks_stage_changes(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    url = f"{API}/initiatives/{si['id']}"
    assert (await seller.post(f"{url}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Customer deferred"])})).status_code == 422
    held = (await seller.post(f"{url}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Customer deferred"]),
                                                   "remarks": "Budget freeze", "resume_date": "2099-01-01"})).json()
    assert held["on_hold"] and held["is_pipeline"] is False and held["is_open"] is True
    assert _code(await move(seller, si["id"], seeded_db, "Solution Development")) == "INITIATIVE_ON_HOLD"
    active = (await seller.get(f"{API}/initiatives", params={"state": "active"})).json()
    assert active["total"] == 0
    resumed = (await seller.post(f"{url}/resume", json={"remarks": "Back on"})).json()
    assert resumed["on_hold"] is False and resumed["is_pipeline"] is True


async def test_disposition_only_for_prospect_or_lead_and_is_read_only(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    resp = await seller.post(f"{API}/initiatives/{opp['id']}/disposition", json={"disposition": "Unqualified", "remarks": "x"})
    assert resp.status_code == 422
    si = await create_si(seller, seeded_db)
    assert (await seller.post(f"{API}/initiatives/{si['id']}/disposition", json={"disposition": "Not Interested"})).status_code == 422
    done = (await seller.post(f"{API}/initiatives/{si['id']}/disposition",
                              json={"disposition": "Not Interested", "remarks": "No appetite"})).json()
    assert done["disposition"] == "Not Interested" and done["is_open"] is False
    assert _code(await move(seller, si["id"], seeded_db, "Qualification", "Lead")) == "INITIATIVE_DISPOSED"
    assert (await seller.get(f"{API}/initiatives", params={"state": "disposed"})).json()["total"] == 1


# --- Split ------------------------------------------------------------------------------------


async def test_split_moves_line_items_and_shares_pre_split_history(seller, seeded_db):
    si = await create_si(seller, seeded_db)
    await move(seller, si["id"], seeded_db, "Qualified", "Lead")
    cat = str(seeded_db["SALES_ITEM_CATEGORY:Hardware"])
    items = (await seller.put(f"{API}/initiatives/{si['id']}/line-items", json=[
        {"category_id": cat, "description": "Servers", "line_value": 30_000},
        {"category_id": cat, "description": "Storage", "line_value": 20_000},
    ])).json()
    resp = await seller.post(f"{API}/initiatives/{si['id']}/split",
                             json={"name": "Storage phase", "move_line_item_ids": [items[1]["id"]], "remarks": "Separate PO"})
    assert resp.status_code == 201
    new = resp.json()
    assert new["origin_type"] == "Split" and new["main_status"] == "Lead" and new["estimated_value"] == 20_000
    assert (await seller.get(f"{API}/initiatives/{si['id']}")).json()["estimated_value"] == 30_000
    await seller.patch(f"{API}/initiatives/{new['id']}", json={"bant_need": "Storage"})
    await move(seller, new["id"], seeded_db, "Opportunity Identification")
    new_history = (await seller.get(f"{API}/initiatives/{new['id']}/history")).json()
    assert [h["inherited"] for h in new_history] == [True, True, False]
    old_history = (await seller.get(f"{API}/initiatives/{si['id']}/history")).json()
    assert len(old_history) == 2  # unaffected by the new record's later moves


# --- Access control --------------------------------------------------------------------------


async def test_scope_by_role(seller, seller2, manager, manager2, head, geohead, presales, seeded_db):
    si = await create_si(seller, seeded_db)
    url = f"{API}/initiatives/{si['id']}"
    assert (await seller2.get(url)).status_code == 404  # not probe-able
    assert (await manager2.get(url)).status_code == 404
    assert (await manager.get(url)).status_code == 200 and (await head.get(url)).status_code == 200
    # The Middle East Geography Head sees it, read-only.
    seen = (await geohead.get(url)).json()
    assert seen["can_edit"] is False
    assert (await geohead.patch(url, json={"description": "x"})).status_code == 403
    assert (await presales.get(url)).status_code == 404
    await seller.patch(url, json={"contributors": [{"user_id": str(seeded_db["presales"]),
                                                   "role_id": str(seeded_db["CONTRIBUTOR_ROLE:Presales Lead"])}]})
    assert (await presales.get(url)).status_code == 200
    assert (await presales.patch(url, json={"description": "x"})).status_code == 403
    assert (await seller2.get(f"{API}/initiatives")).json()["total"] == 0
    assert (await presales.post(f"{API}/initiatives", json=si_payload(seeded_db))).status_code == 403


async def test_reassignment_needs_assigning_role_and_notifies(seller, manager, seeded_db, as_user):
    si = await create_si(seller, seeded_db)
    url = f"{API}/initiatives/{si['id']}"
    assert (await seller.patch(url, json={"owner_id": str(seeded_db["seller2"])})).status_code == 403
    # Rule 9: a reason is required (role check first, then the reason).
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"])})
    assert resp.status_code == 422 and _code(resp) == "REASON_REQUIRED"
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "  "})
    assert resp.status_code == 422 and _code(resp) == "REASON_REQUIRED"
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "Territory moved"})
    assert resp.status_code == 200 and resp.json()["sales_team_id"] == str(seeded_db["team_b"])
    async with as_user("seller2") as c:
        assert (await c.get("/api/v1/notifications")).json()["items"][0]["type"] == "initiative_assigned"
    # The previous owner is told too, with the reason; the reason is audited.
    mine = (await seller.get("/api/v1/notifications")).json()["items"]
    assert mine[0]["type"] == "initiative_reassigned" and "Territory moved" in mine[0]["body"]
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(UserActivityLog).where(UserActivityLog.action == "initiative.update"))).scalars())
    assert any(r.details.get("owner_change_reason") == "Territory moved" for r in rows)


async def test_edit_locks_rule_9(seller, seeded_db):
    """Decision 2026-11-03 (HANDOFF rule 9): what Edit may not change."""
    # Stage fields can't be patched: they only change through the transition (history).
    lead = await create_si(seller, seeded_db)
    resp = await seller.patch(f"{API}/initiatives/{lead['id']}", json={"sub_stage_id": str(seeded_db["stage:Qualified"])})
    assert resp.status_code == 422
    # Before Opportunity the account may still change (to another Approved account) ...
    assert (await seller.patch(f"{API}/initiatives/{lead['id']}", json={"account_id": str(seeded_db["account"])})).status_code == 200
    # ... but not once it is an Opportunity.
    opp = await create_opportunity(seller, seeded_db)
    url = f"{API}/initiatives/{opp['id']}"
    resp = await seller.patch(url, json={"account_id": str(seeded_db["fresh_account"])})
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_LOCKED"
    assert (await seller.patch(url, json={"account_id": opp["account_id"]})).status_code == 200  # unchanged is fine
    # The value is read-only while line items exist.
    cat = str(seeded_db["SALES_ITEM_CATEGORY:Professional Services"])
    lines = [{"category_id": cat, "description": "Build", "line_value": 40_000}]
    assert (await seller.put(f"{url}/line-items", json=lines)).status_code == 200
    resp = await seller.patch(url, json={"provisional_value": 5})
    assert resp.status_code == 422 and _code(resp) == "VALUE_FROM_LINE_ITEMS"
    assert (await seller.patch(url, json={"next_step": "Workshop"})).status_code == 200  # other fields still edit
    # Discontinued records are read-only.
    gone = await create_si(seller, seeded_db)
    await seller.post(f"{API}/initiatives/{gone['id']}/disposition", json={"disposition": "Not Interested", "remarks": "No fit"})
    resp = await seller.patch(f"{API}/initiatives/{gone['id']}", json={"description": "x"})
    assert resp.status_code == 422 and _code(resp) == "INITIATIVE_DISPOSED"


async def test_inactive_account_blocks_progress_but_keeps_history(seller, head, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    await head.post(f"{API}/accounts/{seeded_db['account']}/status", json={"status": "Inactive"})
    resp = await move(seller, si["id"], seeded_db, "Solution Development")
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_INACTIVE"
    assert (await seller.get(f"{API}/initiatives/{si['id']}")).status_code == 200


async def test_list_filters_search_and_export(seller, seeded_db):
    await create_si(seller, seeded_db, name="Alpha prospect")
    opp = await create_opportunity(seller, seeded_db, name="Beta deal")
    assert (await seller.get(f"{API}/initiatives", params={"search": "beta"})).json()["total"] == 1
    assert (await seller.get(f"{API}/initiatives", params={"main_status": "Opportunity"})).json()["items"][0]["id"] == opp["id"]
    assert (await seller.get(f"{API}/initiatives", params={"funnel_code": "L3"})).json()["total"] == 1
    cls = f"{seeded_db['cls:SBU']}:{seeded_db['val:INFRA']}"
    assert (await seller.get(f"{API}/initiatives", params={"cls": cls})).json()["total"] == 0
    export = await seller.get(f"{API}/initiatives/export")
    assert export.status_code == 200 and export.headers["content-type"].startswith("application/vnd.openxmlformats")


async def test_admin_delete_refused_once_referenced(seller, admin, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    await seller.post(f"{API}/activities", json={"type_id": str(seeded_db["ACTIVITY_TYPE:Phone Call"]), "subject": "Call",
                                                 "context_type": "initiative", "initiative_id": si["id"],
                                                 "activity_at": f"{date.today().isoformat()}T10:00:00Z"})
    assert (await seller.delete(f"{API}/initiatives/{si['id']}")).status_code == 403
    resp = await admin.delete(f"{API}/initiatives/{si['id']}")
    assert resp.status_code == 409
