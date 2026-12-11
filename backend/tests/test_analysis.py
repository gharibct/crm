"""Sales Insights, formerly Analysis Explorer (decision 2026-12-11): outputs, defaults, facets, line-level split, scope, target overlay,
records and saved views."""

from app.core.config import settings
from app.services import analysis, analysis_cache
from tests.helpers import API, create_lead, create_opportunity, current_month, line, lose, win

URL = f"{API}/analysis"


def _cls(ids, value: str, cls: str = "SBU") -> str:
    return f"{ids[f'cls:{cls}']}:{ids[f'val:{value}']}"


async def _world(seller, ids) -> dict:
    """Won 100,000 (two lines: Digital 60,000, Infrastructure 40,000), open 50,000, lost 30,000, and one lead."""
    won = await create_opportunity(seller, ids, name="Won deal", line_items=[
        line(ids, 60_000), line(ids, 40_000, sbu="INFRA", product="MAXIMO", description="Licences")])
    await win(seller, won["id"], ids)
    open_deal = await create_opportunity(seller, ids, name="Open deal", provisional_value=50_000)
    lost = await create_opportunity(seller, ids, name="Lost deal", provisional_value=30_000)
    await lose(seller, lost["id"], ids)
    await create_lead(seller, ids, name="A lead")
    return {"won": won, "open": open_deal, "lost": lost}


