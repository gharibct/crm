"""Multiple stage flows (decision 2026-12-11): flows per Main Status with one default, closing stages shared,
default flow on create, flow change while open (recorded in stage history, never backward), STAGE_NOT_IN_FLOW,
lead Convert picks the default opportunity flow, Administration rules."""

from datetime import date

from tests.helpers import API, convert, create_lead, create_opportunity, lose, opportunity_payload, win

CFG = f"{API}/config"
OPPS = f"{API}/opportunities"


async def _fast_track(admin) -> tuple[str, str, str]:
    """An opportunity flow "Fast track" with two open stages: (flow id, Qualify id, Close Deal id)."""
    resp = await admin.post(f"{CFG}/stage-flows", json={"main_status": "Opportunity", "name": "Fast track"})
    assert resp.status_code == 201, resp.text
    flow = resp.json()
    assert flow["is_default"] is False and flow["code"] == "OPP-FAST-TRACK"
    ids = []
    for name, probability, code in (("Qualify", 30, "L3"), ("Close Deal", 80, "L1")):
        resp = await admin.post(f"{CFG}/sub-stages", json={
            "main_status": "Opportunity", "flow_id": flow["id"], "name": name, "probability": probability, "funnel_code": code})
        assert resp.status_code == 201, resp.text
        assert resp.json()["flow_id"] == flow["id"]
        ids.append(resp.json()["id"])
    return flow["id"], ids[0], ids[1]


async def test_config_lists_flows_and_shared_closing_stages(admin, seller, seeded_db):
    body = (await seller.get(CFG)).json()
    flows = {f["main_status"]: f for f in body["stage_flows"]}
    assert flows["Lead"]["is_default"] and flows["Opportunity"]["is_default"]
    stages = {s["name"]: s for s in body["sub_stages"]}
    assert stages["Identified"]["flow_id"] == flows["Lead"]["id"]
    assert stages["Proposal Submission"]["flow_id"] == flows["Opportunity"]["id"]
    assert stages["Closed Won"]["flow_id"] is None and stages["Closed Lost"]["flow_id"] is None


async def test_default_flow_on_create_and_stage_must_be_in_flow(admin, seller, seeded_db):
    ids = seeded_db
    flow, qualify, _ = await _fast_track(admin)
    default = (await create_opportunity(seller, ids))["flow_id"]
    assert default and default != flow

    resp = await seller.post(OPPS, json={**opportunity_payload(ids), "flow_id": flow, "sub_stage_id": str(ids["stage:Proposal Submission"])})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "STAGE_NOT_IN_FLOW"
    resp = await seller.post(OPPS, json={**opportunity_payload(ids), "flow_id": flow, "sub_stage_id": qualify})
    assert resp.status_code == 201, resp.text
    fast = resp.json()
    assert fast["flow_id"] == flow and fast["probability"] == 30

    # Within its flow: a Standard stage is refused, the shared closing stages are fine.
    resp = await seller.post(f"{OPPS}/{fast['id']}/transition", json={
        "sub_stage_id": str(ids["stage:Proposal Submission"]), "effective_date": date.today().isoformat()})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "STAGE_NOT_IN_FLOW"
    lost = await lose(seller, fast["id"], ids)
    assert lost["flow_id"] == flow


