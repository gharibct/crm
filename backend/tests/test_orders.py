"""Customer Order Register: automatic Draft on Closed Won, confirmation, multiple and
historical orders, status rules, Customer Value (USD, confirmed only) and access."""

from datetime import date

from tests.helpers import API, create_opportunity, win


def _code(resp):
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


async def _won(seller, ids, **overrides):
    si = await create_opportunity(seller, ids, **overrides)
    await win(seller, si["id"], ids)
    order = (await seller.get(f"{API}/orders", params={"initiative_id": si["id"]})).json()["items"][0]
    return si, order


async def test_confirming_a_draft_needs_po_details(seller, seeded_db):
    _, order = await _won(seller, seeded_db)
    url = f"{API}/orders/{order['id']}"
    resp = await seller.post(f"{url}/status", json={"status": "Open"})
    assert resp.status_code == 422 and _code(resp) == "ORDER_INCOMPLETE"
    await seller.patch(url, json={"customer_reference": "PO-778", "order_date": date.today().isoformat(), "order_value": 90_000})
    assert (await seller.post(f"{url}/status", json={"status": "Open"})).json()["status"] == "Open"


async def test_order_value_is_independent_of_booking_value(seller, seeded_db):
    si, order = await _won(seller, seeded_db)
    await seller.patch(f"{API}/orders/{order['id']}", json={"order_value": 150_000})
    assert (await seller.get(f"{API}/initiatives/{si['id']}")).json()["estimated_value"] == 100_000


async def test_customer_value_counts_confirmed_orders_in_usd(seller, finance, seeded_db):
    si, draft = await _won(seller, seeded_db)
    account_url = f"{API}/accounts/{seeded_db['account']}"
    assert (await seller.get(account_url)).json()["customer_value"] == 0  # Draft excluded
    today = date.today().isoformat()
    await seller.patch(f"{API}/orders/{draft['id']}", json={"customer_reference": "PO-1", "order_date": today})
    await seller.post(f"{API}/orders/{draft['id']}/status", json={"status": "Open"})
    # A second order on the same Closed Won initiative, in INR.
    second = (await seller.post(f"{API}/orders", json={"initiative_id": si["id"], "order_value": 1_000_000, "currency": "INR"})).json()
    assert second["status"] == "Draft" and second["account_id"] == str(seeded_db["account"])
    await seller.patch(f"{API}/orders/{second['id']}", json={"customer_reference": "PO-2", "order_date": today})
    await seller.post(f"{API}/orders/{second['id']}/status", json={"status": "Open"})
    body = (await seller.get(account_url)).json()
    assert round(body["customer_value"]) == 112_000 and round(body["open_order_value"]) == 112_000
    assert body["first_order_date"] == today and body["customer_since"] == today
    assert body["order_value_by_fy"][0]["fy"] == "FY-current"
    # Cancelling an Open order needs a reason; cancelled orders leave Customer Value.
    resp = await finance.post(f"{API}/orders/{second['id']}/status", json={"status": "Cancelled"})
    assert resp.status_code == 422 and _code(resp) == "CANCELLATION_REASON_REQUIRED"
    await finance.post(f"{API}/orders/{second['id']}/status", json={"status": "Cancelled", "cancellation_reason": "Duplicate PO"})
    assert round((await seller.get(account_url)).json()["customer_value"]) == 100_000
    assert (await seller.post(f"{API}/orders/{draft['id']}/status", json={"status": "Completed"})).json()["actual_completion_date"] == today
    assert round((await seller.get(account_url)).json()["customer_value"]) == 100_000  # completed still counts


async def test_status_moves_are_restricted(seller, seeded_db):
    _, order = await _won(seller, seeded_db)
    url = f"{API}/orders/{order['id']}/status"
    assert (await seller.post(url, json={"status": "Completed"})).status_code == 422  # Draft -> Completed
    assert (await seller.post(url, json={"status": "Cancelled"})).status_code == 200  # Draft cancel needs no reason
    assert (await seller.post(url, json={"status": "Open"})).status_code == 422  # final
    resp = await seller.patch(f"{API}/orders/{order['id']}", json={"order_value": 1})
    assert resp.status_code == 422 and _code(resp) == "ORDER_CLOSED"


async def test_current_orders_need_a_closed_won_initiative(seller, seeded_db):
    open_si = await create_opportunity(seller, seeded_db)
    resp = await seller.post(f"{API}/orders", json={"initiative_id": open_si["id"], "order_value": 10})
    assert resp.status_code == 422 and _code(resp) == "INITIATIVE_NOT_WON"
    resp = await seller.post(f"{API}/orders", json={"account_id": str(seeded_db["account"]), "order_value": 10})
    assert resp.status_code == 422


async def test_historical_orders_by_authorized_roles(seller, finance, seeded_db):
    body = {"order_type": "Historical", "account_id": str(seeded_db["account"]), "order_value": 50_000,
            "order_date": "2020-06-01", "customer_reference": "OLD-1", "status": "Completed"}
    assert (await seller.post(f"{API}/orders", json=body)).status_code == 403
    created = (await finance.post(f"{API}/orders", json=body)).json()
    assert created["order_type"] == "Historical" and created["initiative_id"] is None
    account = (await finance.get(f"{API}/accounts/{seeded_db['account']}")).json()
    assert account["customer_value"] == 50_000 and account["first_order_date"] == "2020-06-01"


async def test_open_order_keeps_account_active(seller, seeded_db):
    _, order = await _won(seller, seeded_db)
    await seller.patch(f"{API}/orders/{order['id']}", json={"customer_reference": "PO", "order_date": date.today().isoformat()})
    await seller.post(f"{API}/orders/{order['id']}/status", json={"status": "Open"})
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["engagement_status"] == "Active"


async def test_order_visibility(seller, seller2, finance, seeded_db):
    _, order = await _won(seller, seeded_db)
    assert (await seller2.get(f"{API}/orders/{order['id']}")).status_code == 404
    assert (await finance.get(f"{API}/orders/{order['id']}")).status_code == 200
    assert (await seller2.get(f"{API}/orders")).json()["total"] == 0
    history = (await seller.get(f"{API}/history/order/{order['id']}")).json()
    assert history[-1]["action"] == "order.create"
