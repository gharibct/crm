"""Leads (decision 2026-11-27): creation, stage moves, the indicative value (no line items), contacts, disqualify,
Convert to Opportunity (with its first line), list cards, access control and audit."""

from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import select, update

from app.core.db import AsyncSessionLocal
from app.models.audit import UserActivityLog
from app.models.lead import Lead
from tests.helpers import API, convert, create_lead, lead_payload, move_lead

URL = f"{API}/leads"


def _code(resp) -> str | None:
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


async def test_create_defaults(seller, seeded_db):
    lead = await create_lead(seller, seeded_db)
    assert lead["code"].startswith("LD-") and lead["status"] == "open" and lead["is_open"] is True
    assert lead["owner_id"] == str(seeded_db["seller"]) and lead["manager_name"] == "Manager"
    assert lead["indicative_value"] == 100_000 and lead["indicative_value_usd"] == 100_000
    assert lead["classifications"][str(seeded_db["cls:VERTICAL"])] == str(seeded_db["val:BANKING"])
    # No probability, forecast or pipeline fields on a lead.
    assert "probability" not in lead and "is_pipeline" not in lead


async def test_only_lead_substages_approved_accounts_and_sbu(seller, seeded_db):
    assert (await seller.post(URL, json=lead_payload(seeded_db, "Opportunity Identification"))).status_code == 422
    resp = await seller.post(URL, json=lead_payload(seeded_db, account_id=str(seeded_db["fresh_account"])))
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_NOT_APPROVED"
    assert (await seller.post(URL, json=lead_payload(seeded_db, classifications={}))).status_code == 422
    # Any Lead sub-stage, including the former Prospect ones, and no BANT needed.
    assert (await seller.post(URL, json=lead_payload(seeded_db, "Qualified", provisional_value=None))).status_code == 201


async def test_stage_moves_and_history(seller, seeded_db):
    lead = await create_lead(seller, seeded_db)
    assert (await move_lead(seller, lead["id"], seeded_db, "Opportunity Identification")).status_code == 422
    assert (await move_lead(seller, lead["id"], seeded_db, "Qualified")).status_code == 200
    back = await move_lead(seller, lead["id"], seeded_db, "Active Dialogue", remarks="Sponsor left")
    assert back.status_code == 200 and back.json()["sub_stage_name"] == "Active Dialogue"
    future = date.today() + timedelta(days=1)
    assert (await move_lead(seller, lead["id"], seeded_db, "Qualification", effective=future)).status_code == 422
    history = (await seller.get(f"{URL}/{lead['id']}/history")).json()
    assert [(h["to_sub_stage"], h["is_backward"]) for h in history] == [
        ("Identified", False), ("Qualified", False), ("Active Dialogue", True),
    ]
    assert history[-1]["is_current"] is True and history[-1]["remarks"] == "Sponsor left"


async def test_lead_value_is_the_provisional_value_never_pipeline(seller, head, seeded_db):
    lead = await create_lead(seller, seeded_db)
    # Leads have no line items (decision 2026-11-27).
    assert (await seller.get(f"{URL}/{lead['id']}/line-items")).status_code in (404, 405)
    resp = await seller.patch(f"{URL}/{lead['id']}", json={"provisional_value": 20_000})
    assert resp.status_code == 200 and resp.json()["indicative_value"] == 20_000
    pipeline = (await head.get(f"{API}/dashboards/pipeline", params={"close": "all"})).json()
    assert next(k for k in pipeline["kpis"] if k["key"] == "pipeline")["value"] == 0


async def test_contacts_of_same_account(seller, seeded_db):
    lead = await create_lead(seller, seeded_db)
    url = f"{URL}/{lead['id']}/contacts"
    role = str(seeded_db["CONTACT_ROLE:Decision Maker"])
    resp = await seller.put(url, json=[{"contact_id": str(seeded_db["contact"]), "role_ids": [role]}])
    assert resp.status_code == 200 and resp.json()[0]["roles"] == ["Decision Maker"]
    # Moving to another account needs the contacts removed first.
    assert (await seller.patch(f"{URL}/{lead['id']}", json={"account_id": str(seeded_db["fresh_account"])})).status_code == 422


