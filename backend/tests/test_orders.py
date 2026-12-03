"""Customer Order Register: automatic Draft on Closed Won, confirmation, multiple and
historical orders, status rules, Customer Value (USD, confirmed only) and access."""

from datetime import date, timedelta

from app.services.accounts import derived_fy_label
from tests.helpers import API, create_opportunity, win


def _code(resp):
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


async def _won(seller, ids, **overrides):
    si = await create_opportunity(seller, ids, **overrides)
    await win(seller, si["id"], ids)
    order = (await seller.get(f"{API}/orders", params={"opportunity_id": si["id"]})).json()["items"][0]
    return si, order


async def test_confirming_a_draft_needs_po_details(seller, seeded_db):
    _, order = await _won(seller, seeded_db)
    url = f"{API}/orders/{order['id']}"
    resp = await seller.post(f"{url}/status", json={"status": "Open"})
    assert resp.status_code == 422 and _code(resp) == "ORDER_INCOMPLETE"
    await seller.patch(url, json={"customer_reference": "PO-778", "order_date": date.today().isoformat(), "order_value": 90_000})
    # 90,000 against a 100,000 win: confirming needs the reason (review O1).
    confirmed = (await seller.post(f"{url}/status", json={"status": "Open", "variance_reason": "5% discount at signature"})).json()
    assert confirmed["status"] == "Open" and confirmed["variance_reason"] == "5% discount at signature"


async def test_order_value_is_independent_of_booking_value(seller, seeded_db):
    si, order = await _won(seller, seeded_db)
    await seller.patch(f"{API}/orders/{order['id']}", json={"order_value": 150_000})
    assert (await seller.get(f"{API}/opportunities/{si['id']}")).json()["estimated_value"] == 100_000


async def test_customer_value_counts_confirmed_orders_in_usd(seller, finance, seeded_db):
    si, draft = await _won(seller, seeded_db)
    account_url = f"{API}/accounts/{seeded_db['account']}"
    assert (await seller.get(account_url)).json()["customer_value"] == 0  # Draft excluded
    today = date.today().isoformat()
    await seller.patch(f"{API}/orders/{draft['id']}", json={"customer_reference": "PO-1", "order_date": today})
    await seller.post(f"{API}/orders/{draft['id']}/status", json={"status": "Open"})
    # A second order on the same Closed Won opportunity, in INR.
    second = (await seller.post(f"{API}/orders", json={"opportunity_id": si["id"], "order_value": 1_000_000, "currency": "INR"})).json()
    assert second["status"] == "Draft" and second["account_id"] == str(seeded_db["account"])
    await seller.patch(f"{API}/orders/{second['id']}", json={"customer_reference": "PO-2", "order_date": today})
    resp = await seller.post(f"{API}/orders/{second['id']}/status", json={"status": "Open", "variance_reason": "Extra licences"})
    assert resp.status_code == 200, resp.text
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


async def test_current_orders_need_a_closed_won_opportunity(seller, seeded_db):
    open_si = await create_opportunity(seller, seeded_db)
    resp = await seller.post(f"{API}/orders", json={"opportunity_id": open_si["id"], "order_value": 10})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_NOT_WON"
    resp = await seller.post(f"{API}/orders", json={"account_id": str(seeded_db["account"]), "order_value": 10})
    assert resp.status_code == 422


async def test_historical_orders_by_authorized_roles(seller, finance, seeded_db):
    body = {"order_type": "Historical", "account_id": str(seeded_db["account"]), "order_value": 50_000,
            "order_date": "2020-06-01", "customer_reference": "OLD-1", "status": "Completed"}
    assert (await seller.post(f"{API}/orders", json=body)).status_code == 403
    created = (await finance.post(f"{API}/orders", json=body)).json()
    assert created["order_type"] == "Historical" and created["opportunity_id"] is None
    account = (await finance.get(f"{API}/accounts/{seeded_db['account']}")).json()
    assert account["customer_value"] == 50_000 and account["first_order_date"] == "2020-06-01"


