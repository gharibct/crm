"""Opportunities: creation, qualification, transitions, probability, line items, contacts,
closure, hold, split, history, access control and audit."""

from datetime import date, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, update

from app.core.db import AsyncSessionLocal
from app.models.audit import UserActivityLog
from app.models.opportunity import Opportunity, OpportunityHistory
from tests.helpers import (
    API,
    attach_po,
    create_lead,
    create_opportunity,
    first_line_id,
    fy_date,
    line,
    lose,
    move,
    opportunity_payload,
    win,
)

URL = f"{API}/opportunities"


def _code(resp) -> str | None:
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


# --- Creation and qualification ------------------------------------------------------------


async def test_create_defaults(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    assert opp["code"].startswith("OP-") and opp["legacy_code"] is None and opp["lead_id"] is None
    assert opp["owner_id"] == str(seeded_db["seller"])
    assert opp["manager_name"] == "Manager"  # the owner's reporting manager
    assert opp["funnel_code"] == "L3" and opp["probability"] == 20 and opp["is_pipeline"] is True
    assert opp["weighted_value"] == 20_000
    # Vertical defaults from the account.
    assert opp["classifications"][str(seeded_db["cls:VERTICAL"])] == str(seeded_db["val:BANKING"])


async def test_only_approved_accounts_and_open_opportunity_substages(seller, seeded_db):
    resp = await seller.post(URL, json=opportunity_payload(seeded_db, account_id=str(seeded_db["fresh_account"])))
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_NOT_APPROVED"
    assert (await seller.post(URL, json=opportunity_payload(seeded_db, "Qualified"))).status_code == 422  # a Lead stage
    assert (await seller.post(URL, json=opportunity_payload(seeded_db, "Closed Won"))).status_code == 422


async def test_sbu_and_offering_are_on_the_lines_not_the_header(seller, seeded_db):
    """Decision 2026-11-27: an opportunity needs at least one line; SBU, Service Offering and Product are chosen per
    line (header choices for them are ignored); Vertical stays on the header."""
    ids = seeded_db
    assert (await seller.post(URL, json=opportunity_payload(ids, line_items=[]))).status_code == 422
    header = {str(ids["cls:SBU"]): str(ids["val:INFRA"]), str(ids["cls:OFFERING"]): str(ids["val:MIGRATION"])}
    opp = (await seller.post(URL, json=opportunity_payload(ids, classifications=header))).json()
    assert str(ids["cls:SBU"]) not in opp["classifications"] and str(ids["cls:OFFERING"]) not in opp["classifications"]
    assert opp["classifications"][str(ids["cls:VERTICAL"])] == str(ids["val:BANKING"])
    assert opp["sbus"] == ["Digital"] and opp["sells"] == ["GenAI Assistant"]
    # Services needs a Service Offering, Product a Product; the SBU must be an SBU value.
    no_offering = {k: v for k, v in line(ids).items() if k != "offering_value_id"}
    no_product = {k: v for k, v in line(ids, product="MAXIMO").items() if k != "product_value_id"}
    for bad in (no_offering, no_product, line(ids, sbu="GENAI"), line(ids, offering="MAXIMO"), line(ids, product="GENAI")):
        assert (await seller.post(URL, json=opportunity_payload(ids, line_items=[bad]))).status_code == 422, bad


async def test_region_must_belong_to_geography(seller, seeded_db):
    body = opportunity_payload(seeded_db, geography_id=str(seeded_db["geo:IN"]), region_id=str(seeded_db["reg:UAE"]))
    assert (await seller.post(URL, json=body)).status_code == 422


async def test_opportunity_needs_requirement_and_value(seller, seeded_db):
    # At L3 only the value is needed (decision 2026-11-29); from L2 the specific requirement (Need) too.
    body = opportunity_payload(seeded_db, provisional_value=0, bant_need=None)
    resp = await seller.post(URL, json=body)
    assert resp.status_code == 422 and _code(resp) == "QUALIFICATION_REQUIRED"
    assert resp.json()["detail"]["missing"] == ["estimated_value"]
    opp = await create_opportunity(seller, seeded_db, bant_need=None)
    resp = await move(seller, opp["id"], seeded_db, "Proposal Preparation", expected_close_date="2027-01-31", change_reason="Test")
    assert resp.status_code == 422 and resp.json()["detail"]["missing"] == ["bant_need"]
    l2 = opportunity_payload(seeded_db, "Proposal Submission", bant_need=None, expected_close_date="2027-01-31")
    resp = await seller.post(URL, json=l2)
    assert resp.status_code == 422 and resp.json()["detail"]["missing"] == ["bant_need"]


# --- Transitions and history -----------------------------------------------------------------


async def test_progression_skipping_stages_and_history(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    resp = await move(seller, opp["id"], seeded_db, "Solution Development")  # skips a sub-stage
    assert resp.status_code == 200 and resp.json()["probability"] == 35
    # Lead stages are not opportunity stages: an opportunity never goes back to a Lead.
    assert (await move(seller, opp["id"], seeded_db, "Qualified")).status_code == 422
    back = await move(seller, opp["id"], seeded_db, "Opportunity Identification", remarks="Scope reopened")
    assert back.status_code == 200
    history = (await seller.get(f"{URL}/{opp['id']}/history")).json()
    assert [(h["from_sub_stage"], h["to_sub_stage"], h["is_backward"]) for h in history] == [
        ("", "Opportunity Identification", False), ("Opportunity Identification", "Solution Development", False),
        ("Solution Development", "Opportunity Identification", True),
    ]


async def test_history_days_in_stage_and_journey_totals(seller, seller2, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    close = (date.today() + timedelta(days=30)).isoformat()
    await move(seller, opp["id"], seeded_db, "Proposal Submission", expected_close_date=close, change_reason="Test")
    # Transitions can't be dated before the previous one, so back-date the rows directly.
    today = date.today()
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(
            select(OpportunityHistory).where(OpportunityHistory.opportunity_id == UUID(opp["id"])).order_by(OpportunityHistory.recorded_at)
        )).scalars().all()
        for row, days_ago in zip(rows, (20, 5), strict=True):
            row.effective_date = today - timedelta(days=days_ago)
        await db.commit()

    history = (await seller.get(f"{URL}/{opp['id']}/history")).json()
    assert [(h["days_in_stage"], h["is_current"]) for h in history] == [(15, False), (5, True)]
    summary = (await seller.get(f"{URL}/{opp['id']}/history/summary")).json()
    assert summary["outcome"] == "open" and summary["end_date"] is None and summary["total_days"] == 20
    assert [(s["funnel_code"], s["days"], s["stages"]) for s in summary["by_funnel"]] == [("L3", 15, 1), ("L2", 5, 1)]
    assert (summary["longest_stage"], summary["longest_days"]) == ("Opportunity Identification", 15)

    assert (await win(seller, opp["id"], seeded_db))["sub_stage_name"] == "Closed Won"
    history = (await seller.get(f"{URL}/{opp['id']}/history")).json()
    # The won row has no duration; the stage before it ran until the close.
    assert [h["days_in_stage"] for h in history] == [15, 5, None] and history[-1]["to_stage_type"] == "won"
    summary = (await seller.get(f"{URL}/{opp['id']}/history/summary")).json()
    assert summary["outcome"] == "won" and summary["end_date"] == today.isoformat() and summary["total_days"] == 20
    # Same scope as the opportunity: out of scope is a 404.
    assert (await seller2.get(f"{URL}/{opp['id']}/history/summary")).status_code == 404


async def test_list_summary_cards_totals_and_needs_attention(seller, seller2, seeded_db):
    """Lifecycle cards, totals and the server-side "Need attention" filter (decision 2026-11-03: the Pipeline
    dashboard's rule, for every open record not on hold). Held opportunities count nowhere (2026-11-27)."""
    fresh, stale, late, held = [await create_opportunity(seller, seeded_db) for _ in range(4)]
    won, lost = await create_opportunity(seller, seeded_db), await create_opportunity(seller, seeded_db)
    await win(seller, won["id"], seeded_db)
    await lose(seller, lost["id"], seeded_db)
    await create_lead(seller, seeded_db)  # leads never appear here
    await seller.post(f"{URL}/{held['id']}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Customer deferred"]), "remarks": "Budget freeze"})
    today = date.today()
    async with AsyncSessionLocal() as db:
        for opp_id, field_, value in (
            (stale["id"], "stage_effective_date", today - timedelta(days=31)),
            (late["id"], "expected_close_date", today - timedelta(days=1)),
            (held["id"], "stage_effective_date", today - timedelta(days=60)),  # on hold: not flagged
            (fresh["id"], "stage_effective_date", today - timedelta(days=30)),  # exactly 30: not yet
        ):
            await db.execute(update(Opportunity).where(Opportunity.id == UUID(opp_id)).values({field_: value}))
        await db.commit()

    summary = (await seller.get(f"{URL}/summary", params={"state": "open"})).json()
    counts = {k: v["count"] for k, v in summary["cards"].items()}
    assert counts == {"open": 3, "on_hold": 1, "won": 1, "lost": 1, "all": 6}
    assert summary["cards"]["open"]["value_usd"] == 300_000
    assert summary["total"]["count"] == 3 and summary["attention_count"] == 2
    on_hold = (await seller.get(URL, params={"state": "on_hold"})).json()["items"]
    assert [o["id"] for o in on_hold] == [held["id"]]
    assert summary["total"]["weighted_usd"] == pytest.approx(60_000)  # 3 x 100,000 at 20%

    flagged = (await seller.get(URL, params={"attention": "true"})).json()
    assert {i["id"] for i in flagged["items"]} == {stale["id"], late["id"]}
    # Cards ignore the attention toggle; the totals follow it.
    narrowed = (await seller.get(f"{URL}/summary", params={"attention": "true"})).json()
    assert narrowed["cards"]["open"]["count"] == 3 and narrowed["total"]["count"] == 2
    # Scope: another salesperson counts nothing of this.
    other = (await seller2.get(f"{URL}/summary")).json()
    assert other["cards"]["all"]["count"] == 0 and other["attention_count"] == 0


