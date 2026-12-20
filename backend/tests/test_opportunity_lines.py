"""Opportunity line items as "what is sold" (decision 2026-11-27), the Revenue and Sale Items tabs (2026-11-29), line-level
classification filters (SBU / Service Offering / Product), dashboards narrowed to the matching lines, and
bookings / targets split over the lines (pro rata when a closed opportunity's value differs from its lines)."""

from uuid import UUID

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.opportunity import Opportunity
from tests.helpers import API, create_opportunity, current_month, fy_date, line, lose, move, win

URL = f"{API}/opportunities"


def _code(resp) -> str | None:
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


def _cls(ids, value: str, cls: str = "SBU") -> str:
    return f"{ids[f'cls:{cls}']}:{ids[f'val:{value}']}"


async def _two_line_opportunity(client, ids, **overrides) -> dict:
    """Digital / GenAI services worth 60,000 and an Infrastructure / IBM Maximo product line worth 40,000."""
    return await create_opportunity(client, ids, line_items=[
        line(ids, 60_000), line(ids, 40_000, sbu="INFRA", product="MAXIMO", description="Licences"),
    ], **overrides)


def _revenue(ids, amount, *, month=1, **extra) -> dict:
    return {"description": "Implementation milestone", "revenue_type_id": str(ids["REVENUE_STREAM:Implementation Services"]),
            "revenue_date": fy_date(month), "amount": amount, **extra}


async def test_revenue_projection(seller, seller2, presales, seeded_db):
    """Revenue tab (2026-11-29): rows per line, a FY month or quarter stored as its end date, status and remarks. The
    hidden system rows hold what isn't scheduled (decision 2026-12-16), and a change that can't be absorbed is refused."""
    ids = seeded_db
    opp = await _two_line_opportunity(seller, ids)
    lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    first_line, second_line = lines[0]["id"], lines[1]["id"]
    url = f"{URL}/{opp['id']}/revenue"
    empty = (await seller.get(url)).json()
    assert empty["items"] == [] and empty["auto_scheduled"] == 100_000

    q2 = await seller.post(url, json=_revenue(ids, 30_000, month=6, line_item_id=second_line))
    assert q2.status_code == 201, q2.text
    month = await seller.post(url, json=_revenue(ids, 50_000, remarks="PO received",
                                                 line_item_id=first_line))
    body = month.json()
    first, second = body["items"]  # ordered by date
    assert (first["revenue_date"], first["line_number"], first["status"]) == (fy_date(1), 1, "Projected")
    assert (second["revenue_date"], second["line_number"], second["revenue_type"]) == (fy_date(6), 2, "Implementation Services")
    assert (body["total"], body["unscheduled"], body["auto_scheduled"]) == (80_000, 20_000, 20_000)

    # A line's rows can't exceed the line's value; deleting a row leaves its amount unscheduled again.
    too_much = await seller.post(url, json=_revenue(ids, 15_000, line_item_id=second_line))
    assert too_much.status_code == 422 and _code(too_much) == "REVENUE_EXCEEDS_LINE"
    edited = await seller.put(f"{url}/{second['id']}", json=_revenue(ids, 40_000, month=9,
                                                                    line_item_id=second_line))
    assert edited.status_code == 200, edited.text
    assert (edited.json()["total"], edited.json()["auto_scheduled"]) == (90_000, 10_000)
    gone = await seller.delete(f"{url}/{first['id']}")
    assert gone.status_code == 200 and (gone.json()["total"], gone.json()["auto_scheduled"]) == (40_000, 60_000)

    # Validation: a type from another list, a quarter 5, a negative value, a line of another opportunity.
    on_line = {"line_item_id": first_line}
    assert (await seller.post(url, json=_revenue(ids, 1, revenue_type_id=str(ids["HOLD_REASON:Other"]), **on_line))).status_code == 422
    assert (await seller.post(url, json=_revenue(ids, 1, revenue_date="2026-02-30", **on_line))).status_code == 422
    assert (await seller.post(url, json=_revenue(ids, -1, **on_line))).status_code == 422
    assert (await seller.post(url, json=_revenue(ids, 1))).status_code == 422  # no line
    other = await create_opportunity(seller, ids)
    other_line = (await seller.get(f"{URL}/{other['id']}/line-items")).json()[0]["id"]
    assert (await seller.post(url, json=_revenue(ids, 1, line_item_id=other_line))).status_code == 422

    # Scope: out of scope is 404; contributors get no visibility.
    assert (await seller2.get(url)).status_code == 404
    assert (await seller2.post(url, json=_revenue(ids, 1, **on_line))).status_code == 404
    assert (await presales.get(url)).status_code == 404

    # Removing a line deletes its own rows.
    keep_first = [{**line(ids, 60_000), "id": first_line}]
    assert (await seller.put(f"{URL}/{opp['id']}/line-items", json=keep_first)).status_code == 200
    after = (await seller.get(url)).json()
    assert after["items"] == [] and after["auto_scheduled"] == 60_000

    # Still editable after Closed Won (delivery data), not after Lost.
    await win(seller, opp["id"], ids)
    recognized = await seller.post(url, json=_revenue(ids, 5_000, status="Recognized", **on_line))
    assert recognized.status_code == 201 and recognized.json()["total"] == 5_000
    assert [r["status"] for r in recognized.json()["items"]] == ["Confirmed"]  # set by the stage, whatever is sent
    assert recognized.json()["auto_scheduled"] == 55_000
    lost = await create_opportunity(seller, ids)
    await lose(seller, lost["id"], ids)
    lost_line = (await seller.get(f"{URL}/{lost['id']}/line-items")).json()[0]["id"]
    resp = await seller.post(f"{URL}/{lost['id']}/revenue", json=_revenue(ids, 1, line_item_id=lost_line))
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