async def test_change_flow_while_open(admin, seller, seeded_db):
    ids = seeded_db
    flow, qualify, close_deal = await _fast_track(admin)
    opp = await create_opportunity(seller, ids, stage="Proposal Submission")
    url = f"{OPPS}/{opp['id']}/transition"
    today = date.today().isoformat()
    # Moving to the new flow needs one of its stages.
    resp = await seller.post(url, json={"sub_stage_id": str(ids["stage:Proposal Submission"]), "flow_id": flow, "effective_date": today})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "STAGE_NOT_IN_FLOW"
    # Qualify (sort order after Proposal Submission's flow) is a flow change, never "backward".
    resp = await seller.post(url, json={"sub_stage_id": qualify, "flow_id": flow, "effective_date": today, "remarks": "Small deal"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["flow_id"] == flow and resp.json()["sub_stage_id"] == qualify
    history = (await seller.get(f"{OPPS}/{opp['id']}/history")).json()
    last = history[-1]
    assert last["remarks"] == "Flow changed: Standard → Fast track. Small deal" and last["is_backward"] is False
    # Inside the new flow, then won (closing stages are shared).
    assert (await seller.post(url, json={"sub_stage_id": close_deal, "effective_date": today})).status_code == 200
    won = await win(seller, opp["id"], ids)
    assert won["flow_id"] == flow
    # Closed: no more changes, flow or stage.
    resp = await seller.post(url, json={"sub_stage_id": str(ids["stage:Proposal Submission"]), "flow_id": won["flow_id"], "effective_date": today})
    assert resp.status_code == 422


async def test_lead_convert_uses_the_default_opportunity_flow_or_the_chosen_one(admin, seller, seeded_db):
    ids = seeded_db
    flow, qualify, _ = await _fast_track(admin)
    defaults = {f["main_status"]: f["id"] for f in (await seller.get(CFG)).json()["stage_flows"] if f["is_default"]}
    lead = await create_lead(seller, ids, bant_need="Automate customer service")
    assert lead["flow_id"] == defaults["Lead"]
    resp = await convert(seller, lead["id"], ids)
    assert resp.status_code == 200, resp.text
    opp = (await seller.get(f"{OPPS}/{resp.json()['converted_opportunity_id']}")).json()
    assert opp["flow_id"] == defaults["Opportunity"]

    other = await create_lead(seller, ids, name="Second", bant_need="Automate customer service")
    bad = await convert(seller, other["id"], ids, flow_id=flow)  # Opportunity Identification is not in Fast track
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "STAGE_NOT_IN_FLOW"
    resp = await convert(seller, other["id"], ids, stage="Opportunity Identification", sub_stage_id=qualify, flow_id=flow)
    assert resp.status_code == 200, resp.text
    assert (await seller.get(f"{OPPS}/{resp.json()['converted_opportunity_id']}")).json()["flow_id"] == flow


async def test_flow_administration_rules(admin, seller, seeded_db):
    ids = seeded_db
    flow, qualify, close_deal = await _fast_track(admin)
    url = f"{CFG}/stage-flows/{flow}"
    assert (await seller.post(f"{CFG}/stage-flows", json={"main_status": "Lead", "name": "X"})).status_code == 403
    assert (await admin.post(f"{CFG}/stage-flows", json={"main_status": "Opportunity", "name": "fast TRACK"})).status_code == 409
    # Reorder within the flow only.
    assert (await admin.put(f"{CFG}/sub-stages/order", json={"ids": [close_deal, qualify]})).status_code == 200
    mixed = await admin.put(f"{CFG}/sub-stages/order", json={"ids": [close_deal, str(ids["stage:Proposal Submission"])]})
    assert mixed.status_code == 422
    # Make it the default: the old default stops being one and can then be deactivated; this one can't.
    resp = await admin.patch(url, json={"is_default": True})
    assert resp.status_code == 200 and resp.json()["is_default"]
    flows = {f["name"]: f for f in (await admin.get(CFG)).json()["stage_flows"] if f["main_status"] == "Opportunity"}
    assert flows["Standard"]["is_default"] is False
    assert (await admin.patch(url, json={"is_active": False})).status_code == 422
    assert (await admin.patch(f"{CFG}/stage-flows/{flows['Standard']['id']}", json={"is_active": False})).status_code == 200
    # New opportunities now start on Fast track; the inactive Standard flow can't be chosen.
    assert (await create_opportunity(seller, ids, sub_stage_id=qualify))["flow_id"] == flow
    resp = await seller.post(OPPS, json={**opportunity_payload(ids), "flow_id": flows["Standard"]["id"]})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "FLOW_INVALID"


async def test_new_flow_can_copy_the_stages_of_another(admin, seller, seeded_db):
    source, _, _ = await _fast_track(admin)
    resp = await admin.post(f"{CFG}/stage-flows", json={"main_status": "Opportunity", "name": "Copy", "copy_from_flow_id": source})
    assert resp.status_code == 201, resp.text
    copy = resp.json()["id"]
    stages = (await admin.get(CFG)).json()["sub_stages"]
    copied = [(s["name"], s["probability"], s["funnel_code"]) for s in stages if s["flow_id"] == copy]
    assert copied == [("Qualify", 30, "L3"), ("Close Deal", 80, "L1")]
    assert len([s for s in stages if s["flow_id"] == source]) == 2
    opp = [s for s in stages if s["main_status"] == "Opportunity"]
    assert max(s["sort_order"] for s in opp if s["stage_type"] == "open") < min(
        s["sort_order"] for s in opp if s["stage_type"] != "open")

    lead_flow = next(f["id"] for f in (await admin.get(CFG)).json()["stage_flows"] if f["main_status"] == "Lead")
    resp = await admin.post(f"{CFG}/stage-flows", json={"main_status": "Opportunity", "name": "Bad", "copy_from_flow_id": lead_flow})
    assert resp.status_code == 422


async def test_delete_sub_stage_only_when_unused(admin, seller, seeded_db):
    ids = seeded_db
    flow, qualify, close_deal = await _fast_track(admin)
    resp = await seller.post(OPPS, json={**opportunity_payload(ids), "flow_id": flow, "sub_stage_id": qualify})
    assert resp.status_code == 201, resp.text

    assert (await seller.delete(f"{CFG}/sub-stages/{close_deal}")).status_code == 403
    assert (await admin.delete(f"{CFG}/sub-stages/{qualify}")).status_code == 409
    assert (await admin.delete(f"{CFG}/sub-stages/{ids['stage:Closed Lost']}")).status_code == 422
    assert (await admin.delete(f"{CFG}/sub-stages/{close_deal}")).status_code == 204
    assert close_deal not in [s["id"] for s in (await admin.get(CFG)).json()["sub_stages"]]
    assert (await admin.delete(f"{CFG}/sub-stages/{close_deal}")).status_code == 404