async def test_stage_totals_for_kanban_and_attention_flag(seller, seller2, seeded_db):
    a, b = await create_opportunity(seller, seeded_db), await create_opportunity(seller, seeded_db)
    async with AsyncSessionLocal() as db:
        await db.execute(update(Opportunity).where(Opportunity.id == UUID(b["id"])).values(stage_effective_date=date.today() - timedelta(days=45)))
        await db.commit()
    totals = {t["sub_stage_id"]: t for t in (await seller.get(f"{URL}/by-stage", params={"state": "open"})).json()}
    opp = totals[str(seeded_db["stage:Opportunity Identification"])]
    assert opp["count"] == 2 and opp["value_usd"] == 200_000 and opp["weighted_usd"] == pytest.approx(40_000)
    # The same rule as the list filter, on each record.
    flags = {i["id"]: i["needs_attention"] for i in (await seller.get(URL, params={"limit": 50})).json()["items"]}
    assert flags[b["id"]] is True and flags[a["id"]] is False
    assert (await seller2.get(f"{URL}/by-stage")).json() == []


async def test_effective_date_may_be_retrospective_but_not_future_or_before_previous(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    future = date.today() + timedelta(days=1)
    assert (await move(seller, opp["id"], seeded_db, "Client Meeting / Scope Discussion", effective=future)).status_code == 422
    assert (await move(seller, opp["id"], seeded_db, "Client Meeting / Scope Discussion",
                       effective=date.today() - timedelta(days=30))).status_code == 422  # before creation
    resp = await move(seller, opp["id"], seeded_db, "Client Meeting / Scope Discussion", effective=date.today())
    assert resp.status_code == 200 and resp.json()["stage_effective_date"] == date.today().isoformat()


async def test_close_date_mandatory_from_configured_substage(seller, seeded_db):
    # Required on every open opportunity since 2026-12-02 (it dates the system revenue row): never cleared.
    opp = await create_opportunity(seller, seeded_db)
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": None})
    assert resp.status_code == 422 and _code(resp) == "EXPECTED_CLOSE_REQUIRED"
    close = (date.today() + timedelta(days=40)).isoformat()
    resp = await move(seller, opp["id"], seeded_db, "Proposal Submission", expected_close_date=close, change_reason="Test")
    assert resp.status_code == 200 and resp.json()["funnel_code"] == "L2"
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"expected_close_date": None})).status_code == 422