async def test_edit_saves_lines_with_the_form(seller, seller2, seeded_db):
    """The Edit page sends its lines in the PATCH (decision 2026-12-01): replaced in the same transaction as the
    other fields, the value becomes their sum; locked and out-of-scope records refuse it like PUT /line-items."""
    ids = seeded_db
    opp = await _two_line_opportunity(seller, ids)
    lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    items = [{**line(ids, 70_000), "id": lines[0]["id"]}, line(ids, 5_000, sbu="INFRA", product="MAXIMO", description="Support")]
    resp = await seller.patch(f"{URL}/{opp['id']}", json={"next_step": "Send proposal", "line_items": items, "change_reason": "Test"})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["estimated_value"] == 75_000 and body["line_item_count"] == 2 and body["next_step"] == "Send proposal"
    after = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    assert after[0]["id"] == lines[0]["id"] and [r["line_value"] for r in after] == [70_000, 5_000]

    # At least one line; out of scope is 404; a closed record can't change its lines.
    assert (await seller.patch(f"{URL}/{opp['id']}", json={"line_items": []})).status_code == 422
    assert (await seller2.patch(f"{URL}/{opp['id']}", json={"line_items": items})).status_code == 404
    lost = await create_opportunity(seller, ids)
    await lose(seller, lost["id"], ids)
    resp = await seller.patch(f"{URL}/{lost['id']}", json={"line_items": [line(ids, 1_000)]})
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


def _sale(ids, value, **extra) -> dict:
    return {"item_type_id": str(ids["SALES_ITEM_CATEGORY:Hardware"]), "value": value, **extra}


async def test_sale_items_apply_from_l1(seller, seller2, seeded_db):
    """Sale Items tab (2026-11-29): what is delivered as per the order, for a line or All, from L1 (Commit)."""
    ids = seeded_db
    opp = await _two_line_opportunity(seller, ids)
    url = f"{URL}/{opp['id']}/sale-items"
    early = (await seller.get(url)).json()
    assert early["open"] is False and "L1" in early["reason"]
    resp = await seller.post(url, json=_sale(ids, 1_000))
    assert resp.status_code == 422 and _code(resp) == "SALE_ITEMS_NOT_YET"

    assert (await move(seller, opp["id"], ids, "Proposal Preparation", expected_close_date="2027-01-31", change_reason="Test")).status_code == 200
    assert (await move(seller, opp["id"], ids, "Commercial Negotiation")).status_code == 200
    lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    added = await seller.post(url, json=_sale(ids, 40_000, quantity=4, unit_price=10_000, line_item_id=lines[1]["id"],
                                              remarks="4 servers"))
    assert added.status_code == 201, added.text
    item = added.json()["items"][0]
    assert (item["sr_no"], item["line_number"], item["item_type"], item["quantity"]) == (1, 2, "Hardware", 4)
    # Quantity and price are optional; the value is mandatory.
    licences = await seller.post(url, json=_sale(ids, 60_000, item_type_id=str(ids["SALES_ITEM_CATEGORY:Software Licenses"])))
    assert licences.status_code == 201 and licences.json()["total"] == 100_000
    assert (await seller.post(url, json={"item_type_id": str(ids["SALES_ITEM_CATEGORY:Hardware"])})).status_code == 422
    assert (await seller.post(url, json=_sale(ids, 1, item_type_id=str(ids["HOLD_REASON:Other"])))).status_code == 422

    edited = await seller.put(f"{url}/{item['id']}", json=_sale(ids, 45_000, remarks="5 servers"))
    assert edited.status_code == 200 and edited.json()["items"][0]["line_number"] is None
    assert (await seller.delete(f"{url}/{item['id']}")).json()["total"] == 60_000
    assert (await seller2.get(url)).status_code == 404
    # Won: only revenue and attachments can change (decision 2026-12-03), so sale items lock.
    await win(seller, opp["id"], ids)
    resp = await seller.post(url, json=_sale(ids, 5_000))
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    left = (await seller.get(url)).json()
    assert left["open"] is False and "Only revenue and attachments" in left["reason"]
    resp = await seller.delete(f"{url}/{left['items'][0]['id']}")
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