async def _summary(c, **params) -> dict:
    resp = await c.get(f"{URL}/summary", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _facet(body: dict, key: str) -> dict[str, float]:
    facet = next(f for f in body["facets"] if f["key"] == key)
    return {v["label"]: v["total"] for v in facet["values"]}


async def test_outputs_defaults_and_facets(head, seller, seeded_db):
    ids = seeded_db
    made = await _world(seller, ids)

    body = await _summary(head)  # Sales Value, Won, the current year
    assert body["total"] == 100_000 and body["deals"] == 1 and not body["is_count"]
    assert [q["quarter"] for q in body["quarters"]] == [1, 2, 3, 4]
    # The Outcome facet ignores its own filter: what each outcome would give.
    assert _facet(body, "outcome") == {"Won": 100_000, "Open": 50_000, "On hold": 0, "Lost": 30_000}
    assert _facet(body, "owner") == {"Seller": 100_000}
    # Every value is listed, never hidden; one with nothing under the other filters is unavailable (disabled).
    funnel = {v["label"]: v["available"] for v in next(f for f in body["facets"] if f["key"] == "funnel")["values"]}
    assert funnel["L0 · Won"] and not funnel["L3 · Pipeline"] and not funnel["L1 · Commit"]
    assert len(next(f for f in body["facets"] if f["key"] == "month")["values"]) == 12
    assert next(f for f in body["facets"] if f["key"] == f"cls:{ids['cls:SBU']}")["code"] == "SBU"
    assert all(v["active"] for v in next(f for f in body["facets"] if f["key"] == "owner")["values"])
    # Summary: Q1..Q4 per row and in total, adding up to the total.
    row = body["rows"][0]
    assert len(row["quarters"]) == 4 and sum(row["quarters"]) == row["total"]
    assert sum(body["quarter_totals"]) == body["total"]

    assert (await _summary(head, outcome="open"))["total"] == 50_000
    assert (await _summary(head, outcome=["won", "open", "lost"]))["total"] == 180_000
    assert (await _summary(head, output="sales_count", outcome=["won", "lost"]))["total"] == 2
    probability = made["open"]["probability"]
    assert (await _summary(head, output="weighted_pipeline", outcome="won"))["total"] == 50_000 * probability / 100
    assert (await _summary(head, output="revenue_value"))["total"] == 100_000

    # Leads have their own page (Lead Insights).
    assert (await head.get(f"{URL}/summary", params={"output": "lead_count"})).status_code == 422

    # Grouped by funnel code, in funnel order.
    by_funnel = await _summary(head, outcome=["won", "open", "lost"], group_by="funnel")
    assert [r["label"] for r in by_funnel["rows"]] == ["L0 · Won", "L3 · Pipeline", "Lost"]
    assert abs(sum(r["share"] for r in by_funnel["rows"]) - 100) < 0.5  # rounded to one decimal


async def test_line_level_classification_splits_the_value(head, seller, seeded_db):
    ids = seeded_db
    await _world(seller, ids)
    assert (await _summary(head, cls=_cls(ids, "INFRA")))["total"] == 40_000
    assert (await _summary(head, cls=[_cls(ids, "INFRA"), _cls(ids, "DIGITAL")]))["total"] == 100_000
    body = await _summary(head, group_by=f"cls:{ids['cls:SBU']}")
    assert {r["label"]: r["total"] for r in body["rows"]} == {"Digital": 60_000, "Infrastructure": 40_000}
    # Counted, the deal is in both values, so shares are not shown.
    counted = await _summary(head, output="sales_count", group_by=f"cls:{ids['cls:SBU']}")
    assert {r["label"]: r["total"] for r in counted["rows"]} == {"Digital": 1, "Infrastructure": 1}
    assert all(r["share"] is None for r in counted["rows"])


async def test_permission_and_scope(head, manager, manager2, seller, presales, seeded_db):
    ids = seeded_db
    await _world(seller, ids)
    # Every role has Sales Insights; each sees only what their visibility allows.
    assert (await _summary(seller))["total"] == 100_000  # their own deal
    assert (await _summary(manager))["total"] == 100_000  # seller reports to manager
    assert (await _summary(manager2))["total"] == 0  # another branch
    assert (await _summary(presales))["total"] == 0  # not a contributor on any deal
    assert (await presales.get(f"{URL}/records")).json()["total"] == 0
    # The people lists only hold people from visible records.
    assert set(_facet(await _summary(manager2, outcome=["won", "open", "lost"]), "owner")) == set()


async def test_target_overlay(head, manager2, seller, seeded_db):
    ids = seeded_db
    await _world(seller, ids)
    resp = await head.post(f"{API}/targets", json={
        "target_type": "sales", "fy_id": str(ids["fy"]), "month": current_month(), "target_value": 200_000,
        "currency": "USD", "dimension": "salesperson", "value_id": str(ids["seller"])})
    assert resp.status_code == 201, resp.text
    body = await _summary(head)
    assert body["has_targets"]
    row = body["rows"][0]
    assert row["label"] == "Seller" and row["target"] == 200_000 and row["achievement_pct"] == 50 and row["variance"] == -100_000
    # Revenue Value reads Revenue targets (none here); a non-target group or other outcomes have no overlay.
    assert (await _summary(head, output="revenue_value"))["rows"][0]["target"] is None
    assert not (await _summary(head, group_by="account"))["has_targets"]
    assert not (await _summary(head, outcome=["won", "open"]))["has_targets"]
    # Visibility: a salesperson sees their own target; organization-wide targets (region, geography, classification)
    # only for whole-organization viewers; nobody sees the target of a salesperson outside their branch.
    assert (await _summary(seller))["rows"][0]["target"] == 200_000
    assert not (await _summary(seller, group_by="region"))["has_targets"]
    assert (await _summary(head, group_by="region"))["has_targets"]
    assert (await _summary(manager2))["rows"] == []


async def test_records_follow_the_filters(head, seller, seeded_db):
    ids = seeded_db
    made = await _world(seller, ids)
    page = (await head.get(f"{URL}/records", params={"outcome": ["won", "open"]})).json()
    assert [(r["code"], r["amount"]) for r in page["items"]] == [(made["won"]["code"], 100_000), (made["open"]["code"], 50_000)]
    infra = (await head.get(f"{URL}/records", params={"cls": _cls(ids, "INFRA")})).json()
    assert infra["total"] == 1 and infra["items"][0]["amount"] == 40_000 and infra["items"][0]["value_usd"] == 100_000
    assert (await head.get(f"{URL}/records", params={"search": "zzz"})).json()["total"] == 0
    assert (await head.get(f"{URL}/records", params={"sort": "bogus"})).status_code == 422


async def test_saved_views_are_private(head, manager, seeded_db):
    body = {"name": "Won by SBU", "filters": {"output": "sales_value", "group_by": "owner", "outcome": ["won"]}}
    resp = await manager.post(f"{URL}/views", json=body)
    assert resp.status_code == 201, resp.text
    view = resp.json()
    dup = await manager.post(f"{URL}/views", json={**body, "name": "won by sbu"})
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "VIEW_EXISTS"
    # Another user neither lists nor touches it.
    assert (await head.get(f"{URL}/views")).json() == []
    assert (await head.patch(f"{URL}/views/{view['id']}", json={"name": "Mine"})).status_code == 404
    assert (await head.delete(f"{URL}/views/{view['id']}")).status_code == 404
    renamed = await manager.patch(f"{URL}/views/{view['id']}", json={"name": "Won deals"})
    assert renamed.status_code == 200 and renamed.json()["name"] == "Won deals"
    assert [v["name"] for v in (await manager.get(f"{URL}/views")).json()] == ["Won deals"]
    assert (await manager.delete(f"{URL}/views/{view['id']}")).status_code == 204
    assert (await manager.get(f"{URL}/views")).json() == []


async def test_inactive_is_one_filter_option(admin, head, seller, seeded_db):
    """Inactive values aren't listed; one "Inactive" option per group selects every record whose value is inactive
    (user decision 2026-12-11, like "Not set")."""
    ids = seeded_db
    await _world(seller, ids)
    resp = await admin.patch(f"{API}/sales-structure/values/{ids['val:DIGITAL']}", json={"is_active": False})
    assert resp.status_code == 200, resp.text
    key = f"cls:{ids['cls:SBU']}"
    body = await _summary(head)
    sbu = next(f for f in body["facets"] if f["key"] == key)["values"]
    assert "Digital" not in [v["label"] for v in sbu] and sbu[-1]["value"] == "inactive" and sbu[-1]["available"]
    assert all(v["value"] != "inactive" for v in next(f for f in body["facets"] if f["key"] == "quarter")["values"])
    only = await _summary(head, cls=f"{ids['cls:SBU']}:inactive")
    assert only["total"] == 60_000  # the Digital line of the won deal
    chosen = [v for v in next(f for f in only["facets"] if f["key"] == key)["values"] if v["selected"]]
    assert [v["label"] for v in chosen] == ["Inactive"]
    records = (await head.get(f"{URL}/records", params={"cls": f"{ids['cls:SBU']}:inactive"})).json()
    assert records["total"] == 1


async def test_cached_deals_are_reused_until_something_changes(head, manager2, seller, seeded_db, monkeypatch):
    """Sales Insights keeps what it loaded (summary and deals share it) until a change it depends on is saved."""
    ids = seeded_db
    made = await _world(seller, ids)
    loads = []
    real = analysis._deal_facts

    async def counting(*args):
        loads.append(1)
        return await real(*args)

    monkeypatch.setattr(analysis, "_deal_facts", counting)
    analysis_cache.clear()

    assert (await _summary(head))["total"] == 100_000
    assert (await head.get(f"{URL}/records")).json()["total"] == 1
    assert (await _summary(head, output="sales_count"))["total"] == 1  # same data as Sales Value
    assert (await _summary(head, outcome="open"))["total"] == 50_000  # filters work on the cached data
    assert len(loads) == 1
    # Another visibility never reads this one's data.
    assert (await _summary(manager2))["total"] == 0
    assert len(loads) == 2
    # Saving a lead changes nothing here; saving an opportunity shows at once.
    await create_lead(seller, ids, name="Another lead")
    await _summary(head)
    assert len(loads) == 2
    await win(seller, made["open"]["id"], ids)
    assert (await _summary(head))["total"] == 150_000
    assert len(loads) == 3


async def test_held_deals_are_their_own_funnel_row(head, seller, seeded_db):
    """A deal on hold leaves its funnel level for Hold (as the Funnel Matrix), so it is never counted under both."""
    ids = seeded_db
    made = await _world(seller, ids)
    funnel_of_open = (await _summary(head, outcome="open", group_by="funnel"))["rows"][0]["label"]
    assert funnel_of_open == "L3 · Pipeline"
    resp = await seller.post(f"{API}/opportunities/{made['open']['id']}/hold",
                             json={"reason_id": str(ids["HOLD_REASON:Other"]), "remarks": "x"})
    assert resp.status_code == 200, resp.text

    held = await _summary(head, outcome="hold", group_by="funnel")
    assert [(r["label"], r["total"]) for r in held["rows"]] == [("Hold", 50_000)]
    everything = await _summary(head, outcome=["won", "open", "hold", "lost"], group_by="funnel")
    assert [(r["label"], r["total"]) for r in everything["rows"]] == [
        ("L0 · Won", 100_000), ("Hold", 50_000), ("Lost", 30_000)]
    assert (await _summary(head, outcome="any", funnel="hold"))["total"] == 50_000  # Hold is a Funnel filter too
    assert (await _summary(head, outcome="any", funnel="L3"))["total"] == 0  # and no longer under L3
    assert next(v for v in next(f for f in everything["facets"] if f["key"] == "funnel")["values"]
                if v["value"] == "hold")["label"] == "Hold"


async def test_cache_can_be_switched_off(head, seller, seeded_db, monkeypatch):
    await _world(seller, seeded_db)
    monkeypatch.setattr(settings, "analysis_cache_minutes", 0)
    analysis_cache.clear()
    assert (await _summary(head))["total"] == 100_000
    assert not analysis_cache._entries


async def test_one_financial_year_and_removable_default_status(head, seller, seeded_db):
    """The financial year is mandatory and single; the default Deal status (Won) can be removed: outcome=any."""
    ids = seeded_db
    await _world(seller, ids)
    resp = await head.get(f"{URL}/summary", params={"fy": f"{ids['fy']},{ids['fy']}x"})
    assert resp.status_code == 422
    assert (await head.get(f"{URL}/summary", params={"fy": "none"})).status_code == 422
    body = await _summary(head, outcome="any")
    assert body["total"] == 180_000  # won + open + lost
    assert not any(v["selected"] for v in next(f for f in body["facets"] if f["key"] == "outcome")["values"])
    fy = next(f for f in body["facets"] if f["key"] == "fy")
    assert [v["selected"] for v in fy["values"]].count(True) == 1 and all(v["value"] != "none" for v in fy["values"])