async def test_configured_mandatory_fields_apply_when_creating_directly_at_a_later_stage(seller, seeded_db):
    """The New page's checklist shows these same rules; the API is the authority."""
    body = opportunity_payload(seeded_db, "Proposal Preparation")
    del body["expected_close_date"]  # required at every stage since 2026-12-02 (request validation)
    assert (await seller.post(URL, json=body)).status_code == 422
    body["expected_close_date"] = (date.today() + timedelta(days=30)).isoformat()
    resp = await seller.post(URL, json=body)
    assert resp.status_code == 201 and resp.json()["funnel_code"] == "L2"
    # An earlier Opportunity stage needs it too, and the default payload carries it.
    assert (await seller.post(URL, json=opportunity_payload(seeded_db))).status_code == 201


# --- Probability ---------------------------------------------------------------------------


async def test_probability_override_needs_justification_and_resets_on_stage_change(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    url = f"{URL}/{opp['id']}"
    resp = await seller.patch(url, json={"probability": 45})
    assert resp.status_code == 422 and _code(resp) == "JUSTIFICATION_REQUIRED"
    resp = await seller.patch(url, json={"probability": 45, "probability_justification": "Strong sponsor"})
    body = resp.json()
    assert body["probability"] == 45 and body["probability_overridden"] and body["weighted_value"] == 45_000
    assert (await seller.patch(url, json={"probability": 101})).status_code == 422
    moved = (await move(seller, opp["id"], seeded_db, "Solution Development")).json()
    assert moved["probability"] == 35 and moved["probability_overridden"] is False
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(UserActivityLog).where(UserActivityLog.action == "opportunity.update"))).scalars())
    assert any(r.details["changes"].get("probability") == [20, 45] for r in rows)


async def test_probability_override_role_is_configurable(admin, seller, seeded_db):
    roles = {r["code"]: r["id"] for r in (await admin.get(f"{API}/roles")).json()}
    detail = (await admin.get(f"{API}/roles/{roles['SALESPERSON']}")).json()
    kept = [p for p in detail["permissions"] if p != "opportunity.override_probability"]
    assert (await admin.put(f"{API}/roles/{roles['SALESPERSON']}", json={"permissions": kept})).status_code == 200
    opp = await create_opportunity(seller, seeded_db)
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"probability": 50, "probability_justification": "x"})
    assert resp.status_code == 403


