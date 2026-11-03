"""Account Management (status, derived lifecycle / engagement, duplicates, ownership,
deletion rules, 360 figures) and Contact Management (single account, status,
selectability, unique email, duplicates)."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select, update

from app.core.db import AsyncSessionLocal
from app.models.accounts import Account
from app.models.audit import UserActivityLog
from app.services.accounts import recalc_all_engagement, short_name
from tests.helpers import API, create_opportunity, create_si, move


def _code(resp):
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


async def _account(c, **body):
    resp = await c.post(f"{API}/accounts", json={"name": "Gulf Energy LLC", **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_new_account_is_fresh_prospect_and_active(seller, seeded_db):
    acc = await _account(seller)
    assert acc["code"].startswith("ACC-") and acc["account_status"] == "Fresh"
    assert acc["lifecycle_status"] == "Prospect" and acc["engagement_status"] == "Active"
    assert acc["owner_id"] == str(seeded_db["seller"]) and acc["currency"] == "USD"


def test_short_name_drops_legal_suffixes_only():
    assert short_name("Al Noor Retail Group LLC") == "Al Noor Retail"
    assert short_name("Deccan Manufacturing Pvt. Ltd.") == "Deccan Manufacturing"
    assert short_name("The Gulf National Bank") == "Gulf National Bank"
    assert short_name("Straits Energy Pte Ltd") == "Straits Energy Pte"  # 'pte' is not a listed suffix
    assert short_name("Group") == "Group"  # never empty


async def test_account_read_carries_short_name(seller, seeded_db):
    acc = (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()
    assert acc["name"] == "ABC Bank" and acc["short_name"] == "ABC Bank"


async def test_duplicate_detection_before_creation(seller, seeded_db):
    resp = await seller.post(f"{API}/accounts", json={"name": "ABC Bank Ltd"})
    assert resp.status_code == 409 and _code(resp) == "POSSIBLE_DUPLICATE"
    assert resp.json()["detail"]["duplicates"][0]["name"] == "ABC Bank"
    found = (await seller.get(f"{API}/accounts/duplicates", params={"name": "abc bank"})).json()
    assert [d["name"] for d in found] == ["ABC Bank"]
    assert (await seller.post(f"{API}/accounts", json={"name": "ABC Bank Ltd", "ignore_duplicates": True})).status_code == 201


async def test_status_change_needs_authorized_role_and_is_audited(seller, manager, seeded_db):
    acc = await _account(seller)
    url = f"{API}/accounts/{acc['id']}/status"
    assert (await seller.post(url, json={"status": "Approved"})).status_code == 403
    resp = await manager.post(url, json={"status": "Approved", "remarks": "KYC done"})
    assert resp.status_code == 200 and resp.json()["account_status"] == "Approved"
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(UserActivityLog).where(UserActivityLog.action == "account.status"))).scalar_one()
    assert row.details["changes"]["account_status"] == ["Fresh", "Approved"]
    history = (await seller.get(f"{API}/history/account/{acc['id']}")).json()
    assert history[0]["action"] == "account.status" and history[0]["changes"]["account_status"] == ["Fresh", "Approved"]


async def test_selectable_lookup_lists_only_approved(seller, seeded_db):
    names = [a["name"] for a in (await seller.get(f"{API}/accounts", params={"selectable": True})).json()["items"]]
    assert names == ["ABC Bank"]


async def test_lifecycle_derivation_priority(seller, seeded_db):
    url = f"{API}/accounts/{seeded_db['account']}"
    assert (await seller.get(url)).json()["lifecycle_status"] == "Prospect"
    lead = await create_si(seller, seeded_db)
    await move(seller, lead["id"], seeded_db, "Active Dialogue", "Lead")
    assert (await seller.get(url)).json()["lifecycle_status"] == "Lead"
    opp = await create_opportunity(seller, seeded_db)
    assert (await seller.get(url)).json()["lifecycle_status"] == "Opportunity"
    await seller.post(f"{API}/initiatives/{opp['id']}/hold",
                      json={"reason_id": str(seeded_db["HOLD_REASON:Other"]), "remarks": "Paused"})
    assert (await seller.get(url)).json()["lifecycle_status"] == "Opportunity"  # still an open opportunity
    await seller.post(f"{API}/initiatives/{lead['id']}/disposition", json={"disposition": "Unqualified", "remarks": "x"})


async def test_verified_historical_customer(seller, head, seeded_db):
    url = f"{API}/accounts/{seeded_db['account']}"
    assert (await seller.patch(url, json={"verified_customer_since": "2015-04-01"})).status_code == 403
    body = (await head.patch(url, json={"verified_customer_since": "2015-04-01"})).json()
    assert body["lifecycle_status"] == "Customer" and body["customer_since"] == "2015-04-01"


async def test_ownership_transfer_retains_previous_owner_in_history(seller, manager, seeded_db):
    url = f"{API}/accounts/{seeded_db['account']}"
    assert (await seller.patch(url, json={"owner_id": str(seeded_db["seller2"])})).status_code == 403
    assert (await manager.patch(url, json={"owner_id": str(seeded_db["seller2"])})).status_code == 200
    history = (await manager.get(f"{API}/history/account/{seeded_db['account']}")).json()
    assert history[0]["changes"]["owner_id"] == [str(seeded_db["seller"]), str(seeded_db["seller2"])]


async def test_inactive_account_is_dormant_and_engagement_follows_interactions(head, seller, seeded_db):
    async with AsyncSessionLocal() as db:
        await db.execute(update(Account).where(Account.id == seeded_db["account"]).values(
            created_at=datetime.now(UTC) - timedelta(days=400)))
        await db.commit()
    async with AsyncSessionLocal() as db:
        assert await recalc_all_engagement(db) == 1
        await db.commit()
    url = f"{API}/accounts/{seeded_db['account']}"
    assert (await seller.get(url)).json()["engagement_status"] == "Dormant"
    await seller.post(f"{API}/activities", json={"type_id": str(seeded_db["ACTIVITY_TYPE:Phone Call"]), "subject": "Call",
                                                 "context_type": "account", "account_id": str(seeded_db["account"]),
                                                 "activity_at": datetime.now(UTC).isoformat()})
    body = (await seller.get(url)).json()
    assert body["engagement_status"] == "Active" and body["last_interaction_date"] == date.today().isoformat()
    await head.post(f"{url}/status", json={"status": "Inactive"})
    assert (await seller.get(url)).json()["engagement_status"] == "Dormant"


async def test_internal_meeting_is_not_an_interaction(seller, seeded_db):
    await seller.post(f"{API}/activities", json={"type_id": str(seeded_db["ACTIVITY_TYPE:Internal Meeting"]), "subject": "Prep",
                                                 "context_type": "account", "account_id": str(seeded_db["account"]),
                                                 "activity_at": datetime.now(UTC).isoformat()})
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["last_interaction_date"] is None


async def test_parent_account_cycle_refused(seller, seeded_db):
    child = await _account(seller, parent_account_id=str(seeded_db["account"]))
    resp = await seller.patch(f"{API}/accounts/{seeded_db['account']}", json={"parent_account_id": child["id"]})
    assert resp.status_code == 422


async def test_account_with_records_cannot_be_deleted(seller, admin, seeded_db):
    assert (await admin.delete(f"{API}/accounts/{seeded_db['account']}")).status_code == 409
    fresh = await _account(seller, name="Throwaway Co")
    assert (await seller.delete(f"{API}/accounts/{fresh['id']}")).status_code == 403
    assert (await admin.delete(f"{API}/accounts/{fresh['id']}")).status_code == 204


async def test_account_360_pipeline_figures(seller, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=200_000)
    await create_opportunity(seller, seeded_db, currency="INR", provisional_value=10_000_000)  # 120,000 USD
    await create_si(seller, seeded_db)  # Prospects are not pipeline
    body = (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()
    assert body["open_opportunity_count"] == 2
    assert round(body["open_pipeline"]) == 320_000 and round(body["weighted_pipeline"]) == 64_000


# --- Contacts ---------------------------------------------------------------------------------


async def test_contact_requires_one_account_and_cannot_move(seller, seeded_db):
    body = {"account_id": str(seeded_db["account"]), "first_name": "Ravi", "last_name": "K", "email": "ravi@abc.example"}
    created = (await seller.post(f"{API}/contacts", json=body)).json()
    assert created["code"].startswith("CON-") and created["status"] == "Active" and created["selectable"] is True
    assert (await seller.post(f"{API}/contacts", json={"first_name": "x", "last_name": "y"})).status_code == 422
    resp = await seller.patch(f"{API}/contacts/{created['id']}", json={"account_id": str(seeded_db["fresh_account"])})
    assert resp.status_code == 200 and resp.json()["account_id"] == str(seeded_db["account"])  # ignored: not editable


async def test_business_email_is_unique(seller, seeded_db):
    body = {"account_id": str(seeded_db["fresh_account"]), "first_name": "Other", "last_name": "P", "email": "ASHA@abc.example"}
    resp = await seller.post(f"{API}/contacts", json=body)
    assert resp.status_code == 409 and _code(resp) == "EMAIL_TAKEN"


async def test_contact_duplicate_names_need_confirmation(seller, seeded_db):
    body = {"account_id": str(seeded_db["account"]), "first_name": "asha", "last_name": "rao"}
    resp = await seller.post(f"{API}/contacts", json=body)
    assert resp.status_code == 409 and _code(resp) == "POSSIBLE_DUPLICATE"
    assert (await seller.post(f"{API}/contacts", json={**body, "ignore_duplicates": True})).status_code == 201


async def test_selectable_contacts_exclude_inactive_and_non_approved_accounts(seller, head, seeded_db):
    await seller.post(f"{API}/contacts", json={"account_id": str(seeded_db["fresh_account"]), "first_name": "F", "last_name": "C"})
    selectable = (await seller.get(f"{API}/contacts", params={"selectable": True})).json()["items"]
    assert [c["full_name"] for c in selectable] == ["Asha Rao"]
    resp = await seller.patch(f"{API}/contacts/{seeded_db['contact']}", json={"status": "Inactive"})
    assert resp.status_code == 200 and resp.json()["selectable"] is False
    assert (await seller.get(f"{API}/contacts", params={"selectable": True})).json()["total"] == 0
    history = (await seller.get(f"{API}/history/contact/{seeded_db['contact']}")).json()
    assert history[0]["action"] == "contact.status"
    # Reactivation is permitted; an Inactive account hides its contacts again.
    await seller.patch(f"{API}/contacts/{seeded_db['contact']}", json={"status": "Active"})
    await head.post(f"{API}/accounts/{seeded_db['account']}/status", json={"status": "Inactive"})
    assert (await seller.get(f"{API}/contacts", params={"selectable": True})).json()["total"] == 0


async def test_contact_interaction_history_from_activities(seller, seeded_db):
    await seller.post(f"{API}/activities", json={"type_id": str(seeded_db["ACTIVITY_TYPE:Email"]), "subject": "Intro",
                                                 "context_type": "account", "account_id": str(seeded_db["account"]),
                                                 "contact_ids": [str(seeded_db["contact"])],
                                                 "activity_at": datetime.now(UTC).isoformat()})
    await seller.patch(f"{API}/contacts/{seeded_db['contact']}", json={"status": "Inactive"})
    history = (await seller.get(f"{API}/activities", params={"contact_id": str(seeded_db["contact"])})).json()
    assert history["total"] == 1 and history["items"][0]["contacts"][0]["status"] == "Inactive"
