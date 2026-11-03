from tests.helpers import create_opp, win


async def _lead(c, **body):
    resp = await c.post("/api/v1/leads", json={"name": "Nikhil Joshi", "company": "Zenith Logistics", **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_accounts_are_shared_but_owner_edits(seller, seller2, manager, presales, admin, seeded_db):
    acc_id = seeded_db["account"]
    assert (await seller2.get(f"/api/v1/accounts/{acc_id}")).status_code == 200
    assert (await seller2.get("/api/v1/accounts", params={"search": "dubai"})).json()["total"] == 1
    assert (await seller2.patch(f"/api/v1/accounts/{acc_id}", json={"city": "x"})).status_code == 403
    assert (await seller.patch(f"/api/v1/accounts/{acc_id}", json={"city": "Abu Dhabi"})).json()["city"] == "Abu Dhabi"
    assert (await manager.patch(f"/api/v1/accounts/{acc_id}", json={"remarks": "key"})).status_code == 200
    assert (await presales.post("/api/v1/accounts", json={"name": "New Co"})).status_code == 403
    created = (await seller2.post("/api/v1/accounts", json={"name": "New Co"})).json()
    assert created["owner_id"] == str(seeded_db["seller2"])
    assert (await seller2.delete(f"/api/v1/accounts/{created['id']}")).status_code == 403
    assert (await admin.delete(f"/api/v1/accounts/{created['id']}")).status_code == 204


async def test_account_with_records_cannot_be_deleted(admin, seller, seeded_db):
    await create_opp(seller, seeded_db)
    assert (await admin.delete(f"/api/v1/accounts/{seeded_db['account']}")).status_code == 409


async def test_account_counts_respect_scope(seller, seller2, seeded_db):
    await create_opp(seller, seeded_db, value=1_000_000)
    assert (await seller.get(f"/api/v1/accounts/{seeded_db['account']}")).json()["open_opportunity_count"] == 1
    assert (await seller2.get(f"/api/v1/accounts/{seeded_db['account']}")).json()["open_opportunity_count"] == 0


async def test_contacts(seller, seeded_db):
    resp = await seller.post("/api/v1/contacts", json={"account_id": str(seeded_db["account"]), "name": "Sameer", "designation": "CIO"})
    assert resp.status_code == 201 and resp.json()["account_name"] == "ABC Bank"
    assert (await seller.get("/api/v1/contacts", params={"search": "abc bank"})).json()["total"] == 1
    assert (await seller.post("/api/v1/contacts", json={"account_id": str(seeded_db["fy"]), "name": "x"})).status_code == 422


async def test_lead_scope_and_status_rules(seller, seller2, manager, seeded_db):
    lead = await _lead(seller)
    assert lead["status"] == "New" and lead["owner_id"] == str(seeded_db["seller"])
    assert (await seller2.get(f"/api/v1/leads/{lead['id']}")).status_code == 404
    assert (await manager.get("/api/v1/leads")).json()["total"] == 1
    assert (await seller.post("/api/v1/leads", json={"name": "x", "company": "y", "status": "Converted"})).status_code == 422
    blocked = await seller.patch(f"/api/v1/leads/{lead['id']}", json={"status": "Converted"})
    assert blocked.status_code == 422 and blocked.json()["detail"]["code"] == "LEAD_CONVERTED"
    assert (await seller.get("/api/v1/leads/summary")).json() == {"New": 1}


async def test_convert_lead_to_new_account_contact_and_opportunity(seller, seeded_db):
    lead = await _lead(seller)
    early = await seller.post(f"/api/v1/leads/{lead['id']}/convert", json={"industry": "Logistics", "geography": "India"})
    assert early.status_code == 422 and early.json()["detail"]["code"] == "LEAD_NOT_QUALIFIED"
    await seller.patch(f"/api/v1/leads/{lead['id']}", json={"status": "Qualified"})
    assert (await seller.post(f"/api/v1/leads/{lead['id']}/convert", json={})).status_code == 422  # new account needs details

    result = (await seller.post(f"/api/v1/leads/{lead['id']}/convert", json={"industry": "Logistics", "geography": "India"})).json()
    assert result["lead"]["status"] == "Converted" and result["contact_id"]
    account = (await seller.get(f"/api/v1/accounts/{result['account_id']}")).json()
    assert account["name"] == "Zenith Logistics" and account["contact_count"] == 1

    opp = await create_opp(seller, seeded_db, account_id=result["account_id"], lead_id=lead["id"])
    assert (await seller.get(f"/api/v1/leads/{lead['id']}")).json()["converted_opportunity_id"] == opp["id"]


async def test_convert_lead_links_existing_account(seller, seeded_db):
    lead = await _lead(seller, status="Qualified")
    result = (await seller.post(f"/api/v1/leads/{lead['id']}/convert", json={"account_id": str(seeded_db["account"]), "create_contact": False})).json()
    assert result["account_id"] == str(seeded_db["account"]) and result["contact_id"] is None


async def test_interest_links_opportunities_and_keeps_history(seller, seller2, seeded_db):
    si = (await seller.post("/api/v1/interests", json={"title": "GenAI", "account_id": str(seeded_db["account"])})).json()
    assert si["status"] == "Exploring"
    opp = await create_opp(seller, seeded_db, sales_interest_id=si["id"])
    second = await create_opp(seller, seeded_db)
    linked = (await seller.post(f"/api/v1/interests/{si['id']}/links", json={"opportunity_id": second["id"]})).json()
    assert linked["status"] == "Active" and set(linked["opportunity_ids"]) == {opp["id"], second["id"]}
    assert (await seller.post(f"/api/v1/interests/{si['id']}/links", json={"opportunity_id": second["id"]})).status_code == 409

    after = (await seller.delete(f"/api/v1/interests/{si['id']}/links/{second['id']}")).json()
    assert after["opportunity_ids"] == [opp["id"]]
    history = [h["text"] for h in (await seller.get(f"/api/v1/interests/{si['id']}/history")).json()]
    assert history[0] == "Sales interest created" and any(t.startswith("Unlinked") for t in history)
    assert (await seller2.get(f"/api/v1/interests/{si['id']}")).status_code == 404


async def test_interest_is_never_pipeline(seller, seeded_db):
    await seller.post("/api/v1/interests", json={"title": "Big idea", "account_id": str(seeded_db["account"])})
    summary = (await seller.get("/api/v1/analytics/pipeline")).json()["summary"]
    assert summary["open_value"] == 0 and summary["open_count"] == 0


async def test_won_deal_from_lead_is_counted(seller, seeded_db):
    opp = await create_opp(seller, seeded_db)
    await win(seller, opp["id"], seeded_db)
    assert (await seller.get("/api/v1/analytics/pipeline")).json()["summary"]["won_count"] == 1