# --- Line items and contacts -----------------------------------------------------------------


async def test_line_items_drive_estimated_value(seller, seeded_db):
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    url = f"{URL}/{opp['id']}/line-items"
    items = [
        line(ids, None, description="Implementation", quantity=10, unit_price=2500),
        line(ids, 40_000, sbu="INFRA", product="MAXIMO", description="Licences",
             revenue_stream_id=str(ids["REVENUE_STREAM:Product License"]), arr=40_000),
    ]
    resp = await seller.put(url, json=items)
    assert resp.status_code == 200
    assert [(i["line_number"], i["line_value"], i["item_type"]) for i in resp.json()] == [
        (1, 25_000, "Services"), (2, 40_000, "Product")]
    assert resp.json()[1]["product"] == "IBM Maximo" and resp.json()[1]["sbu"] == "Infrastructure"
    got = (await seller.get(f"{URL}/{opp['id']}")).json()
    assert got["estimated_value"] == 65_000 and got["sbus"] == ["Infrastructure", "Digital"]  # largest line first
    assert (await seller.put(url, json=[line(ids, None, quantity=2)])).status_code == 422
    resp = await seller.put(url, json=[])  # at least one line
    assert resp.status_code == 422 and _code(resp) == "QUALIFICATION_REQUIRED"
    # A line sent with its id is kept (with its revenue schedule); the others are replaced.
    first = (await seller.get(url)).json()[0]
    kept = (await seller.put(url, json=[line(ids, 10_000, id=first["id"])])).json()
    assert [i["id"] for i in kept] == [first["id"]]
    assert (await seller.put(url, json=[line(ids, 1, id=str(uuid4()))])).status_code == 422