async def test_order_value_by_year_is_always_financial_year(seller, finance, seeded_db):
    """Review A3 / item 8: 1 Jun 2023 lies outside every configured year, so it is labelled by
    its April-March year (FY23-24, never CY2023), and rows run oldest first."""
    _, order = await _won(seller, seeded_db)
    await seller.patch(f"{API}/orders/{order['id']}", json={"customer_reference": "PO-1", "order_date": date.today().isoformat()})
    assert (await seller.post(f"{API}/orders/{order['id']}/status", json={"status": "Open"})).status_code == 200
    body = {"order_type": "Historical", "account_id": str(seeded_db["account"]), "order_value": 210_000,
            "order_date": "2023-06-01", "customer_reference": "LEGACY-2023", "status": "Completed"}
    assert (await finance.post(f"{API}/orders", json=body)).status_code == 201
    account = (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()
    assert [r["fy"] for r in account["order_value_by_fy"]] == ["FY23-24", "FY-current"]
    assert account["order_value_by_fy"][0]["value"] == 210_000
    # KPI figures: one Open order (the Completed historical one isn't open), and the win this FY.
    assert account["open_order_count"] == 1 and account["current_fy"] == "FY-current"
    assert account["won_this_fy"] == 100_000 and account["won_this_fy_count"] == 1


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



# --- Review decisions 2026-11-04 ------------------------------------------------------------


async def test_variance_reason_when_orders_differ_from_the_won_value(seller, finance, seeded_db):
    si, order = await _won(seller, seeded_db)  # won at 100,000 USD; the Draft carries 100,000
    assert order["won_value"] == 100_000 and order["won_currency"] == "USD" and order["days_waiting"] == 0
    url = f"{API}/orders/{order['id']}"
    today = date.today().isoformat()
    await seller.patch(url, json={"customer_reference": "PO-1", "order_date": today, "order_value": 95_000})
    resp = await seller.post(f"{url}/status", json={"status": "Open"})
    assert resp.status_code == 422 and _code(resp) == "VARIANCE_REASON_REQUIRED"
    assert resp.json()["detail"]["order_total"] == 95_000 and resp.json()["detail"]["won_value"] == 100_000
    # A reason saved on the Draft is enough to confirm.
    await seller.patch(url, json={"variance_reason": "Discount"})
    opened = (await seller.post(f"{url}/status", json={"status": "Open"})).json()
    assert opened["status"] == "Open" and opened["days_waiting"] is None
    # Editing an Open order's value needs a reason in the same request.
    resp = await seller.patch(url, json={"order_value": 90_000})
    assert _code(resp) == "VARIANCE_REASON_REQUIRED"
    assert (await seller.patch(url, json={"order_value": 90_000, "variance_reason": "Scope cut"})).status_code == 200
    # Back to the won value: no reason needed.
    assert (await seller.patch(url, json={"order_value": 100_000})).status_code == 200
    history = (await seller.get(f"{API}/history/order/{order['id']}")).json()
    assert any(h["changes"].get("variance_reason") == [None, "Discount"] for h in history if h.get("changes"))


async def test_phased_orders_that_add_up_need_no_reason(seller, seeded_db):
    si, first = await _won(seller, seeded_db)
    today = date.today().isoformat()
    await seller.patch(f"{API}/orders/{first['id']}", json={"customer_reference": "PO-1", "order_date": today, "order_value": 60_000})
    assert _code(await seller.post(f"{API}/orders/{first['id']}/status", json={"status": "Open"})) == "VARIANCE_REASON_REQUIRED"
    second = (await seller.post(f"{API}/orders", json={"opportunity_id": si["id"], "order_value": 40_000})).json()
    await seller.patch(f"{API}/orders/{second['id']}", json={"customer_reference": "PO-2", "order_date": today})
    # 60,000 + 40,000 = the won value, so neither needs a reason.
    assert (await seller.post(f"{API}/orders/{first['id']}/status", json={"status": "Open"})).status_code == 200
    assert (await seller.post(f"{API}/orders/{second['id']}/status", json={"status": "Open"})).status_code == 200


async def test_order_date_cannot_be_in_the_future(seller, finance, seeded_db):
    _, order = await _won(seller, seeded_db)
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    resp = await seller.patch(f"{API}/orders/{order['id']}", json={"order_date": tomorrow})
    assert resp.status_code == 422 and _code(resp) == "ORDER_DATE_IN_FUTURE"
    resp = await finance.post(f"{API}/orders", json={"order_type": "Historical", "account_id": str(seeded_db["account"]),
                                                     "order_value": 1, "order_date": tomorrow, "customer_reference": "X",
                                                     "status": "Completed"})
    assert _code(resp) == "ORDER_DATE_IN_FUTURE"
    # Historical orders are exempt from the variance rule and keep working.
    resp = await finance.post(f"{API}/orders", json={"order_type": "Historical", "account_id": str(seeded_db["account"]),
                                                     "order_value": 1, "order_date": "2023-06-01", "customer_reference": "X",
                                                     "status": "Completed"})
    assert resp.status_code == 201 and resp.json()["won_value"] is None


def test_order_years_outside_the_configured_years_use_financial_year_labels():
    assert derived_fy_label(date(2023, 6, 1)) == "FY23-24"
    assert derived_fy_label(date(2024, 3, 31)) == "FY23-24"
    assert derived_fy_label(date(2099, 4, 1)) == "FY99-00"


async def test_order_summary_counts_totals_and_waiting_drafts(seller, seller2, finance, seeded_db):
    _, draft = await _won(seller, seeded_db)
    historical = {"order_type": "Historical", "account_id": str(seeded_db["account"]), "order_value": 50_000,
                  "order_date": "2020-06-01", "customer_reference": "OLD-1", "status": "Completed"}
    assert (await finance.post(f"{API}/orders", json=historical)).status_code == 201
    body = (await seller.get(f"{API}/orders/summary")).json()
    # One current Draft (the won 100,000), kept apart from the historical order.
    assert body["counts"] == {"all": 1, "Draft": 1, "Open": 0, "Completed": 0, "Cancelled": 0}
    assert body["count"] == 1 and round(body["total_usd"]) == 100_000
    assert body["drafts_count"] == 1 and round(body["drafts_total_usd"]) == 100_000
    assert body["historical_count"] == 0  # the seller isn't on the historical order
    everything = (await finance.get(f"{API}/orders/summary")).json()
    assert everything["historical_count"] == 1 and round(everything["historical_total_usd"]) == 50_000
    # The drafts strip ignores search; the tab figures don't. Another seller sees none of it.
    searched = (await seller.get(f"{API}/orders/summary", params={"search": "no-such-order"})).json()
    assert searched["counts"]["all"] == 0 and searched["drafts_count"] == 1
    assert (await seller2.get(f"{API}/orders/summary")).json()["counts"]["all"] == 0
    # Cancelled orders leave the total of "All current" and show only in their own tab.
    await seller.post(f"{API}/orders/{draft['id']}/status", json={"status": "Cancelled"})
    after = (await seller.get(f"{API}/orders/summary")).json()
    assert after["counts"]["Cancelled"] == 1 and after["count"] == 0 and after["total_usd"] == 0 and after["drafts_count"] == 0
    cancelled_tab = (await seller.get(f"{API}/orders/summary", params={"status": "Cancelled"})).json()
    assert cancelled_tab["count"] == 1 and round(cancelled_tab["total_usd"]) == 100_000
