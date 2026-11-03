from tests.helpers import create_opp

CFG = "/api/v1/config"


async def test_everyone_reads_config_bundle(seller):
    body = (await seller.get(CFG)).json()
    assert [s["name"] for s in body["stages"]][:2] == ["Prospecting", "Qualification"]
    assert {d["name"] for d in body["dimensions"]} == {"Geography", "Vertical"}
    assert body["settings"]["base_currency"] == "INR" and "ADMIN" in body["settings"]["planning_roles"]
    assert any(lv["category"] == "LOSS_REASON" for lv in body["lookups"])


async def test_config_writes_are_admin_only(head, seller):
    for c in (head, seller):
        assert (await c.post(f"{CFG}/dimensions", json={"name": "X"})).status_code == 403
        assert (await c.put(f"{CFG}/settings", json={"company_name": "X"})).status_code == 403
        assert (await c.post(f"{CFG}/lookups", json={"category": "LOSS_REASON", "label": "X"})).status_code == 403


async def test_new_dimension_is_available_to_opportunities_and_filters(admin, seller, seeded_db):
    """Scenario 3: Strategic Initiative appears in forms, filters and planning."""
    resp = await admin.post(
        f"{CFG}/dimensions",
        json={"name": "Strategic Initiative", "is_mandatory": False, "values": ["Growth", "Transformation", "Retention"]},
    )
    assert resp.status_code == 201
    dim = resp.json()
    assert [v["label"] for v in dim["values"]] == ["Growth", "Transformation", "Retention"]
    assert (await admin.post(f"{CFG}/dimensions", json={"name": "strategic initiative"})).status_code == 409

    growth = dim["values"][0]["id"]
    dims = {str(seeded_db["dim:Geography"]): str(seeded_db["val:India"]), dim["id"]: growth}
    await create_opp(seller, seeded_db, dimensions=dims)
    filtered = (await seller.get("/api/v1/opportunities", params={"dim": f"{dim['id']}:{growth}"})).json()
    assert filtered["total"] == 1

    target = await admin.post(
        "/api/v1/targets",
        json={"name": "Growth", "fy_id": str(seeded_db["fy"]), "annual": 4, "quarters": [1, 1, 1, 1], "dimensions": {dim["id"]: growth}},
    )
    assert target.status_code == 201 and target.json()["scope_label"] == "Growth"


async def test_values_rename_reorder_deactivate(admin, seeded_db):
    dim_id = seeded_db["dim:Vertical"]
    banking, energy = str(seeded_db["val:Banking"]), str(seeded_db["val:Energy"])
    assert (await admin.post(f"{CFG}/dimensions/{dim_id}/values", json={"label": "banking"})).status_code == 409
    renamed = await admin.patch(f"{CFG}/dimensions/{dim_id}/values/{banking}", json={"label": "BFSI"})
    assert renamed.json()["label"] == "BFSI"
    order = (await admin.put(f"{CFG}/dimensions/{dim_id}/values/order", json={"ids": [energy, banking]})).json()
    assert [v["label"] for v in order] == ["Energy", "BFSI"]
    assert (await admin.put(f"{CFG}/dimensions/{dim_id}/values/order", json={"ids": [energy]})).status_code == 422


async def test_stages(admin, seeded_db):
    created = (await admin.post(f"{CFG}/stages", json={"name": "Shortlisted", "probability": 70})).json()
    stages = (await admin.get(CFG)).json()["stages"]
    names = [s["name"] for s in stages]
    assert names.index("Shortlisted") == names.index("Negotiation") + 1 and names[-2:] == ["Closed Won", "Closed Lost"]
    won = str(seeded_db["stage:Closed Won"])
    assert (await admin.patch(f"{CFG}/stages/{won}", json={"is_active": False})).status_code == 422
    open_ids = [s["id"] for s in stages if s["stage_type"] == "open"]
    reordered = (await admin.put(f"{CFG}/stages/order", json={"ids": list(reversed(open_ids))})).json()
    assert reordered[0]["id"] == created["id"] and reordered[-1]["name"] == "Closed Lost"


async def test_settings_currency_and_fy(admin, seeded_db):
    assert (await admin.put(f"{CFG}/settings", json={"base_currency": "XYZ"})).status_code == 422
    usd = await admin.post(f"{CFG}/currencies", json={"code": "usd", "symbol": "$", "rate_to_base": 83.5})
    assert usd.status_code == 201 and usd.json()["code"] == "USD"
    inr = next(c for c in (await admin.get(CFG)).json()["currencies"] if c["code"] == "INR")
    assert (await admin.patch(f"{CFG}/currencies/{inr['id']}", json={"is_active": False})).status_code == 422
    bad_fy = {"label": "FY99", "start_date": "2030-04-01", "end_date": "2030-03-31"}
    assert (await admin.post(f"{CFG}/financial-years", json=bad_fy)).status_code == 422
    settings = await admin.put(f"{CFG}/settings", json={"company_name": "Nexus", "planning_roles": ["ADMIN"]})
    assert settings.json()["company_name"] == "Nexus" and settings.json()["planning_roles"] == ["ADMIN"]


async def test_org_tree_rules(admin, seller, seeded_db):
    units = (await seller.get("/api/v1/org-units")).json()
    unit_a = next(u for u in units if u["code"] == "UNIT_A")
    assert unit_a["manager_ids"] == [str(seeded_db["manager"])] and unit_a["member_ids"] == [str(seeded_db["seller"])]

    assert (await seller.post("/api/v1/org-units", json={"name": "X", "code": "X"})).status_code == 403
    child = (
        await admin.post(
            "/api/v1/org-units",
            json={"name": "Team A1", "code": "A1", "parent_id": str(seeded_db["unit_a"]), "member_ids": [str(seeded_db["seller2"])]},
        )
    ).json()
    assert (await admin.post("/api/v1/org-units", json={"name": "dup", "code": "a1"})).status_code == 409
    # No cycles; deactivate bottom-up.
    cycle = await admin.patch(f"/api/v1/org-units/{seeded_db['unit_a']}", json={"parent_id": child["id"]})
    assert cycle.status_code == 422
    blocked = await admin.patch(f"/api/v1/org-units/{seeded_db['unit_a']}", json={"is_active": False})
    assert blocked.status_code == 422 and blocked.json()["detail"]["code"] == "ORG_UNIT_HAS_ACTIVE_CHILDREN"
    assert (await admin.patch(f"/api/v1/org-units/{child['id']}", json={"is_active": False})).status_code == 200
    assert (await admin.patch(f"/api/v1/org-units/{seeded_db['unit_a']}", json={"is_active": False})).status_code == 200


async def test_user_assignments_drive_manager_scope(admin, manager, seller2, seeded_db):
    opp = await create_opp(seller2, seeded_db, org_unit_id=str(seeded_db["unit_b"]))
    assert (await manager.get(f"/api/v1/opportunities/{opp['id']}")).status_code == 404
    # Make manager also manage unit_b: seller2's deals come into view.
    resp = await admin.put(
        f"/api/v1/org-units/assignments/{seeded_db['manager']}",
        json={"member_unit_ids": [], "managed_unit_ids": [str(seeded_db["unit_a"]), str(seeded_db["unit_b"])]},
    )
    assert resp.status_code == 200
    assert (await manager.get(f"/api/v1/opportunities/{opp['id']}")).status_code == 200
