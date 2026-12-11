"""Account approval by region (decision 2026-12-11): each region names its account approvers (not a role); they
approve, send back and manage the region's accounts. An approver who created the account approves it directly.
A region with no approver falls back to account.approve (Administrator). Seed: UAE = manager + head, Oman =
manager, India South = none."""

from tests.helpers import API


def _code(resp):
    return resp.json()["detail"]["code"]


def _place(ids, region: str) -> dict:
    geo = "geo:IN" if region == "reg:SOUTH" else "geo:ME"
    return {"geography_id": str(ids[geo]), "region_id": str(ids[region])}


async def _new(c, ids, region: str, **body) -> dict:
    resp = await c.post(f"{API}/accounts", json={"name": "Desert Logistics", **_place(ids, region), **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_only_the_regions_approvers_review(seller, manager, manager2, head, seeded_db):
    acc = await _new(seller, seeded_db, "reg:OMAN")
    base = f"{API}/accounts/{acc['id']}"
    assert (await seller.post(f"{base}/submit")).status_code == 200
    # Head is a UAE approver, not Oman's; manager2 approves nowhere; the role no longer decides.
    assert (await head.post(f"{base}/approve", json={})).status_code == 403
    assert (await manager2.post(f"{base}/send-back", json={"remarks": "x"})).status_code == 403
    assert sum(n["type"] == "account_approval_requested"
               for n in (await head.get(f"{API}/notifications")).json()["items"]) == 0
    approved = (await manager.post(f"{base}/approve", json={})).json()
    assert approved["account_status"] == "Approved" and approved["can_approve"]
    # Status and the approved identity are the region approver's too.
    assert (await head.post(f"{base}/status", json={"status": "Inactive"})).status_code == 403
    assert (await manager.post(f"{base}/status", json={"status": "Inactive"})).status_code == 200


async def test_an_approver_approves_the_account_they_created(seller, manager, seeded_db):
    mine = await _new(manager, seeded_db, "reg:OMAN")
    assert mine["can_approve_directly"]
    approved = await manager.post(f"{API}/accounts/{mine['id']}/approve", json={})
    assert approved.status_code == 200 and approved.json()["account_status"] == "Approved"
    # Someone else's account must still be sent first; send back never skips the queue.
    theirs = await _new(seller, seeded_db, "reg:OMAN", name="Coastal Foods")
    assert not (await manager.get(f"{API}/accounts/{theirs['id']}")).json()["can_approve_directly"]
    resp = await manager.post(f"{API}/accounts/{theirs['id']}/approve", json={})
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_STATUS_INVALID"
    other = await _new(manager, seeded_db, "reg:OMAN", name="Harbour Steel")
    resp = await manager.post(f"{API}/accounts/{other['id']}/send-back", json={"remarks": "x"})
    assert resp.status_code == 422


async def test_region_without_approver_falls_back_to_admin(seller, manager, admin, seeded_db):
    acc = await _new(seller, seeded_db, "reg:SOUTH")
    base = f"{API}/accounts/{acc['id']}"
    assert (await seller.post(f"{base}/submit")).status_code == 200
    assert any(n["type"] == "account_approval_requested" for n in (await admin.get(f"{API}/notifications")).json()["items"])
    assert (await manager.post(f"{base}/approve", json={})).status_code == 403
    assert (await admin.post(f"{base}/approve", json={})).json()["account_status"] == "Approved"


async def test_owner_and_strategic_follow_the_region(seller, manager, manager2, seeded_db):
    resp = await manager2.post(f"{API}/accounts", json={"name": "Oasis Bank", "is_strategic": True,
                                                        **_place(seeded_db, "reg:UAE")})
    assert resp.status_code == 403
    acc = await _new(manager, seeded_db, "reg:UAE", name="Oasis Bank", is_strategic=True,
                     owner_id=str(seeded_db["seller"]))
    assert acc["is_strategic"] and acc["owner_id"] == str(seeded_db["seller"])
    regions = (await manager.get(f"{API}/accounts/approval-regions")).json()
    assert set(regions["region_ids"]) == {str(seeded_db["reg:UAE"]), str(seeded_db["reg:OMAN"])}
    assert not regions["without_region"]
    assert (await seller.get(f"{API}/accounts/approval-regions")).json() == {"region_ids": [], "without_region": False}


async def test_admin_names_region_approvers(admin, manager2, seeded_db):
    url = f"{API}/sales-structure/regions/{seeded_db['reg:SOUTH']}"
    resp = await admin.patch(url, json={"approver_ids": [str(seeded_db["manager2"])]})
    assert resp.status_code == 200
    assert [a["full_name"] for a in resp.json()["approvers"]] == ["Manager2"]
    south = next(r for r in (await admin.get(f"{API}/sales-structure")).json()["regions"] if r["code"] == "SOUTH")
    assert [a["user_id"] for a in south["approvers"]] == [str(seeded_db["manager2"])]
    assert str(seeded_db["reg:SOUTH"]) in (await manager2.get(f"{API}/accounts/approval-regions")).json()["region_ids"]
    history = (await admin.get(f"{API}/history/admin/region/{seeded_db['reg:SOUTH']}")).json()
    assert any(h["action"] == "region.approvers" for h in history)
    assert (await admin.patch(url, json={"approver_ids": []})).json()["approvers"] == []
