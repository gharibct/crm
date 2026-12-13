"""Lead Insights (decision 2026-12-11): the number of leads by created date, with the filters Financial year, Quarter,
Month, Lead status (default Open), Lead type, Lead source and Salesperson, the leads behind them, scope, caching and
saved views."""

from tests.helpers import API, convert, create_lead, create_opportunity

URL = f"{API}/lead-analysis"
ANALYSIS_URL = f"{API}/analysis"


async def _world(seller, ids) -> dict:
    """Three leads: A (Website, Green Field), B (Referral, Existing Account), C (Website, Green Field, converted)."""
    a = await create_lead(seller, ids, name="Lead A", lead_source_id=str(ids["LEAD_SOURCE:Website"]),
                          lead_type_id=str(ids["LEAD_TYPE:Green Field Lead"]))
    b = await create_lead(seller, ids, name="Lead B", lead_source_id=str(ids["LEAD_SOURCE:Referral"]),
                          lead_type_id=str(ids["LEAD_TYPE:Existing Account New Lead"]))
    c = await create_lead(seller, ids, name="Lead C", lead_source_id=str(ids["LEAD_SOURCE:Website"]),
                          lead_type_id=str(ids["LEAD_TYPE:Green Field Lead"]), bant_need="Automate customer service")
    return {"a": a, "b": b, "c": c}


async def _convert(seller, lead: dict, ids) -> None:
    resp = await convert(seller, lead["id"], ids)
    assert resp.status_code == 200, resp.text