async def test_disqualify_is_terminal_and_read_only(seller, seeded_db):
    lead = await create_lead(seller, seeded_db)
    url = f"{URL}/{lead['id']}"
    assert (await seller.post(f"{url}/disqualify", json={"disposition": "Not Interested"})).status_code == 422
    done = (await seller.post(f"{url}/disqualify", json={"disposition": "Not Interested", "remarks": "No appetite"})).json()
    assert done["status"] == "disqualified" and done["disposition"] == "Not Interested" and done["is_open"] is False
    assert _code(await move_lead(seller, lead["id"], seeded_db, "Qualified")) == "LEAD_DISQUALIFIED"
    assert _code(await seller.patch(url, json={"description": "x"})) == "LEAD_DISQUALIFIED"
    assert _code(await convert(seller, lead["id"], seeded_db)) == "LEAD_DISQUALIFIED"
    assert (await seller.get(URL, params={"status": "disqualified"})).json()["total"] == 1


async def test_convert_creates_a_linked_prefilled_opportunity(seller, seeded_db):
    lead = await create_lead(seller, seeded_db, bant_need=None, description="Chatbot for retail banking")
    await seller.put(f"{URL}/{lead['id']}/contacts", json=[{"contact_id": str(seeded_db["contact"]),
                                                             "role_ids": [str(seeded_db["CONTACT_ROLE:Decision Maker"])]}])
    # The opportunity qualification rule applies: a specific requirement (Need) is still missing.
    resp = await convert(seller, lead["id"], seeded_db)
    assert resp.status_code == 422 and _code(resp) == "QUALIFICATION_REQUIRED"
    assert resp.json()["detail"]["missing"] == ["bant_need"]
    # Only an open Opportunity sub-stage.
    assert (await convert(seller, lead["id"], seeded_db, "Qualified")).status_code == 422
    assert (await convert(seller, lead["id"], seeded_db, "Closed Won")).status_code == 422
    await seller.patch(f"{URL}/{lead['id']}", json={"bant_need": "Self-service for retail customers"})

    first_line = {"item_type": "Services", "offering_value_id": str(seeded_db["val:GENAI"]), "line_value": 60_000}
    resp = await convert(seller, lead["id"], seeded_db, "Client Meeting / Scope Discussion", name="GenAI chatbot",
                         first_line=first_line)
    assert resp.status_code == 200
    converted = resp.json()
    assert converted["status"] == "converted" and converted["is_open"] is False
    opp = (await seller.get(f"{API}/opportunities/{converted['converted_opportunity_id']}")).json()
    assert opp["code"].startswith("OP-") and converted["converted_opportunity_code"] == opp["code"]
    assert opp["lead_id"] == lead["id"] and opp["lead_code"] == lead["code"] and opp["name"] == "GenAI chatbot"
    assert opp["sub_stage_name"] == "Client Meeting / Scope Discussion" and opp["probability"] == 25
    # The first line: the lead's SBU, the offering and value given at Convert.
    assert opp["estimated_value"] == 60_000 and opp["line_item_count"] == 1
    assert opp["sbus"] == ["Digital"] and opp["sells"] == ["GenAI Assistant"]
    lines = (await seller.get(f"{API}/opportunities/{opp['id']}/line-items")).json()
    assert lines[0]["description"] == "GenAI chatbot" and lines[0]["item_type"] == "Services"
    assert opp["bant_need"] == "Self-service for retail customers" and opp["description"] == "Chatbot for retail banking"
    # Header classifications are copied; SBU went onto the line.
    header = {k: v for k, v in lead["classifications"].items() if k != str(seeded_db["cls:SBU"])}
    assert opp["classifications"] == header and opp["owner_id"] == lead["owner_id"]
    contacts = (await seller.get(f"{API}/opportunities/{opp['id']}/contacts")).json()
    assert [c["roles"] for c in contacts] == [["Decision Maker"]]
    history = (await seller.get(f"{API}/opportunities/{opp['id']}/history")).json()
    assert [h["remarks"] for h in history] == [f"Converted from lead {lead['code']}"]
    # The lead is read-only now; converting twice is refused.
    assert _code(await seller.patch(f"{URL}/{lead['id']}", json={"description": "x"})) == "LEAD_CONVERTED"
    assert _code(await convert(seller, lead["id"], seeded_db)) == "LEAD_CONVERTED"
    assert (await seller.get(f"{API}/opportunities", params={"lead_id": lead["id"]})).json()["total"] == 1
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["lifecycle_status"] == "Opportunity"
    async with AsyncSessionLocal() as db:
        actions = {r.action for r in (await db.execute(select(UserActivityLog))).scalars()}
    assert {"lead.convert", "opportunity.create"} <= actions