async def test_contacts_of_same_account_with_multiple_roles(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    url = f"{URL}/{opp['id']}/contacts"
    roles = [str(seeded_db["CONTACT_ROLE:Decision Maker"]), str(seeded_db["CONTACT_ROLE:Primary Contact"])]
    resp = await seller.put(url, json=[{"contact_id": str(seeded_db["contact"]), "role_ids": roles}])
    assert resp.status_code == 200 and sorted(resp.json()[0]["roles"]) == ["Decision Maker", "Primary Contact"]
    other = (await seller.post(f"{API}/contacts", json={"account_id": str(seeded_db["fresh_account"]),
                                                        "first_name": "Ola", "last_name": "N"})).json()
    assert (await seller.put(url, json=[{"contact_id": other["id"]}])).status_code == 422
    async with AsyncSessionLocal() as db:
        actions = [r.action for r in (await db.execute(select(UserActivityLog))).scalars()]
    assert "opportunity.contacts" in actions


# --- Team attribution ------------------------------------------------------------------------


# --- Closure ---------------------------------------------------------------------------------


async def test_closed_won_creates_draft_order_sets_customer_and_locks(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    won = await win(seller, opp["id"], seeded_db)
    assert won["stage_type"] == "won" and won["funnel_code"] == "L0" and won["probability"] == 100
    assert won["actual_close_date"] == date.today().isoformat() and won["is_open"] is False
    orders = (await seller.get(f"{API}/orders", params={"opportunity_id": opp["id"]})).json()["items"]
    assert len(orders) == 1 and orders[0]["status"] == "Draft" and orders[0]["order_value"] == 100_000
    assert orders[0]["salesperson_id"] == str(seeded_db["seller"])
    account = (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()
    assert account["lifecycle_status"] == "Customer" and account["last_won_date"] == date.today().isoformat()

    resp = await move(seller, opp["id"], seeded_db, "Contract Finalization")
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    resp = await seller.put(f"{URL}/{opp['id']}/line-items", json=[line(seeded_db, 5)])
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    # Decision 2026-11-03 (rule 9): nothing on a closed record is editable any more.
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"description": "Signed"})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


async def test_closed_won_requires_po_contract_number_and_file(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    other = await create_opportunity(seller, seeded_db, name="Other")
    resp = await move(seller, opp["id"], seeded_db, "Closed Won", po_number=None, po_attachment_id=None)
    assert resp.status_code == 422 and _code(resp) == "PO_CONTRACT_REQUIRED"
    assert resp.json()["detail"]["missing"] == ["PO / Contract Number", "PO / Contract Attachment"]
    po = await attach_po(seller, opp["id"], "PO-77")
    resp = await move(seller, opp["id"], seeded_db, "Closed Won", po_number="  ", po_attachment_id=po["po_attachment_id"])
    assert resp.status_code == 422 and resp.json()["detail"]["missing"] == ["PO / Contract Number"]
    # The file must belong to this opportunity, not another record.
    foreign = await attach_po(seller, other["id"])
    resp = await move(seller, opp["id"], seeded_db, "Closed Won", po_number="PO-77", po_attachment_id=foreign["po_attachment_id"])
    assert resp.status_code == 422 and _code(resp) == "PO_CONTRACT_REQUIRED"
    # Nothing changed while refused.
    assert (await seller.get(f"{URL}/{opp['id']}")).json()["stage_type"] == "open"

    won = (await move(seller, opp["id"], seeded_db, "Closed Won", po_number=" PO-77 ", po_attachment_id=po["po_attachment_id"])).json()
    assert won["po_number"] == "PO-77" and won["po_attachment_id"] == po["po_attachment_id"]
    assert won["po_attachment_name"] == "po.pdf"
    # Files of a won opportunity cannot be removed, even by their uploader.
    resp = await seller.delete(f"{API}/attachments/opportunity/{opp['id']}/{po['po_attachment_id']}")
    assert resp.status_code == 422 and _code(resp) == "ATTACHMENT_LOCKED"


async def test_after_closed_won_only_revenue_and_attachments_can_be_added(seller, seeded_db):
    """Decision 2026-12-03: files can be added (not removed), revenue stays editable, everything else is locked."""
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    files = f"{API}/attachments/opportunity/{opp['id']}"
    early = (await seller.post(files, files={"file": ("brief.txt", b"x", "text/plain")})).json()
    task = (await seller.post(f"{API}/tasks", json={
        "title": "Send proposal", "assignee_id": str(ids["seller"]), "due_date": date.today().isoformat(),
        "opportunity_id": opp["id"]})).json()
    activity = (await seller.post(f"{API}/activities", json={
        "type_id": str(ids["ACTIVITY_TYPE:Customer / Prospect Visit"]), "purpose_id": str(ids["ACTIVITY_PURPOSE:Introduction"]),
        "subject": "Pitch", "context_type": "opportunity", "account_id": str(ids["account"]),
        "opportunity_id": opp["id"], "activity_at": f"{date.today().isoformat()}T00:00:01Z"})).json()
    await win(seller, opp["id"], ids)

    # Activities and tasks made before the win are frozen too, files on them included.
    got = (await seller.get(f"{API}/tasks/{task['id']}")).json()
    assert got["can_edit"] is False and got["can_progress"] is False and "Closed Won" in got["locked_reason"]
    resp = await seller.patch(f"{API}/tasks/{task['id']}", json={"status": "Completed"})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    got = (await seller.get(f"{API}/activities/{activity['id']}")).json()
    assert got["can_edit"] is False and got["locked_reason"]
    resp = await seller.patch(f"{API}/activities/{activity['id']}", json={"subject": "Changed"})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    resp = await seller.delete(f"{API}/activities/{activity['id']}")
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    resp = await seller.post(f"{API}/attachments/task/{task['id']}", files={"file": ("n.txt", b"x", "text/plain")})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"

    added = await seller.post(files, files={"file": ("handover.txt", b"y", "text/plain")})
    assert added.status_code == 201
    for file_id in (early["id"], added.json()["id"]):
        resp = await seller.delete(f"{files}/{file_id}")
        assert resp.status_code == 422 and _code(resp) == "ATTACHMENT_LOCKED"
    assert (await seller.get(f"{URL}/{opp['id']}/revenue")).status_code == 200

    resp = await seller.post(f"{API}/tasks", json={
        "title": "Kick-off", "assignee_id": str(ids["seller"]), "due_date": date.today().isoformat(), "opportunity_id": opp["id"]})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    resp = await seller.post(f"{API}/activities", json={
        "type_id": str(ids["ACTIVITY_TYPE:Customer / Prospect Visit"]), "purpose_id": str(ids["ACTIVITY_PURPOSE:Introduction"]),
        "subject": "Thanks visit", "context_type": "opportunity", "account_id": str(ids["account"]),
        "opportunity_id": opp["id"], "activity_at": f"{date.today().isoformat()}T00:00:01Z"})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    resp = await seller.put(f"{URL}/{opp['id']}/contacts", json=[])
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


async def test_after_closed_lost_only_attachments_can_be_added(seller, seeded_db):
    """Decision 2026-12-03: Closed Lost follows the Closed Won rule, and its revenue is locked too."""
    ids = seeded_db
    opp = await create_opportunity(seller, ids)
    files = f"{API}/attachments/opportunity/{opp['id']}"
    file_id = (await seller.post(files, files={"file": ("a.txt", b"x", "text/plain")})).json()["id"]
    row = {"line_item_id": await first_line_id(seller, opp["id"]), "description": "Delivery", "revenue_date": fy_date(1),
           "revenue_type_id": str(ids["REVENUE_STREAM:Hardware"]), "amount": 1_000}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=row)).status_code == 201
    await lose(seller, opp["id"], ids)

    assert (await seller.post(files, files={"file": ("b.txt", b"y", "text/plain")})).status_code == 201
    resp = await seller.delete(f"{files}/{file_id}")
    assert resp.status_code == 422 and _code(resp) == "ATTACHMENT_LOCKED"
    assert "Only attachments can be added" in resp.json()["detail"]["message"]
    revenue = (await seller.get(f"{URL}/{opp['id']}/revenue")).json()
    resp = await seller.delete(f"{URL}/{opp['id']}/revenue/{revenue['items'][0]['id']}")
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    resp = await seller.post(f"{API}/tasks", json={
        "title": "Debrief", "assignee_id": str(ids["seller"]), "due_date": date.today().isoformat(), "opportunity_id": opp["id"]})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    resp = await seller.post(f"{API}/activities", json={
        "type_id": str(ids["ACTIVITY_TYPE:Customer / Prospect Visit"]), "purpose_id": str(ids["ACTIVITY_PURPOSE:Introduction"]),
        "subject": "Loss review", "context_type": "opportunity", "account_id": str(ids["account"]),
        "opportunity_id": opp["id"], "activity_at": f"{date.today().isoformat()}T00:00:01Z"})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


