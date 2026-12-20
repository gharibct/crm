"""Sales Pipeline & Forecast and Sales Performance dashboards, and the predefined
report catalogue: eligibility rules, KPIs, N/A handling, applicable targets, scope,
drill-down queries and Excel export."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.opportunity import Opportunity

from tests.helpers import (
    API,
    convert,
    create_lead,
    create_opportunity,
    current_month,
    current_quarter,
    first_month,
    lose,
    move,
    move_lead,
    unschedule,
    win,
)


def _kpis(body) -> dict:
    return {k["key"]: k["value"] for k in body["kpis"]}


def _kpis_drill(body, key: str = "open") -> dict:
    return next(k["drill"] for k in body["kpis"] if k["key"] == key)


async def test_pipeline_eligibility_and_kpis(seller, seeded_db):
    in_q = date.today().isoformat()
    await create_opportunity(seller, seeded_db, provisional_value=100_000, expected_close_date=in_q)  # 20%
    await unschedule(seller, await create_opportunity(seller, seeded_db, provisional_value=50_000))  # not scheduled: pipeline, not forecast
    held = await create_opportunity(seller, seeded_db, provisional_value=1_000_000)
    await seller.post(f"{API}/opportunities/{held['id']}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Other"]), "remarks": "x"})
    await create_lead(seller, seeded_db, provisional_value=9_000_000)  # leads: never pipeline
    won = await create_opportunity(seller, seeded_db, provisional_value=300_000)
    await win(seller, won["id"], seeded_db)

    body = (await seller.get(f"{API}/dashboards/pipeline", params={"close": "all"})).json()
    assert body["reporting_currency"] == "USD"
    k = _kpis(body)
    assert k["open"] == 2 and k["pipeline"] == 150_000 and k["weighted"] == 30_000
    assert k["forecast"] == 20_000 and k["over90"] == 0
    assert body["no_close_date"]["count"] == 1
    stage = next(b for b in body["funnel"] if b["label"] == "Opportunity Identification")
    assert stage["count"] == 2 and stage["drill"]["sub_stage_id"] == str(seeded_db["stage:Opportunity Identification"])
    assert stage["probability"] == 20 and stage["funnel_code"] == "L3"
    assert {b["key"]: b["count"] for b in body["funnel_codes"]} == {"L3": 2, "L2": 0, "L1": 0}
    assert {b["key"]: b["count"] for b in body["closed"]} == {"won": 1, "lost": 0}
    assert sum(b["count"] for b in body["ageing"]) == 2
    quarter = body["quarters"][current_quarter() - 1]
    assert quarter["is_current"] and quarter["weighted"] == 20_000 and quarter["won"] == 300_000
    assert quarter["pipeline"] == 100_000 and quarter["drill"]["revenue_period"].endswith(f"|Q{current_quarter()}")
    # No quarter chosen: Target & forecast covers the whole financial year (decision 2026-12-02).
    hero = body["hero"]
    assert hero["span"] == "year" and hero["key"] == str(seeded_db["fy"]) and hero["target"] is None
    assert hero["won"] == 300_000 and hero["weighted"] == 20_000 and hero["coverage"] is None
    one_q = (await seller.get(f"{API}/dashboards/pipeline", params={"quarter": current_quarter()})).json()["hero"]
    assert one_q["span"] == "quarter" and one_q["key"] == quarter["key"]
    assert k["avg_deal"] == 75_000 and k["largest"] == 100_000
    assert body["no_close_date"]["count"] == 1 and body["attention_count"] == 0


async def test_pipeline_forecast_categories_target_and_attention(head, seller, seeded_db):
    close = date.today().isoformat()
    await create_opportunity(seller, seeded_db, stage="Commercial Negotiation", provisional_value=200_000,
                             expected_close_date=close)  # L1 -> Commit
    await create_opportunity(seller, seeded_db, stage="Proposal Preparation", provisional_value=100_000,
                             expected_close_date=close)  # L2 -> Best case
    late = await create_opportunity(seller, seeded_db, provisional_value=40_000,
                                    expected_close_date=(date.today() - timedelta(days=3)).isoformat())
    won = await create_opportunity(seller, seeded_db, provisional_value=150_000)
    await win(seller, won["id"], seeded_db)
    resp = await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "month": current_month(),
                                                   "dimension": "salesperson", "value_id": str(seeded_db["seller"]),
                                                   "target_value": 500_000})
    assert resp.status_code in (200, 201), resp.text

    # No geography / region targets: the company target rolls up the salesperson targets.
    assert (await head.get(f"{API}/dashboards/pipeline")).json()["hero"]["target"] == 500_000
    body = (await head.get(f"{API}/dashboards/pipeline", params={"owner_id": str(seeded_db["seller"])})).json()
    hero = body["hero"]
    assert hero["commit"] == 200_000 and hero["best_case"] == 100_000 and hero["won"] == 150_000
    assert hero["forecast"] == 350_000 and hero["target"] == 500_000 and hero["gap"] == 150_000
    open_in_q = 300_000 + (40_000 if hero["start"] <= late["expected_close_date"] else 0)
    assert hero["coverage"] == open_in_q / 350_000
    assert body["attention_count"] == 1 and body["attention"][0]["id"] == late["id"]
    assert body["attention"][0]["overdue_days"] == 3
    assert _kpis(body)["past_due"] == 1


async def test_pipeline_opportunity_list(head, seller, seller2, seeded_db):
    big = await create_opportunity(seller, seeded_db, provisional_value=300_000, expected_close_date=(date.today() + timedelta(days=400)).isoformat())
    soon = await create_opportunity(seller, seeded_db, stage="Commercial Negotiation", provisional_value=100_000,
                                    expected_close_date=date.today().isoformat())
    await create_opportunity(seller, seeded_db, provisional_value=50_000, expected_close_date=(date.today() + timedelta(days=400)).isoformat())
    url = f"{API}/dashboards/pipeline/opportunities"

    page = (await head.get(url, params={"limit": 2, "close": "all"})).json()
    assert page["total"] == 3 and [r["id"] for r in page["items"]] == [big["id"], soon["id"]]
    assert page["items"][1]["forecast_category"] == "Commit" and page["items"][1]["probability"] == 75
    assert (await head.get(url, params={"sort": "close", "close": "all"})).json()["items"][0]["id"] == soon["id"]
    by_stage = (await head.get(url, params={"sub_stage_id": str(seeded_db["stage:Commercial Negotiation"])})).json()
    assert [r["id"] for r in by_stage["items"]] == [soon["id"]]
    assert (await head.get(url, params={"attention": "true"})).json()["total"] == 0
    assert (await head.get(url, params={"ageing": "0-30", "close": "all"})).json()["total"] == 3
    in_quarter = (await head.get(url, params={"quarter": current_quarter()})).json()
    assert [r["id"] for r in in_quarter["items"]] == [soon["id"]]
    assert (await head.get(url, params={"sort": "nope"})).status_code == 422
    assert (await seller2.get(url)).json()["total"] == 0  # scope


async def test_pipeline_mix_geography_and_category_filter(head, seller, seeded_db):
    close = date.today().isoformat()
    commit = await create_opportunity(seller, seeded_db, stage="Commercial Negotiation", provisional_value=200_000,
                                      expected_close_date=close)
    await create_opportunity(seller, seeded_db, stage="Proposal Preparation", provisional_value=100_000,
                             expected_close_date=close)
    await create_opportunity(seller, seeded_db, provisional_value=50_000,
                             expected_close_date=(date.today() + timedelta(days=800)).isoformat())
    await unschedule(seller, await create_opportunity(seller, seeded_db, provisional_value=25_000))  # not scheduled
    url = f"{API}/dashboards/pipeline"

    body = (await head.get(url, params={"close": "all"})).json()
    mix = {b["key"]: (b["funnel_code"], b["count"], b["value"]) for b in body["by_category"]}
    assert mix == {"Commit": ("L1", 1, 200_000), "Best case": ("L2", 1, 100_000), "Pipeline": ("L3", 2, 75_000)}
    assert next(b for b in body["by_category"] if b["key"] == "Commit")["drill"]["funnel_code"] == "L1"
    assert sum(b["count"] for b in body["by_geography"]) == 4
    assert body["outside_fy"]["count"] == 1 and body["no_close_date"]["count"] == 1

    # The category filter narrows open pipeline only; bookings and targets are unaffected.
    only_commit = (await head.get(url, params={"category": "Commit", "close": "all"})).json()
    assert only_commit["in_view"]["count"] == 1 and only_commit["in_view"]["value"] == 200_000
    assert _kpis(only_commit)["open"] == 4  # the header sits above the filter row: no filter applies
    assert only_commit["list_drill"]["funnel_code"] == "L1"
    two = (await head.get(url, params=[("category", "Commit"), ("category", "Pipeline"), ("close", "all")])).json()
    assert two["in_view"]["count"] == 3 and "funnel_code" not in two["list_drill"]
    assert (await head.get(url, params={"category": "Nope"})).status_code == 422

    opps = f"{API}/dashboards/pipeline/opportunities"
    assert [r["id"] for r in (await head.get(opps, params={"funnel_code": "L1"})).json()["items"]] == [commit["id"]]
    assert (await head.get(opps, params={"category": "Best case"})).json()["total"] == 1
    assert [r["value"] for r in (await head.get(opps, params={"sort": "weighted"})).json()["items"]][0] == 200_000
    assert (await head.get(opps, params={"sort": "name"})).status_code == 200


async def test_pipeline_follows_scope_and_filters(seller, seller2, head, seeded_db):
    await unschedule(seller, await create_opportunity(seller, seeded_db, provisional_value=100_000))
    assert _kpis((await seller2.get(f"{API}/dashboards/pipeline", params={"close": "all"})).json())["open"] == 0
    assert _kpis((await head.get(f"{API}/dashboards/pipeline", params={"close": "all"})).json())["open"] == 1
    filtered = (await head.get(f"{API}/dashboards/pipeline", params={"manager_id": str(seeded_db["manager2"]), "close": "all"})).json()
    assert filtered["in_view"]["count"] == 0 and _kpis(filtered)["open"] == 1
    # By sales owner follows the Owner filter like the rest of Pipeline now (decision 2026-12-02).
    other = (await head.get(f"{API}/dashboards/pipeline", params={"owner_id": str(seeded_db["seller2"]), "close": "all"})).json()
    assert other["in_view"]["count"] == 0 and other["by_owner"] == []
    mine = (await head.get(f"{API}/dashboards/pipeline", params={"owner_id": str(seeded_db["seller"]), "close": "all"})).json()
    assert [(b["key"], b["count"]) for b in mine["by_owner"]] == [(str(seeded_db["seller"]), 1)]
    assert mine["by_owner"][0]["drill"]["owner_id"] == str(seeded_db["seller"])
    # The record has no revenue rows: the year and its quarters don't cover it, "Not scheduled" does.
    in_quarter = (await head.get(f"{API}/dashboards/pipeline", params={"quarter": current_quarter()})).json()
    assert in_quarter["in_view"]["count"] == 0 and _kpis(in_quarter)["open"] == 1 and in_quarter["list_drill"]["revenue_period"].endswith(f"|Q{current_quarter()}")
    quarter_deals = await head.get(f"{API}/dashboards/pipeline/opportunities", params={"quarter": current_quarter()})
    assert quarter_deals.json()["total"] == 0


async def test_pipeline_follows_the_close_period(head, seller, seeded_db):
    """Decision 2026-11-24: everything below the filter row follows it. The Fiscal year list adds Older (before the
    earliest year), Not set and All dates, as on the Sales Initiatives list."""
    today = date.today()
    this_year = await create_opportunity(seller, seeded_db, provisional_value=100_000, expected_close_date=today.isoformat())
    undated = await unschedule(seller, await create_opportunity(seller, seeded_db, provisional_value=50_000))
    ancient = await create_opportunity(seller, seeded_db, provisional_value=20_000,
                                       expected_close_date=today.replace(year=today.year - 30).isoformat())
    url, opps = f"{API}/dashboards/pipeline", f"{API}/dashboards/pipeline/opportunities"

    async def check(params: dict, expected: dict, drill: dict) -> None:
        body = (await head.get(url, params=params)).json()
        assert body["in_view"]["count"] == len(expected) and body["in_view"]["value"] == sum(expected.values())
        # The header KPIs sit above the filter row: always every open deal, whatever the close choice.
        assert _kpis(body)["open"] == 3 and _kpis(body)["pipeline"] == 170_000 and "revenue_period" not in _kpis_drill(body)
        assert sum(b["count"] for b in body["by_category"]) == len(expected)
        assert sum(b["count"] for b in body["ageing"]) == sum(b["count"] for b in body["by_owner"]) == len(expected)
        assert {k: v for k, v in body["list_drill"].items() if k in ("revenue_period", "not_scheduled")} == drill
        assert {r["id"] for r in (await head.get(opps, params=params)).json()["items"]} == set(expected)
        # Target & forecast still shows the year, whatever the close choice.
        assert body["quarters"][current_quarter() - 1]["pipeline"] == 100_000

    fy = str(seeded_db["fy"])
    await check({}, {this_year["id"]: 100_000}, {"revenue_period": fy})
    await check({"close": "none"}, {undated["id"]: 50_000}, {"not_scheduled": "true"})
    await check({"close": "older"}, {ancient["id"]: 20_000}, {"revenue_period": f"before:{fy}"})
    await check({"close": "all"}, {this_year["id"]: 100_000, undated["id"]: 50_000, ancient["id"]: 20_000}, {})
    assert (await head.get(url, params={"close": "nope"})).status_code == 422
    assert (await head.get(url, params={"close": "none"})).json()["close_label"] == "not scheduled (no revenue rows)"


async def test_performance_kpis_and_na(head, seller, seeded_db):
    empty = _kpis((await head.get(f"{API}/dashboards/performance")).json())
    assert empty["booked"] == 0 and empty["win_rate"] is None and empty["avg_deal"] is None
    assert empty["target"] is None and empty["achievement"] is None  # no target for "no filter"

    w1 = await create_opportunity(seller, seeded_db, provisional_value=100_000)
    w2 = await create_opportunity(seller, seeded_db, provisional_value=300_000)
    l1 = await create_opportunity(seller, seeded_db, provisional_value=50_000)
    for si in (w1, w2):
        await win(seller, si["id"], seeded_db)
    await lose(seller, l1["id"], seeded_db)
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "month": current_month(),
                                            "dimension": "salesperson", "value_id": str(seeded_db["seller"]),
                                            "target_value": 800_000})

    body = (await head.get(f"{API}/dashboards/performance")).json()
    k = _kpis(body)
    assert k["booked"] == 400_000 and k["won"] == 2 and k["lost"] == 1
    assert k["win_rate"] == 66.7 and k["avg_deal"] == 200_000
    assert k["target"] == 800_000 and body["target_basis"] == "company"  # rolled up from the salesperson target
    person = (await head.get(f"{API}/dashboards/performance", params={"owner_id": str(seeded_db["seller"])})).json()
    pk = _kpis(person)
    assert pk["target"] == 800_000 and pk["achievement"] == 50.0 and pk["variance"] == -400_000
    q = person["quarterly"][current_quarter() - 1]
    assert q["value"] == 400_000 and q["target"] == 800_000
    assert person["by_salesperson"][0]["target"] == 800_000
    assert body["loss_reasons"][0]["label"] == "No budget" and body["loss_reasons"][0]["drill"]["state"] == "lost"
    assert k["lost_value"] == 50_000 and k["largest_win"] == 300_000 and k["win_rate_value"] == round(400 / 450 * 100, 1)
    assert q["is_current"] and body["quarterly"][current_quarter() - 1]["is_current"]
    assert 0 < body["elapsed_pct"] <= 100
    assert pk["target"] and 0 < person["expected_to_date"] <= 800_000
    assert len(body["previous_quarterly"]) in (0, 4)
    branch = next(t for t in body["by_manager"] if t["booked"])
    assert branch["won"] == 2 and branch["lost"] == 1 and branch["win_rate"] == 66.7 and branch["sub"] == "2 people"
    seller_row = body["by_salesperson"][0]
    assert seller_row["key"] == str(seeded_db["seller"]) and seller_row["booked"] == 400_000


async def test_performance_lists_target_only_rows(head, seeded_db):
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "month": current_month(),
                                            "dimension": "salesperson", "value_id": str(seeded_db["seller2"]),
                                            "target_value": 90_000})
    body = (await head.get(f"{API}/dashboards/performance")).json()
    row = next(t for t in body["by_salesperson"] if t["key"] == str(seeded_db["seller2"]))
    assert row["target"] == 90_000 and row["booked"] == 0 and row["win_rate"] is None
    # Geography targets are independent: the geography filter shows that geography's own target.
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "month": current_month(),
                                            "dimension": "geography", "value_id": str(seeded_db["geo:ME"]),
                                            "target_value": 400_000})
    geo = (await head.get(f"{API}/dashboards/performance", params={"geography_id": str(seeded_db["geo:ME"])})).json()
    assert {k["key"]: k["value"] for k in geo["kpis"]}["target"] == 400_000
    # By reporting manager: each direct reportee's branch rolls up its salesperson targets (seller2 -> manager2).
    by_manager = {t["label"]: t["target"] for t in body["by_manager"]}
    assert by_manager["Manager2"] == 90_000 and by_manager["Manager"] is None


async def test_unfiltered_target_is_sum_of_geography_targets_for_oversight(head, seller, manager, seeded_db):
    q = current_quarter()

    async def target(dimension: str, value: str, amount: int) -> None:
        resp = await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "month": first_month(q), "dimension": dimension,
                                                       "value_id": str(seeded_db[value]), "target_value": amount})
        assert resp.status_code in (200, 201), resp.text

    await target("geography", "geo:ME", 400_000)
    await target("geography", "geo:IN", 600_000)
    # Regions, salespeople and classifications overlap the geographies: never added in.
    await target("region", "reg:UAE", 250_000)
    await target("salesperson", "seller", 90_000)
    won = await create_opportunity(seller, seeded_db, provisional_value=200_000)
    await win(seller, won["id"], seeded_db)

    body = (await head.get(f"{API}/dashboards/performance")).json()
    k = _kpis(body)
    assert k["target"] == 1_000_000 and k["achievement"] == 20.0 and k["variance"] == -800_000
    assert body["quarterly"][q - 1]["target"] == 1_000_000 and "sum of the geography targets" in body["target_note"]
    assert (await head.get(f"{API}/dashboards/pipeline")).json()["quarters"][q - 1]["target"] == 1_000_000
    # A single geography still shows only its own target.
    me = _kpis((await head.get(f"{API}/dashboards/performance", params={"geography_id": str(seeded_db["geo:ME"])})).json())
    assert me["target"] == 400_000
    # Non-oversight roles never get the company total: their view rolls up their own people's targets.
    for client in (seller, manager):
        body = (await client.get(f"{API}/dashboards/performance")).json()
        assert _kpis(body)["target"] == 90_000 and body["target_basis"] == "people"


async def _target(head, ids, dimension: str, value: str, amount: int, quarter: int | None = None) -> None:
    resp = await head.post(f"{API}/targets", json={"fy_id": str(ids["fy"]), "month": first_month(quarter) if quarter else current_month(),
                                                   "dimension": dimension, "value_id": str(ids[value]),
                                                   "target_value": amount})
    assert resp.status_code in (200, 201), resp.text


async def test_manager_target_rolls_up_branch_targets(head, manager, seller, seller2, seeded_db):
    await _target(head, seeded_db, "salesperson", "seller", 300_000)
    await _target(head, seeded_db, "salesperson", "seller2", 200_000)
    won = await create_opportunity(seller, seeded_db, provisional_value=150_000)
    await win(seller, won["id"], seeded_db)

    body = (await head.get(f"{API}/dashboards/performance", params={"manager_id": str(seeded_db["manager"])})).json()
    k = _kpis(body)
    assert body["target_basis"] == "manager" and "reporting to them" in body["target_note"]
    assert k["target"] == 300_000 and k["achievement"] == 50.0 and k["variance"] == -150_000
    assert body["quarterly"][current_quarter() - 1]["target"] == 300_000
    # The By reporting manager tab lists every direct reportee's branch with its rolled-up target.
    rows = {t["label"]: t for t in (await head.get(f"{API}/dashboards/performance")).json()["by_manager"]}
    assert rows["Manager"]["target"] == 300_000 and rows["Manager"]["booked"] == 150_000
    assert rows["Manager2"]["target"] == 200_000 and rows["Manager2"]["booked"] == 0
    # A salesperson selected: only the branch they roll up into, on both tabs (decision 2026-12-02).
    one = (await head.get(f"{API}/dashboards/performance", params={"owner_id": str(seeded_db["seller"])})).json()
    assert [t["label"] for t in one["by_manager"]] == ["Manager"]
    assert [t["key"] for t in one["by_salesperson"]] == [str(seeded_db["seller"])]
    # The Pipeline dashboard uses the same target.
    pipe = (await head.get(f"{API}/dashboards/pipeline", params={"manager_id": str(seeded_db["manager"])})).json()
    assert pipe["hero"]["target"] == 300_000 and pipe["target_basis"] == "manager"
    # A manager's unfiltered view = their reporting branch (plus themselves), never seller2.
    assert _kpis((await manager.get(f"{API}/dashboards/performance")).json())["target"] == 300_000
    # A salesperson's unfiltered view = their own target only.
    assert _kpis((await seller2.get(f"{API}/dashboards/performance")).json())["target"] == 200_000


async def test_geography_and_company_roll_up_through_regions(head, seller, seeded_db):
    await _target(head, seeded_db, "region", "reg:UAE", 250_000)
    await _target(head, seeded_db, "region", "reg:OMAN", 150_000)
    await _target(head, seeded_db, "region", "reg:SOUTH", 100_000)
    await _target(head, seeded_db, "salesperson", "seller", 70_000)  # overlaps the regions: never added in
    me = (await head.get(f"{API}/dashboards/performance", params={"geography_id": str(seeded_db["geo:ME"])})).json()
    assert _kpis(me)["target"] == 400_000 and me["target_basis"] == "geography" and "regions" in me["target_note"]
    company = (await head.get(f"{API}/dashboards/performance")).json()
    assert _kpis(company)["target"] == 500_000 and "region targets" in company["target_note"]
    # A geography target, once defined, wins over its regions.
    await _target(head, seeded_db, "geography", "geo:ME", 450_000)
    me = (await head.get(f"{API}/dashboards/performance", params={"geography_id": str(seeded_db["geo:ME"])})).json()
    assert _kpis(me)["target"] == 450_000 and me["target_basis"] == "exact"


async def test_combined_filters_follow_the_most_specific_person_filter(head, seller, seeded_db):
    await _target(head, seeded_db, "salesperson", "seller", 300_000)
    params = {"manager_id": str(seeded_db["manager"]), "geography_id": str(seeded_db["geo:ME"])}
    body = (await head.get(f"{API}/dashboards/performance", params=params)).json()
    assert _kpis(body)["target"] == 300_000 and body["target_basis"] == "manager"
    assert "narrow the bookings only" in body["target_note"]


async def test_no_target_anywhere_stays_empty_not_zero(head, seeded_db):
    body = (await head.get(f"{API}/dashboards/performance")).json()
    k = _kpis(body)
    assert body["target_basis"] == "none" and k["target"] is None and k["achievement"] is None
    assert body["expected_to_date"] is None


async def test_pace_sums_each_quarter_target_times_its_elapsed_share(head, seeded_db):
    q = current_quarter()
    await _target(head, seeded_db, "salesperson", "seller", 400_000, quarter=q)
    if q > 1:
        await _target(head, seeded_db, "salesperson", "seller", 100_000, quarter=q - 1)  # fully elapsed
    if q < 4:
        await _target(head, seeded_db, "salesperson", "seller", 900_000, quarter=q + 1)  # not started
    body = (await head.get(f"{API}/dashboards/performance")).json()
    quarter = body["quarterly"][q - 1]
    start, end = date.fromisoformat(quarter["start"]), date.fromisoformat(quarter["end"])
    share = ((date.today() - start).days + 1) / ((end - start).days + 1)
    expected = 400_000 * share + (100_000 if q > 1 else 0)
    assert body["expected_to_date"] == pytest.approx(expected)
    # A single quarter: that quarter's target x its elapsed share.
    one = (await head.get(f"{API}/dashboards/performance", params={"quarter": q})).json()
    assert one["expected_to_date"] == pytest.approx(400_000 * share)


async def test_performance_closed_list(head, seller, seller2, seeded_db):
    w = await create_opportunity(seller, seeded_db, provisional_value=100_000)
    lo = await create_opportunity(seller, seeded_db, provisional_value=50_000)
    await win(seller, w["id"], seeded_db)
    await lose(seller, lo["id"], seeded_db)
    await create_opportunity(seller, seeded_db)  # open: never listed
    url = f"{API}/dashboards/performance/closed"

    page = (await head.get(url)).json()
    assert page["total"] == 2 and {r["outcome"] for r in page["items"]} == {"won", "lost"}
    lost = (await head.get(url, params={"outcome": "lost"})).json()["items"]
    assert [r["id"] for r in lost] == [lo["id"]] and lost[0]["loss_reason"] == "No budget"
    by_reason = (await head.get(url, params={"loss_reason_id": str(seeded_db["LOSS_REASON:No budget"])})).json()
    assert by_reason["total"] == 1
    assert (await head.get(url, params={"limit": 1})).json()["items"].__len__() == 1
    assert (await head.get(url, params={"outcome": "open"})).status_code == 422
    assert (await head.get(url, params={"sort": "value"})).json()["items"][0]["id"] == w["id"]
    names = [r["name"] for r in (await head.get(url, params={"sort": "name"})).json()["items"]]
    assert names == sorted(names, key=str.casefold)
    assert (await head.get(url, params={"sort": "nope"})).status_code == 422
    assert (await seller2.get(url)).json()["total"] == 0  # scope


async def test_report_catalogue_and_every_report_runs(head, seller, seeded_db):
    si = await create_opportunity(seller, seeded_db, expected_close_date=(date.today() + timedelta(days=5)).isoformat())
    await win(seller, si["id"], seeded_db)
    await create_opportunity(seller, seeded_db)
    catalogue = (await head.get(f"{API}/reports")).json()
    assert len(catalogue) == 16  # the Initiative Register became a Lead and an Opportunity Register
    for report in catalogue:
        resp = await head.get(f"{API}/reports/{report['id']}")
        assert resp.status_code == 200, (report["id"], resp.text)
        body = resp.json()
        assert body["reporting_currency"] == "USD" and body["columns"]
        export = await head.get(f"{API}/reports/{report['id']}/export")
        assert export.status_code == 200 and "spreadsheetml" in export.headers["content-type"]
    assert (await head.get(f"{API}/reports/nope")).status_code == 422


async def test_reports_use_dashboard_figures(head, seller, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=100_000)
    pipeline = (await head.get(f"{API}/reports/open-pipeline")).json()
    # The report covers every open deal in the filters: the dashboard's "All dates" (it has no close-date choice).
    dash = _kpis((await head.get(f"{API}/dashboards/pipeline", params={"close": "all"})).json())
    assert {k["key"]: k["value"] for k in pipeline["kpis"]}["weighted"] == dash["weighted"]
    assert pipeline["rows"][0]["_link"].startswith("/opportunities/")


async def test_reports_respect_scope(seller, seller2, seeded_db):
    await create_opportunity(seller, seeded_db)
    await create_lead(seller, seeded_db)
    for report in ("opportunity-register", "lead-register"):
        assert (await seller2.get(f"{API}/reports/{report}")).json()["rows"] == []
        rows = (await seller.get(f"{API}/reports/{report}")).json()["rows"]
        assert len(rows) == 1 and rows[0]["_link"].startswith("/opportunities/" if report.startswith("opp") else "/leads/")


async def test_classification_performance_report(head, seller, seeded_db):
    si = await create_opportunity(seller, seeded_db, provisional_value=70_000)
    await win(seller, si["id"], seeded_db)
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "month": current_month(), "target_value": 140_000,
                                            "dimension": "classification", "classification_id": str(seeded_db["cls:SBU"]),
                                            "value_id": str(seeded_db["val:DIGITAL"])})
    body = (await head.get(f"{API}/reports/classification-performance",
                           params={"classification_id": str(seeded_db["cls:SBU"])})).json()
    row = next(r for r in body["rows"] if r["name"] == "Digital")
    assert row["bookings"] == 70_000 and row["target"] == 140_000 and row["achievement_pct"] == 50.0


async def test_opportunity_funnel_reached_from_stage_history(seller, seller2, seeded_db):
    """Decision 2026-11-03: reached = furthest stage in the history at or past the band; lost records count up to
    where they got, never "here now". Held opportunities count nowhere (decision 2026-11-27)."""
    close = (date.today() + timedelta(days=40)).isoformat()
    await create_opportunity(seller, seeded_db)  # L3
    l2 = await create_opportunity(seller, seeded_db)
    assert (await move(seller, l2["id"], seeded_db, "Proposal Submission", expected_close_date=close, change_reason="Test")).status_code == 200
    won = await create_opportunity(seller, seeded_db)
    await win(seller, won["id"], seeded_db)  # L3 straight to won: L2 and L1 count as reached
    lost = await create_opportunity(seller, seeded_db)
    assert (await move(seller, lost["id"], seeded_db, "Commercial Negotiation", expected_close_date=close, change_reason="Test")).status_code == 200
    await lose(seller, lost["id"], seeded_db)  # got to L1, then lost
    held = await create_opportunity(seller, seeded_db)
    await seller.post(f"{API}/opportunities/{held['id']}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Other"]), "remarks": "x"})

    body = (await seller.get(f"{API}/dashboards/opportunity-funnel", params={"state": "open"})).json()  # state ignored
    bands = {b["key"]: b for b in body["bands"]}
    assert [bands[k]["reached"] for k in ("l3", "l2", "l1", "won")] == [5, 3, 2, 1]
    assert bands["l3"]["conversion"] == pytest.approx(3 / 5) and bands["won"]["conversion"] is None
    assert [bands[k]["now_count"] for k in ("l3", "l2", "l1", "won")] == [1, 1, 0, 1]
    assert bands["l3"]["drill"] == {"state": "open", "funnel_code": "L3"}
    assert (body["won_count"], body["lost_count"], body["on_hold_count"], body["open_count"]) == (1, 1, 1, 2)
    assert body["win_rate"] == 0.5
    # Scope: another salesperson's funnel is empty.
    other = (await seller2.get(f"{API}/dashboards/opportunity-funnel")).json()
    assert other["bands"][0]["reached"] == 0 and other["win_rate"] is None


async def test_lead_funnel_ends_in_converted(seller, seller2, seeded_db):
    await create_lead(seller, seeded_db)  # first stage, open
    far = await create_lead(seller, seeded_db)
    assert (await move_lead(seller, far["id"], seeded_db, "Qualified")).status_code == 200
    done = await create_lead(seller, seeded_db, bant_need="Automate customer service")
    assert (await convert(seller, done["id"], seeded_db)).status_code == 200
    gone = await create_lead(seller, seeded_db)
    await seller.post(f"{API}/leads/{gone['id']}/disqualify", json={"disposition": "Not Interested", "remarks": "No fit"})

    body = (await seller.get(f"{API}/dashboards/lead-funnel")).json()
    bands = body["bands"]
    assert [b["label"] for b in bands][0] == "Identified" and bands[-1]["key"] == "converted"
    reached = {b["label"]: b["reached"] for b in bands}
    assert reached["Identified"] == 4 and reached["Qualified"] == 2 and reached["Converted"] == 1
    now = {b["label"]: b["now_count"] for b in bands}
    assert now["Identified"] == 1 and now["Qualified"] == 1 and now["Converted"] == 1
    assert (body["converted_count"], body["disqualified_count"], body["open_count"]) == (1, 1, 2)
    assert body["conversion_rate"] == 0.5
    assert (await seller2.get(f"{API}/dashboards/lead-funnel")).json()["converted_count"] == 0


async def test_needs_attention_rule_and_long_open(head, seller, seeded_db):
    """Decision 2026-11-04: no next step, past close, > 30 days in stage, or open > 90 days."""
    fine = await create_opportunity(seller, seeded_db, provisional_value=10_000)
    no_step = await create_opportunity(seller, seeded_db, provisional_value=20_000, next_step=None)
    old = await create_opportunity(seller, seeded_db, provisional_value=30_000)
    async with AsyncSessionLocal() as db:
        await db.execute(update(Opportunity).where(Opportunity.id == UUID(old["id"])).values(
            created_at=datetime.now(UTC) - timedelta(days=120)))
        await db.commit()

    body = (await head.get(f"{API}/dashboards/pipeline", params={"close": "all"})).json()
    assert body["attention_count"] == 2
    flags = {r["id"]: r["attention_flags"] for r in body["attention"]}
    assert flags == {no_step["id"]: ["no_next_step"], old["id"]: ["long_open"]}
    assert _kpis(body)["over90"] == 1
    assert next(k for k in body["kpis"] if k["key"] == "over90")["drill"]["long_open"] == "true"

    def ids(page):
        return {r["id"] for r in page["items"]}

    url = f"{API}/dashboards/pipeline/opportunities"
    assert ids((await head.get(url, params={"long_open": "true", "close": "all"})).json()) == {old["id"]}
    assert ids((await head.get(url, params={"attention": "true", "close": "all"})).json()) == {no_step["id"], old["id"]}
    row = next(r for r in (await head.get(url, params={"close": "all"})).json()["items"] if r["id"] == old["id"])
    assert row["days_open"] >= 120
    # The Sales Initiative list uses the same rule, and its long_open drill matches the KPI.
    listed = (await seller.get(f"{API}/opportunities", params={"attention": "true", "limit": 50})).json()
    assert ids(listed) == {no_step["id"], old["id"]}
    assert ids((await seller.get(f"{API}/opportunities", params={"long_open": "true"})).json()) == {old["id"]}
    assert fine["id"] not in ids(listed)


async def test_report_exports_as_csv_with_a_plain_header_row(head, seller, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=100_000)
    resp = await head.get(f"{API}/reports/open-pipeline/export", params={"format": "csv"})
    assert resp.status_code == 200 and resp.headers["content-type"].startswith("text/csv")
    assert resp.headers["content-disposition"].endswith('.csv"')
    text = resp.content.decode("utf-8-sig")
    lines = text.strip().splitlines()
    assert lines[0].startswith("Opportunity ID,Legacy ID,Name,Account") and "Value (USD)" in lines[0]
    assert len(lines) == 1 + (await head.get(f"{API}/reports/open-pipeline")).json()["kpis"][0]["value"]
    assert (await head.get(f"{API}/reports/open-pipeline/export", params={"format": "pdf"})).status_code == 422


def test_csv_cells_cannot_start_a_formula():
    from app.services.excel import _csv_cell

    assert _csv_cell("=HYPERLINK(1)") == "'=HYPERLINK(1)" and _csv_cell("+1") == "'+1" and _csv_cell(None) == ""
    assert _csv_cell("Gulf") == "Gulf" and _csv_cell(12.5) == 12.5