async def _summary(c, **params) -> dict:
    resp = await c.get(f"{URL}/summary", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _facet(body: dict, key: str) -> dict[str, float]:
    return {v["label"]: v["total"] for v in next(f for f in body["facets"] if f["key"] == key)["values"]}


async def test_counts_default_to_open_leads_and_every_filter_is_listed(head, seller, seeded_db):
    ids = seeded_db
    made = await _world(seller, ids)
    await _convert(seller, made["c"], ids)

    body = await _summary(head)  # the current year, Open
    assert body["total"] == 2
    assert [f["key"] for f in body["facets"]] == ["fy", "quarter", "month", "status", "lead_type", "lead_source", "owner"]
    # Lead status ignores its own filter: what each status would give.
    assert _facet(body, "status") == {"Open": 2, "Converted": 1, "Disqualified": 0}
    assert [q["quarter"] for q in body["quarters"]] == [1, 2, 3, 4] and sum(q["total"] for q in body["quarters"]) == 2
    assert len(next(f for f in body["facets"] if f["key"] == "month")["values"]) == 12
    selected = {f["key"]: [v["label"] for v in f["values"] if v["selected"]] for f in body["facets"]}
    assert selected["status"] == ["Open"] and len(selected["fy"]) == 1 and selected["quarter"] == []

    assert (await _summary(head, status="any"))["total"] == 3  # the default removed: every status
    assert (await _summary(head, status="converted"))["total"] == 1
    assert (await _summary(head, lead_source=str(ids["LEAD_SOURCE:Website"])))["total"] == 1  # open Website leads
    assert (await _summary(head, status="any", lead_type=str(ids["LEAD_TYPE:Green Field Lead"])))["total"] == 2
    assert (await _summary(head, status="any", owner=str(ids["seller"])))["total"] == 3
    # Every value is listed; one with nothing under the other filters is unavailable.
    sources = {v["label"]: v["available"] for v in next(f for f in body["facets"] if f["key"] == "lead_source")["values"]}
    assert sources["Website"] and sources["Referral"]
    assert (await _summary(head, lead_type=str(ids["LEAD_TYPE:Green Field Lead"])))["facets"][5]["values"]  # still listed


async def test_summary_by_a_group_has_quarters_and_share(head, seller, seeded_db):
    ids = seeded_db
    made = await _world(seller, ids)
    await _convert(seller, made["c"], ids)

    body = await _summary(head, status="any", group_by="lead_source")
    assert {r["label"]: r["total"] for r in body["rows"]} == {"Website": 2, "Referral": 1}
    assert abs(sum(r["share"] for r in body["rows"]) - 100) < 0.2
    assert all(len(r["quarters"]) == 4 and sum(r["quarters"]) == r["total"] for r in body["rows"])
    assert sum(body["quarter_totals"]) == body["total"] == 3
    by_status = await _summary(head, status="any", group_by="status")
    assert [r["label"] for r in by_status["rows"]] == ["Open", "Converted"]  # in lifecycle order
    assert (await _summary(head, group_by="owner"))["rows"][0]["label"] == "Seller"
    assert (await head.get(f"{URL}/summary", params={"group_by": "bogus"})).status_code == 422
    assert (await head.get(f"{URL}/summary", params={"group_by": "geography"})).status_code == 422


async def test_one_financial_year_is_mandatory_and_single(head, seller, seeded_db):
    ids = seeded_db
    await _world(seller, ids)
    assert (await head.get(f"{URL}/summary", params={"fy": f"{ids['fy']},{ids['fy']}x"})).status_code == 422
    assert (await head.get(f"{URL}/summary", params={"fy": "none"})).status_code == 422
    body = await _summary(head, fy=str(ids["fy"]))
    assert body["total"] == 3
    assert all(v["value"] != "none" for v in next(f for f in body["facets"] if f["key"] == "fy")["values"])


async def test_records_follow_the_filters(head, seller, seeded_db):
    ids = seeded_db
    made = await _world(seller, ids)
    await _convert(seller, made["c"], ids)
    page = (await head.get(f"{URL}/records")).json()
    assert page["total"] == 2 and {r["name"] for r in page["items"]} == {"Lead A", "Lead B"}
    row = next(r for r in page["items"] if r["name"] == "Lead A")
    assert (row["lead_source"], row["lead_type"], row["status"], row["owner"]) == ("Website", "Green Field Lead", "Open", "Seller")
    converted = (await head.get(f"{URL}/records", params={"status": "converted"})).json()["items"][0]
    assert converted["name"] == "Lead C" and converted["converted_opportunity_id"] and converted["stage"]
    assert (await head.get(f"{URL}/records", params={"status": "any", "search": "lead b"})).json()["total"] == 1
    assert (await head.get(f"{URL}/records", params={"search": "zzz"})).json()["total"] == 0
    by_name = (await head.get(f"{URL}/records", params={"status": "any", "sort": "name"})).json()["items"]
    assert [r["name"] for r in by_name] == ["Lead A", "Lead B", "Lead C"]
    assert (await head.get(f"{URL}/records", params={"sort": "bogus"})).status_code == 422


async def test_facet_search_narrows_a_long_list(head, seller, seeded_db):
    await _world(seller, seeded_db)
    found = (await head.get(f"{URL}/facet", params={"key": "owner", "search": "sell"})).json()
    assert [v["label"] for v in found["values"]] == ["Seller"]
    assert (await head.get(f"{URL}/facet", params={"key": "owner", "search": "zzz"})).json()["values"] == []
    assert (await head.get(f"{URL}/facet", params={"key": "nope", "search": "x"})).status_code == 422


async def test_permission_and_scope(head, manager, manager2, seller, presales, seeded_db):
    await _world(seller, seeded_db)
    assert (await _summary(seller))["total"] == 3  # their own leads
    assert (await _summary(manager))["total"] == 3  # seller reports to manager
    assert (await _summary(manager2))["total"] == 0  # another branch
    assert (await _summary(presales))["total"] == 0  # not the owner of any lead
    assert (await presales.get(f"{URL}/records")).json()["total"] == 0
    assert set(_facet(await _summary(manager2, status="any"), "owner")) == set()  # people come from visible leads only


async def test_cached_leads_are_reused_until_a_lead_changes(head, manager2, seller, seeded_db, monkeypatch):
    """Leads are loaded once per visibility and shared by the summary and the grid; saving a lead (or an account, user,
    ...) loads them again, saving an opportunity does not touch them (and the other way round)."""
    from app.services import analysis_cache, lead_analysis

    ids = seeded_db
    await _world(seller, ids)
    loads = []
    real = lead_analysis._load

    async def counting(*args):
        loads.append(1)
        return await real(*args)

    monkeypatch.setattr(lead_analysis, "_load", counting)
    analysis_cache.clear()

    assert (await _summary(head))["total"] == 3
    assert (await head.get(f"{URL}/records")).json()["total"] == 3
    assert (await _summary(head, group_by="lead_source", status="any"))["total"] == 3
    assert len(loads) == 1
    assert (await _summary(manager2))["total"] == 0  # another visibility never reads this one's data
    assert len(loads) == 2
    await create_opportunity(seller, ids, name="A deal")  # opportunities are another data set
    await _summary(head)
    assert len(loads) == 2
    await create_lead(seller, ids, name="Lead D")  # a saved lead shows at once
    assert (await _summary(head))["total"] == 4
    assert len(loads) == 3
    # ...and Sales Insights keeps its deals when a lead is saved.
    assert (await head.get(f"{ANALYSIS_URL}/summary", params={"outcome": "any"})).status_code == 200
    sales_entries = [e for e in analysis_cache._entries if e[0] == analysis_cache.DEALS]
    await create_lead(seller, ids, name="Lead E")
    assert [e for e in analysis_cache._entries if e[0] == analysis_cache.DEALS] == sales_entries


async def test_saved_views_are_private_and_apart_from_sales_insights(head, manager, seeded_db):
    body = {"name": "Website leads", "filters": {"group_by": "lead_source", "status": "any"}}
    resp = await manager.post(f"{URL}/views", json=body)
    assert resp.status_code == 201, resp.text
    view = resp.json()
    assert (await manager.post(f"{URL}/views", json={**body, "name": "WEBSITE leads"})).status_code == 409
    # The same name is free on Sales Insights, whose own list stays separate.
    assert (await manager.post(f"{ANALYSIS_URL}/views", json=body)).status_code == 201
    assert [v["name"] for v in (await manager.get(f"{URL}/views")).json()] == ["Website leads"]
    sales = (await manager.get(f"{ANALYSIS_URL}/views")).json()
    assert len(sales) == 1 and sales[0]["id"] != view["id"]
    # Another user neither lists nor touches it; Sales Insights can't reach it by id either.
    assert (await head.get(f"{URL}/views")).json() == []
    assert (await head.delete(f"{URL}/views/{view['id']}")).status_code == 404
    assert (await manager.delete(f"{ANALYSIS_URL}/views/{view['id']}")).status_code == 404
    assert (await manager.patch(f"{URL}/views/{view['id']}", json={"name": "Renamed"})).json()["name"] == "Renamed"
    assert (await manager.delete(f"{URL}/views/{view['id']}")).status_code == 204