async def test_closed_lost_needs_no_po_contract(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    lost = await lose(seller, opp["id"], seeded_db)
    assert lost["po_number"] is None and lost["po_attachment_id"] is None


async def test_closed_won_extension_maps_to_l0x(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    assert (await win(seller, opp["id"], seeded_db, stage="Closed Won – Extension"))["funnel_code"] == "L0-X"


async def test_closed_lost_requires_loss_reason_and_customer_is_sticky(seller, seeded_db):
    first = await create_opportunity(seller, seeded_db)
    await win(seller, first["id"], seeded_db)
    second = await create_opportunity(seller, seeded_db, name="Second")
    resp = await move(seller, second["id"], seeded_db, "Closed Lost")
    assert resp.status_code == 422 and _code(resp) == "LOSS_REASON_REQUIRED"
    lost = await lose(seller, second["id"], seeded_db)
    assert lost["funnel_code"] == "Lost" and lost["loss_reason"] == "No budget"
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["lifecycle_status"] == "Customer"


async def test_follow_on_links_to_closed_opportunity(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    body = opportunity_payload(seeded_db, follow_on_of_id=opp["id"])
    assert (await seller.post(URL, json=body)).status_code == 422  # origin still open
    await lose(seller, opp["id"], seeded_db)
    follow = (await seller.post(URL, json=body)).json()
    assert follow["origin_type"] == "Follow-on" and follow["origin_code"] == opp["code"]
    assert len((await seller.get(f"{URL}/{follow['id']}/history")).json()) == 1  # its own only


# --- Hold ----------------------------------------------------------------------------------------


async def test_hold_excludes_from_pipeline_and_blocks_stage_changes(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    url = f"{URL}/{opp['id']}"
    assert (await seller.post(f"{url}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Customer deferred"])})).status_code == 422
    held = (await seller.post(f"{url}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Customer deferred"]),
                                                   "remarks": "Budget freeze", "resume_date": "2099-01-01"})).json()
    assert held["on_hold"] and held["is_pipeline"] is False and held["is_open"] is True
    assert _code(await move(seller, opp["id"], seeded_db, "Solution Development")) == "OPPORTUNITY_ON_HOLD"
    assert (await seller.get(URL, params={"state": "open"})).json()["total"] == 0
    # The funnel status of a held deal is Hold, and no funnel code filter finds it.
    assert held["funnel_code"] == "Hold"
    assert (await seller.get(URL, params={"funnel_code": opp["funnel_code"]})).json()["total"] == 0
    resumed = (await seller.post(f"{url}/resume", json={"remarks": "Back on"})).json()
    assert resumed["on_hold"] is False and resumed["is_pipeline"] is True
    assert resumed["funnel_code"] == opp["funnel_code"]


async def test_deactivating_the_owner_puts_open_opportunities_on_hold(admin, seller, seeded_db):
    open_opp = await create_opportunity(seller, seeded_db)
    won_opp = await win(seller, (await create_opportunity(seller, seeded_db))["id"], seeded_db)
    assert (await admin.put(f"{API}/users/{seeded_db['seller']}", json={"is_active": False})).status_code == 200
    async with AsyncSessionLocal() as db:
        held = await db.get(Opportunity, UUID(open_opp["id"]))
        closed = await db.get(Opportunity, UUID(won_opp["id"]))
        assert held.on_hold and held.hold_resume_date is None and held.hold_remarks.startswith("Owner inactive")
        assert closed.on_hold is False  # closed deals are left alone
        audit = (await db.execute(select(UserActivityLog).where(
            UserActivityLog.entity_id == held.id, UserActivityLog.action == "opportunity.hold"))).scalars().all()
        assert len(audit) == 1


# --- Split ------------------------------------------------------------------------------------


