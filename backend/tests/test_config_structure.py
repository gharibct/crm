"""Administration & Configuration and Sales Structure Management."""

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.models.audit import UserActivityLog
from tests.helpers import API, create_si


async def test_config_bundle_is_readable_by_everyone(presales):
    body = (await presales.get(f"{API}/config")).json()
    assert body["settings"]["reporting_currency"] == "USD"
    statuses = [s["main_status"] for s in body["sub_stages"]]
    assert statuses == sorted(statuses, key=["Prospect", "Lead", "Opportunity"].index)
    funnel = {s["name"]: s["funnel_code"] for s in body["sub_stages"]}
    assert funnel["Proposal Preparation"] == "L2" and funnel["Closed Won – Extension"] == "L0-X" and funnel["Identified"] is None
    categories = {lv["category"] for lv in body["lookups"]}
    assert {"CONTACT_ROLE", "ACCOUNT_TYPE", "LEAD_TYPE", "BUSINESS_CATEGORY", "HOLD_REASON", "SALES_ITEM_CATEGORY",
            "REVENUE_STREAM"} <= categories


async def test_configuration_writes_are_admin_only(seller, manager, admin):
    for c in (seller, manager):
        assert (await c.post(f"{API}/config/lookups", json={"category": "LOSS_REASON", "label": "x"})).status_code == 403
        assert (await c.put(f"{API}/config/settings", json={"engagement_inactivity_months": 3})).status_code == 403
        assert (await c.post(f"{API}/sales-structure/teams", json={"code": "X", "name": "X", "manager_id": "00000000-0000-0000-0000-000000000000"})).status_code == 403
    assert (await admin.put(f"{API}/config/settings", json={"engagement_inactivity_months": 3})).json()["engagement_inactivity_months"] == 3


async def test_sub_stage_rules(admin, seeded_db):
    resp = await admin.post(f"{API}/config/sub-stages", json={"main_status": "Lead", "name": "Workshop", "probability": 12, "funnel_code": "L3"})
    assert resp.status_code == 422  # only Opportunity sub-stages carry a funnel code
    assert (await admin.post(f"{API}/config/sub-stages", json={"main_status": "Opportunity", "name": "Demo", "probability": 30})).status_code == 422
    created = (await admin.post(f"{API}/config/sub-stages", json={"main_status": "Opportunity", "name": "Demo", "probability": 30,
                                                                  "funnel_code": "L3"})).json()
    stages = (await admin.get(f"{API}/config")).json()["sub_stages"]
    names = [s["name"] for s in stages if s["main_status"] == "Opportunity"]
    assert names.index("Demo") == names.index("Contract Finalization") + 1 and names[-3:][0] == "Closed Won"
    assert created["stage_type"] == "open"
    resp = await admin.patch(f"{API}/config/sub-stages/{seeded_db['stage:Closed Won']}", json={"is_active": False})
    assert resp.status_code == 422
    # Changing a default probability is audited.
    await admin.patch(f"{API}/config/sub-stages/{seeded_db['stage:Engaged']}", json={"probability": 12})
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(UserActivityLog).where(UserActivityLog.action == "sub_stage.update"))).scalar_one()
    assert row.details["changes"]["probability"] == [10, 12]


async def test_new_lookup_and_classification_values_appear_without_code_changes(admin, seller, seeded_db):
    created = (await admin.post(f"{API}/config/lookups", json={"category": "CONTACT_ROLE", "label": "Sponsor"})).json()
    assert created["is_active"]
    cls = (await admin.post(f"{API}/sales-structure/classifications", json={"code": "channel", "name": "Channel"})).json()
    assert cls["code"] == "CHANNEL"
    value = (await admin.post(f"{API}/sales-structure/classifications/{cls['id']}/values", json={"code": "dir", "name": "Direct"})).json()
    si = await create_si(seller, seeded_db, classifications={str(seeded_db["cls:SBU"]): str(seeded_db["val:DIGITAL"]), cls["id"]: value["id"]})
    assert si["classifications"][cls["id"]] == value["id"]