async def test_list_filter_matches_any_line(seller, seeded_db):
    ids = seeded_db
    both = await _two_line_opportunity(seller, ids, name="Both SBUs")
    await create_opportunity(seller, ids, name="Digital only")
    names = lambda body: sorted(o["name"] for o in body["items"])  # noqa: E731
    assert names((await seller.get(URL, params={"cls": _cls(ids, "INFRA")})).json()) == ["Both SBUs"]
    assert names((await seller.get(URL, params={"cls": _cls(ids, "DIGITAL")})).json()) == ["Both SBUs", "Digital only"]
    assert names((await seller.get(URL, params={"cls": _cls(ids, "MAXIMO", "PRODUCT")})).json()) == ["Both SBUs"]
    got = (await seller.get(f"{URL}/{both['id']}")).json()
    assert got["sbus"] == ["Digital", "Infrastructure"] and got["sells"] == ["GenAI Assistant", "IBM Maximo"]


async def test_dashboard_counts_only_the_matching_lines(head, seller, seeded_db):
    ids = seeded_db
    await _two_line_opportunity(seller, ids)

    async def pipeline(**params) -> float:
        body = (await head.get(f"{API}/dashboards/pipeline", params={"close": "all", **params})).json()
        return body["in_view"]["value"]  # the header KPIs ignore the filters (decision 2026-11-24)

    assert await pipeline() == 100_000
    assert await pipeline(cls=_cls(ids, "INFRA")) == 40_000
    assert await pipeline(cls=_cls(ids, "GENAI", "OFFERING")) == 60_000
    # Several line-level values: only lines matching all of them.
    assert await pipeline(cls=[_cls(ids, 'INFRA'), _cls(ids, 'GENAI', 'OFFERING')]) == 0


async def test_bookings_and_targets_split_over_lines(head, seller, seeded_db):
    ids = seeded_db
    opp = await _two_line_opportunity(seller, ids)
    await win(seller, opp["id"], ids)
    for value, amount in (("DIGITAL", 100_000), ("INFRA", 100_000)):
        resp = await head.post(f"{API}/targets", json={
            "fy_id": str(ids["fy"]), "month": current_month(), "target_value": amount, "currency": "USD",
            "dimension": "classification", "classification_id": str(ids["cls:SBU"]), "value_id": str(ids[f"val:{value}"])})
        assert resp.status_code == 201, resp.text

    async def bookings(measure: str = "revenue") -> dict[str, float]:
        body = (await head.get(f"{API}/reports/classification-performance",
                               params={"classification_id": str(ids["cls:SBU"]), "measure": measure})).json()
        return {r["name"]: r["bookings"] for r in body["rows"]}

    async def achievement() -> dict[str, float]:
        body = (await head.get(f"{API}/targets", params={"fy_id": str(ids["fy"]), "limit": 200})).json()
        items = body["items"] if isinstance(body, dict) else body
        return {t["value_label"]: t["achievement_usd"] for t in items if t["dimension"] == "classification"}

    assert await bookings() == {"Digital": 60_000, "Infrastructure": 40_000}
    assert await achievement() == {"Digital": 60_000, "Infrastructure": 40_000}
    assert await bookings("sales") == {"Digital": 60_000, "Infrastructure": 40_000}
    # A closed record that kept a booked value different from its lines (Salesforce Amount): the Sales measure books
    # that value, split pro rata over the lines; the Revenue measure books the revenue rows, which are unchanged
    # (decision 2026-12-11).
    async with AsyncSessionLocal() as db:
        await db.execute(update(Opportunity).where(Opportunity.id == UUID(opp["id"])).values(estimated_value=200_000, estimated_value_usd=200_000))
        await db.commit()
    assert await bookings("sales") == {"Digital": 120_000, "Infrastructure": 80_000}
    assert await bookings() == {"Digital": 60_000, "Infrastructure": 40_000}
    assert await achievement() == {"Digital": 60_000, "Infrastructure": 40_000}  # Revenue targets