async def test_split_moves_line_items_and_shares_pre_split_history(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    await move(seller, opp["id"], seeded_db, "Solution Development")
    items = (await seller.put(f"{URL}/{opp['id']}/line-items", json=[
        line(seeded_db, 30_000, product="MAXIMO", description="Servers"),
        line(seeded_db, 20_000, product="SAPS4", description="Storage"),
    ])).json()
    revenue = {"line_item_id": items[1]["id"], "description": "Delivery", "revenue_date": fy_date(10),
               "revenue_type_id": str(seeded_db["REVENUE_STREAM:Hardware"]),
               "amount": 20_000}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=revenue)).status_code == 201
    split_url = f"{URL}/{opp['id']}/split"
    # Both opportunities need a line: moving every line is refused.
    every = {"name": "All", "move_line_item_ids": [i["id"] for i in items], "remarks": "x"}
    assert (await seller.post(split_url, json=every)).status_code == 422
    resp = await seller.post(split_url, json={"name": "Storage phase", "move_line_item_ids": [items[1]["id"]], "remarks": "Separate PO"})
    assert resp.status_code == 201
    new = resp.json()
    assert new["origin_type"] == "Split" and new["sub_stage_name"] == "Solution Development" and new["estimated_value"] == 20_000
    # The moved line takes its revenue rows along.
    moved = (await seller.get(f"{URL}/{new['id']}/line-items")).json()
    assert moved[0]["line_number"] == 1 and moved[0]["scheduled_total"] == 20_000
    assert (await seller.get(f"{URL}/{new['id']}/revenue")).json()["total"] == 20_000
    # The source keeps only its own line's hidden row.
    left = (await seller.get(f"{URL}/{opp['id']}/revenue")).json()
    assert left["items"] == [] and left["auto_scheduled"] == 30_000
    assert (await seller.get(f"{URL}/{opp['id']}")).json()["estimated_value"] == 30_000
    await move(seller, new["id"], seeded_db, "Client Meeting / Scope Discussion")
    new_history = (await seller.get(f"{URL}/{new['id']}/history")).json()
    assert [h["inherited"] for h in new_history] == [True, True, False]
    old_history = (await seller.get(f"{URL}/{opp['id']}/history")).json()
    assert len(old_history) == 2  # unaffected by the new record's later moves


# --- Access control --------------------------------------------------------------------------


async def test_scope_by_role(seller, seller2, manager, manager2, head, geohead, presales, admin, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    url = f"{URL}/{opp['id']}"
    assert (await seller2.get(url)).status_code == 404  # not probe-able
    assert (await manager2.get(url)).status_code == 404
    assert (await manager.get(url)).status_code == 200 and (await head.get(url)).status_code == 200
    # A peer branch sees nothing (geography Heads were retired). The Administrator's role has opportunity.edit_all
    # (decision 2026-11-29); read-only all-data grants are covered in test_access_visibility.
    assert (await geohead.get(url)).status_code == 404
    seen = (await admin.get(url)).json()
    assert seen["can_edit"] is True
    assert (await admin.patch(url, json={"description": "x"})).status_code == 200
    assert (await presales.get(url)).status_code == 404
    # Being a contributor no longer grants visibility (decision 2026-11-28).
    await seller.patch(url, json={"contributors": [{"user_id": str(seeded_db["presales"]),
                                                   "role_id": str(seeded_db["CONTRIBUTOR_ROLE:Presales Lead"])}]})
    assert (await presales.get(url)).status_code == 404
    assert (await seller2.get(URL)).json()["total"] == 0
    assert (await presales.post(URL, json=opportunity_payload(seeded_db))).status_code == 403


async def test_reassignment_needs_assigning_role_and_notifies(seller, manager, seeded_db, as_user):
    opp = await create_opportunity(seller, seeded_db)
    url = f"{URL}/{opp['id']}"
    assert (await seller.patch(url, json={"owner_id": str(seeded_db["seller2"])})).status_code == 403
    # Rule 9: a reason is required (role check first, then the reason).
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"])})
    assert resp.status_code == 422 and _code(resp) == "REASON_REQUIRED"
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "  "})
    assert resp.status_code == 422 and _code(resp) == "REASON_REQUIRED"
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "Territory moved"})
    assert resp.status_code == 200 and resp.json()["manager_name"] == "Manager2"
    async with as_user("seller2") as c:
        assert (await c.get("/api/v1/notifications")).json()["items"][0]["type"] == "opportunity_assigned"
    # The previous owner is told too, with the reason; the reason is audited.
    mine = (await seller.get("/api/v1/notifications")).json()["items"]
    assert mine[0]["type"] == "opportunity_reassigned" and "Territory moved" in mine[0]["body"]
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(UserActivityLog).where(UserActivityLog.action == "opportunity.update"))).scalars())
    assert any(r.details.get("owner_change_reason") == "Territory moved" for r in rows)