async def test_inactive_classification_value_kept_on_history(admin, seller, seeded_db):
    si = await create_si(seller, seeded_db)
    await admin.patch(f"{API}/sales-structure/values/{seeded_db['val:DIGITAL']}", json={"is_active": False})
    resp = await seller.post(f"{API}/initiatives", json={"name": "x", "account_id": str(seeded_db["account"]), "main_status": "Prospect",
                                                         "sub_stage_id": str(seeded_db["stage:Identified"]),
                                                         "classifications": {str(seeded_db["cls:SBU"]): str(seeded_db["val:DIGITAL"])}})
    assert resp.status_code == 422
    assert (await seller.patch(f"{API}/initiatives/{si['id']}", json={"description": "still editable"})).status_code == 200
    # Referenced values cannot be deleted.
    assert (await admin.delete(f"{API}/sales-structure/values/{seeded_db['val:DIGITAL']}")).status_code == 409
    assert (await admin.delete(f"{API}/sales-structure/values/{seeded_db['val:ENERGY']}")).status_code == 204


async def test_value_links_must_target_parent_classification(admin, seeded_db):
    url = f"{API}/sales-structure/classifications/{seeded_db['cls:OFFERING']}/values"
    bad = await admin.post(url, json={"code": "X", "name": "X", "parent_value_ids": [str(seeded_db["val:DIGITAL"])]})
    assert bad.status_code == 422
    ok = await admin.post(url, json={"code": "Y", "name": "Y", "parent_value_ids": [str(seeded_db["val:AI"])]})
    assert ok.status_code == 201 and ok.json()["parent_value_ids"] == [str(seeded_db["val:AI"])]
    cycle = await admin.patch(f"{API}/sales-structure/classifications/{seeded_db['cls:PRACTICE']}",
                              json={"depends_on_id": str(seeded_db["cls:OFFERING"])})
    assert cycle.status_code == 422


async def test_geography_region_team_management(admin, seeded_db, presales):
    geo = (await admin.post(f"{API}/sales-structure/geographies", json={"code": "apac", "name": "APAC",
                                                                         "head_id": str(seeded_db["head"])})).json()
    assert geo["code"] == "APAC" and geo["head_name"] == "Head"
    assert (await admin.post(f"{API}/sales-structure/geographies", json={"code": "APAC", "name": "x",
                                                                         "head_id": str(seeded_db["head"])})).status_code == 409
    region = (await admin.post(f"{API}/sales-structure/regions", json={"code": "SG", "name": "Singapore", "geography_id": geo["id"],
                                                                        "head_id": str(seeded_db["seller"])})).json()
    assert region["geography_id"] == geo["id"]
    await admin.patch(f"{API}/sales-structure/geographies/{geo['id']}", json={"head_id": str(seeded_db["manager"])})
    history = (await admin.get(f"{API}/history/admin/geography/{geo['id']}")).json()
    assert history[0]["changes"]["head_id"] == [str(seeded_db["head"]), str(seeded_db["manager"])]
    team = (await admin.post(f"{API}/sales-structure/teams", json={
        "code": "c", "name": "Team C", "manager_id": str(seeded_db["manager"]),
        "member_ids": [str(seeded_db["seller"]), str(seeded_db["manager"])]})).json()
    assert team["member_names"] == ["Manager", "Seller"]  # a manager may be a member too
    bundle = (await presales.get(f"{API}/sales-structure")).json()
    assert {t["code"] for t in bundle["teams"]} == {"TEAM_A", "TEAM_B", "C"}


async def test_sub_stage_suggested_activity_purpose(admin, manager, seeded_db):
    stages = {s["name"]: s for s in (await manager.get(f"{API}/config")).json()["sub_stages"]}
    assert stages["Proposal Submission"]["activity_purpose_id"] == str(seeded_db["ACTIVITY_PURPOSE:Proposal Discussion"])
    assert stages["Closed Lost"]["activity_purpose_id"] is None
    url = f"{API}/config/sub-stages/{seeded_db['stage:Proposal Submission']}"
    negotiation = str(seeded_db["ACTIVITY_PURPOSE:Negotiation"])
    assert (await manager.patch(url, json={"activity_purpose_id": negotiation})).status_code == 403
    # Only an activity purpose may be suggested.
    assert (await admin.patch(url, json={"activity_purpose_id": str(seeded_db["LOSS_REASON:No budget"])})).status_code == 422
    assert (await admin.patch(url, json={"activity_purpose_id": negotiation})).json()["activity_purpose_id"] == negotiation
    assert (await admin.patch(url, json={"activity_purpose_id": None})).json()["activity_purpose_id"] is None
    lookups = {(lv["category"], lv["label"]) for lv in (await manager.get(f"{API}/config")).json()["lookups"]}
    assert ("TASK_TEMPLATE", "Credit check") in lookups