async def test_convert_first_line_value_defaults_to_the_lead_value(seller, seeded_db):
    lead = await create_lead(seller, seeded_db, bant_need="Fraud analytics", provisional_value=None)
    resp = await convert(seller, lead["id"], seeded_db)
    assert resp.status_code == 422 and resp.json()["detail"]["missing"] == ["estimated_value"]
    # A Product line needs a Product.
    resp = await convert(seller, lead["id"], seeded_db, first_line={"item_type": "Product", "line_value": 1})
    assert resp.status_code == 422
    first_line = {"item_type": "Product", "product_value_id": str(seeded_db["val:MAXIMO"]), "line_value": 75_000,
                  "sbu_value_id": str(seeded_db["val:INFRA"])}
    resp = await convert(seller, lead["id"], seeded_db, first_line=first_line)
    opp = (await seller.get(f"{API}/opportunities/{resp.json()['converted_opportunity_id']}")).json()
    assert opp["estimated_value"] == 75_000 and opp["provisional_value"] is None
    assert opp["sbus"] == ["Infrastructure"] and opp["sells"] == ["IBM Maximo"]
    # Without a value at Convert, the line takes the lead's provisional value.
    other = await create_lead(seller, seeded_db, bant_need="Chatbot", provisional_value=40_000)
    resp = await convert(seller, other["id"], seeded_db)
    assert (await seller.get(f"{API}/opportunities/{resp.json()['converted_opportunity_id']}")).json()["estimated_value"] == 40_000


async def test_list_cards_search_and_attention(seller, seller2, seeded_db):
    a = await create_lead(seller, seeded_db, name="Alpha lead")
    b = await create_lead(seller, seeded_db, name="Beta lead", next_step=None, bant_need="Need")
    c = await create_lead(seller, seeded_db, name="Gamma lead")
    await convert(seller, b["id"], seeded_db)
    await seller.post(f"{URL}/{c['id']}/disqualify", json={"disposition": "Unqualified", "remarks": "Spam"})
    stale = await create_lead(seller, seeded_db, name="Stale lead")
    async with AsyncSessionLocal() as db:
        await db.execute(update(Lead).where(Lead.id == UUID(stale["id"])).values(
            stage_effective_date=date.today() - timedelta(days=31), legacy_code="SI-2023-0001"))
        await db.commit()
    summary = (await seller.get(f"{URL}/summary")).json()
    assert {k: v["count"] for k, v in summary["cards"].items()} == {"open": 2, "converted": 1, "disqualified": 1, "all": 4}
    assert summary["attention_count"] == 1  # only open leads; the stale one
    assert [i["id"] for i in (await seller.get(URL, params={"attention": "true"})).json()["items"]] == [stale["id"]]
    assert [i["id"] for i in (await seller.get(URL, params={"search": "alpha"})).json()["items"]] == [a["id"]]
    assert [i["id"] for i in (await seller.get(URL, params={"search": "SI-2023"})).json()["items"]] == [stale["id"]]
    assert (await seller2.get(f"{URL}/summary")).json()["cards"]["all"]["count"] == 0
    export = await seller.get(f"{URL}/export")
    assert export.status_code == 200 and export.headers["content-type"].startswith("application/vnd.openxmlformats")