async def test_edit_locks_rule_9(seller, seeded_db):
    """Decision 2026-11-03 (HANDOFF rule 9): what Edit may not change."""
    opp = await create_opportunity(seller, seeded_db)
    url = f"{URL}/{opp['id']}"
    # Stage fields can't be patched: they only change through the transition (history).
    assert (await seller.patch(url, json={"sub_stage_id": str(seeded_db["stage:Solution Development"])})).status_code == 422
    # The account of an opportunity is fixed.
    resp = await seller.patch(url, json={"account_id": str(seeded_db["fresh_account"])})
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_LOCKED"
    assert (await seller.patch(url, json={"account_id": opp["account_id"]})).status_code == 200  # unchanged is fine
    # The value is the sum of the lines: there is no value field on the opportunity to edit.
    assert (await seller.patch(url, json={"provisional_value": 5})).status_code == 422
    assert (await seller.patch(url, json={"next_step": "Workshop"})).status_code == 200  # other fields still edit


async def test_inactive_account_blocks_progress_but_keeps_history(seller, head, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    await head.post(f"{API}/accounts/{seeded_db['account']}/status", json={"status": "Inactive"})
    resp = await move(seller, opp["id"], seeded_db, "Solution Development")
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_INACTIVE"
    assert (await seller.get(f"{URL}/{opp['id']}")).status_code == 200


async def test_list_filters_search_and_export(seller, seeded_db):
    await create_opportunity(seller, seeded_db, name="Alpha deal")
    opp = await create_opportunity(seller, seeded_db, name="Beta deal")
    assert (await seller.get(URL, params={"search": "beta"})).json()["total"] == 1
    assert (await seller.get(URL, params={"funnel_code": "L3"})).json()["total"] == 2
    cls = f"{seeded_db['cls:SBU']}:{seeded_db['val:INFRA']}"
    assert (await seller.get(URL, params={"cls": cls})).json()["total"] == 0
    # The legacy SI code from before the split is searchable.
    async with AsyncSessionLocal() as db:
        await db.execute(update(Opportunity).where(Opportunity.id == UUID(opp["id"])).values(legacy_code="SI-2024-0042"))
        await db.commit()
    assert [i["id"] for i in (await seller.get(URL, params={"search": "SI-2024-0042"})).json()["items"]] == [opp["id"]]
    # Follow-up sort: dated records first (soonest first), undated last, in either direction.
    soon = (date.today() + timedelta(days=2)).isoformat()
    await seller.patch(f"{URL}/{opp['id']}", json={"next_step": "Call", "next_follow_up_date": soon})
    for sort in ("follow_up", "-follow_up"):
        items = (await seller.get(URL, params={"sort": sort})).json()["items"]
        assert items[0]["id"] == opp["id"] and items[-1]["next_follow_up_date"] is None
    export = await seller.get(f"{URL}/export")
    assert export.status_code == 200 and export.headers["content-type"].startswith("application/vnd.openxmlformats")


async def test_admin_delete_refused_once_referenced(seller, admin, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    await seller.post(f"{API}/activities", json={"type_id": str(seeded_db["ACTIVITY_TYPE:Phone Call"]), "subject": "Call",
                                                 "context_type": "opportunity", "opportunity_id": opp["id"],
                                                 "activity_at": f"{date.today().isoformat()}T10:00:00Z"})
    assert (await seller.delete(f"{URL}/{opp['id']}")).status_code == 403
    assert (await admin.delete(f"{URL}/{opp['id']}")).status_code == 409
    spare = await create_opportunity(seller, seeded_db)
    assert (await admin.delete(f"{URL}/{spare['id']}")).status_code == 204


async def test_list_filters_my_team_and_older_close_dates(seller, seller2, manager, seeded_db):
    """'My team' (the caller and everyone reporting to them) and 'Older' (closing before a year)."""
    mine = await create_opportunity(seller, seeded_db, name="Team A deal")
    other = await create_opportunity(seller2, seeded_db, name="Team B deal")
    names = lambda r: sorted(i["name"] for i in r.json()["items"])  # noqa: E731
    # The manager sees their reportee's record; seller2 reports to someone else.
    assert names(await manager.get(URL, params={"team": "mine"})) == ["Team A deal"]
    assert names(await seller2.get(URL, params={"team": "mine"})) == ["Team B deal"]
    assert (await seller.get(URL, params={"team": "everyone"})).status_code == 422

    fy = seeded_db["fy"]
    async with AsyncSessionLocal() as db:
        await db.execute(update(Opportunity).where(Opportunity.id == UUID(mine["id"])).values(expected_close_date=date(2001, 5, 1)))
        await db.execute(update(Opportunity).where(Opportunity.id == UUID(other["id"])).values(expected_close_date=date.today()))
        await db.commit()
    older = await manager.get(URL, params={"expected_period": f"before:{fy}"})
    assert names(older) == ["Team A deal"]
    assert names(await seller2.get(URL, params={"expected_period": str(fy)})) == ["Team B deal"]