async def test_scope_reassignment_and_notifications(seller, seller2, manager, manager2, geohead, presales, seeded_db, as_user):
    lead = await create_lead(seller, seeded_db)
    url = f"{URL}/{lead['id']}"
    assert (await seller2.get(url)).status_code == 404 and (await manager2.get(url)).status_code == 404
    assert (await presales.get(url)).status_code == 404  # no contributors on leads
    assert (await manager.get(url)).status_code == 200
    assert (await geohead.get(url)).status_code == 404  # a peer branch (geography Heads were retired)
    assert (await presales.post(URL, json=lead_payload(seeded_db))).status_code == 403
    assert (await seller.patch(url, json={"owner_id": str(seeded_db["seller2"])})).status_code == 403
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"])})
    assert resp.status_code == 422 and _code(resp) == "REASON_REQUIRED"
    resp = await manager.patch(url, json={"owner_id": str(seeded_db["seller2"]), "owner_change_reason": "Territory moved"})
    assert resp.status_code == 200 and resp.json()["manager_name"] == "Manager2"
    async with as_user("seller2") as c:
        assert (await c.get("/api/v1/notifications")).json()["items"][0]["type"] == "lead_assigned"


async def test_activities_and_tasks_on_a_lead(seller, seller2, seeded_db):
    lead = await create_lead(seller, seeded_db)
    body = {"type_id": str(seeded_db["ACTIVITY_TYPE:Phone Call"]), "subject": "Discovery call", "context_type": "lead",
            "lead_id": lead["id"], "activity_at": f"{date.today().isoformat()}T10:00:00Z",
            "next_step_update": {"next_step": "Send case study", "next_follow_up_date": date.today().isoformat()},
            "follow_up_task": {"title": "Share deck", "assignee_id": str(seeded_db["seller"]), "due_date": date.today().isoformat()}}
    resp = await seller.post(f"{API}/activities", json=body)
    assert resp.status_code == 201
    activity = resp.json()
    assert activity["lead_id"] == lead["id"] and activity["record_label"].startswith(lead["code"])
    assert activity["account_id"] == str(seeded_db["account"])
    assert (await seller.get(f"{URL}/{lead['id']}")).json()["next_step"] == "Send case study"
    tasks = (await seller.get(f"{API}/tasks", params={"lead_id": lead["id"]})).json()["items"]
    assert [t["title"] for t in tasks] == ["Share deck"]
    # Out of scope: seller2 can't log on the lead.
    resp = await seller2.post(f"{API}/activities", json={**body, "next_step_update": None, "follow_up_task": None})
    assert resp.status_code == 404
    # Both a lead and an opportunity: refused.
    assert (await seller.post(f"{API}/activities", json={**body, "opportunity_id": lead["id"]})).status_code == 422


async def test_admin_delete_only_open_and_unreferenced(seller, admin, seeded_db):
    lead = await create_lead(seller, seeded_db)
    assert (await seller.delete(f"{URL}/{lead['id']}")).status_code == 403
    await seller.post(f"{API}/activities", json={"type_id": str(seeded_db["ACTIVITY_TYPE:Phone Call"]), "subject": "Call",
                                                 "context_type": "lead", "lead_id": lead["id"],
                                                 "activity_at": f"{date.today().isoformat()}T10:00:00Z"})
    assert (await admin.delete(f"{URL}/{lead['id']}")).status_code == 409
    spare = await create_lead(seller, seeded_db)
    assert (await admin.delete(f"{URL}/{spare['id']}")).status_code == 204
