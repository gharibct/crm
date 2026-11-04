"""Sales Pipeline & Forecast and Sales Performance dashboards, and the predefined
report catalogue: eligibility rules, KPIs, N/A handling, applicable targets, scope,
drill-down queries and Excel export."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.initiative import SalesInitiative

from tests.helpers import API, create_opportunity, create_si, current_quarter, lose, move, win


def _kpis(body) -> dict:
    return {k["key"]: k["value"] for k in body["kpis"]}


async def test_pipeline_eligibility_and_kpis(seller, seeded_db):
    in_q = date.today().isoformat()
    await create_opportunity(seller, seeded_db, provisional_value=100_000, expected_close_date=in_q)  # 20%
    await create_opportunity(seller, seeded_db, provisional_value=50_000)  # no close date: pipeline, not forecast
    held = await create_opportunity(seller, seeded_db, provisional_value=1_000_000)
    await seller.post(f"{API}/initiatives/{held['id']}/hold", json={"reason_id": str(seeded_db["HOLD_REASON:Other"]), "remarks": "x"})
    await create_si(seller, seeded_db, provisional_value=9_000_000)  # Prospect: never pipeline
    won = await create_opportunity(seller, seeded_db, provisional_value=300_000)
    await win(seller, won["id"], seeded_db)

    body = (await seller.get(f"{API}/dashboards/pipeline")).json()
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
    assert quarter["pipeline"] == 100_000 and quarter["drill"]["expected_period"].endswith(f"|Q{current_quarter()}")
    assert body["hero"]["key"] == quarter["key"] and body["hero"]["target"] is None and body["hero"]["coverage"] is None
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
    resp = await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "quarter": current_quarter(),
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
    big = await create_opportunity(seller, seeded_db, provisional_value=300_000)
    soon = await create_opportunity(seller, seeded_db, stage="Commercial Negotiation", provisional_value=100_000,
                                    expected_close_date=date.today().isoformat())
    await create_opportunity(seller, seeded_db, provisional_value=50_000)
    url = f"{API}/dashboards/pipeline/opportunities"

    page = (await head.get(url, params={"limit": 2})).json()
    assert page["total"] == 3 and [r["id"] for r in page["items"]] == [big["id"], soon["id"]]
    assert page["items"][1]["forecast_category"] == "Commit" and page["items"][1]["probability"] == 75
    assert (await head.get(url, params={"sort": "close"})).json()["items"][0]["id"] == soon["id"]
    by_stage = (await head.get(url, params={"sub_stage_id": str(seeded_db["stage:Commercial Negotiation"])})).json()
    assert [r["id"] for r in by_stage["items"]] == [soon["id"]]
    assert (await head.get(url, params={"attention": "true"})).json()["total"] == 0
    assert (await head.get(url, params={"ageing": "0-30"})).json()["total"] == 3
    in_quarter = (await head.get(url, params={"quarter": current_quarter()})).json()
    assert [r["id"] for r in in_quarter["items"]] == [soon["id"]]
    assert (await head.get(url, params={"sort": "nope"})).status_code == 422
    assert (await seller2.get(url)).json()["total"] == 0  # scope


async def test_pipeline_follows_scope_and_filters(seller, seller2, head, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=100_000)
    assert _kpis((await seller2.get(f"{API}/dashboards/pipeline")).json())["open"] == 0
    assert _kpis((await head.get(f"{API}/dashboards/pipeline")).json())["open"] == 1
    filtered = (await head.get(f"{API}/dashboards/pipeline", params={"sales_team_id": str(seeded_db["team_b"])})).json()
    assert _kpis(filtered)["open"] == 0
    # Teams stay listed under a team filter so the user can switch.
    assert sum(b["count"] for b in filtered["by_team"]) == 1
    # A close quarter keeps only records expected to close in it.
    assert _kpis((await head.get(f"{API}/dashboards/pipeline", params={"quarter": current_quarter()})).json())["open"] == 0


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
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "quarter": current_quarter(),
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
    team = next(t for t in body["by_team"] if t["booked"])
    assert team["won"] == 2 and team["lost"] == 1 and team["win_rate"] == 66.7 and team["sub"] == "1 salesperson"
    seller_row = body["by_salesperson"][0]
    assert seller_row["key"] == str(seeded_db["seller"]) and seller_row["booked"] == 400_000


async def test_performance_lists_target_only_rows(head, seeded_db):
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "quarter": current_quarter(),
                                            "dimension": "salesperson", "value_id": str(seeded_db["seller2"]),
                                            "target_value": 90_000})
    body = (await head.get(f"{API}/dashboards/performance")).json()
    row = next(t for t in body["by_salesperson"] if t["key"] == str(seeded_db["seller2"]))
    assert row["target"] == 90_000 and row["booked"] == 0 and row["win_rate"] is None
    # Geography targets are independent: the geography filter shows that geography's own target.
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "quarter": current_quarter(),
                                            "dimension": "geography", "value_id": str(seeded_db["geo:ME"]),
                                            "target_value": 400_000})
    geo = (await head.get(f"{API}/dashboards/performance", params={"geography_id": str(seeded_db["geo:ME"])})).json()
    assert {k["key"]: k["value"] for k in geo["kpis"]}["target"] == 400_000
    # No team targets: a team rolls up its members' salesperson targets (team_b = seller2).
    by_team = {t["label"]: t["target"] for t in body["by_team"]}
    assert by_team["team_b"] == 90_000 and by_team["team_a"] is None


async def test_unfiltered_target_is_sum_of_geography_targets_for_oversight(head, seller, manager, seeded_db):
    q = current_quarter()

    async def target(dimension: str, value: str, amount: int) -> None:
        resp = await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "quarter": q, "dimension": dimension,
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
    resp = await head.post(f"{API}/targets", json={"fy_id": str(ids["fy"]), "quarter": quarter or current_quarter(),
                                                   "dimension": dimension, "value_id": str(ids[value]),
                                                   "target_value": amount})
    assert resp.status_code in (200, 201), resp.text


async def test_team_target_rolls_up_member_targets(head, manager, seller, seller2, seeded_db):
    await _target(head, seeded_db, "salesperson", "seller", 300_000)
    await _target(head, seeded_db, "salesperson", "seller2", 200_000)
    won = await create_opportunity(seller, seeded_db, provisional_value=150_000)
    await win(seller, won["id"], seeded_db)

    body = (await head.get(f"{API}/dashboards/performance", params={"sales_team_id": str(seeded_db["team_a"])})).json()
    k = _kpis(body)
    assert body["target_basis"] == "team" and "members" in body["target_note"]
    assert k["target"] == 300_000 and k["achievement"] == 50.0 and k["variance"] == -150_000
    assert body["quarterly"][current_quarter() - 1]["target"] == 300_000
    # The Teams tab lists every team with its rolled-up target, even without closures.
    rows = {t["label"]: t for t in (await head.get(f"{API}/dashboards/performance")).json()["by_team"]}
    assert rows["team_a"]["target"] == 300_000 and rows["team_a"]["booked"] == 150_000
    assert rows["team_b"]["target"] == 200_000 and rows["team_b"]["booked"] == 0
    # The Pipeline dashboard uses the same target.
    pipe = (await head.get(f"{API}/dashboards/pipeline", params={"sales_team_id": str(seeded_db["team_a"])})).json()
    assert pipe["hero"]["target"] == 300_000 and pipe["target_basis"] == "team"
    # A manager's unfiltered view = their team members (plus themselves), never seller2.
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
    params = {"sales_team_id": str(seeded_db["team_a"]), "geography_id": str(seeded_db["geo:ME"])}
    body = (await head.get(f"{API}/dashboards/performance", params=params)).json()
    assert _kpis(body)["target"] == 300_000 and body["target_basis"] == "team"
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
    assert (await seller2.get(url)).json()["total"] == 0  # scope


async def test_report_catalogue_and_every_report_runs(head, seller, seeded_db):
    si = await create_opportunity(seller, seeded_db, expected_close_date=(date.today() + timedelta(days=5)).isoformat())
    await win(seller, si["id"], seeded_db)
    await create_opportunity(seller, seeded_db)
    catalogue = (await head.get(f"{API}/reports")).json()
    assert len(catalogue) == 15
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
    dash = _kpis((await head.get(f"{API}/dashboards/pipeline")).json())
    assert {k["key"]: k["value"] for k in pipeline["kpis"]}["weighted"] == dash["weighted"]
    assert pipeline["rows"][0]["_link"].startswith("/initiatives/")


async def test_reports_respect_scope(seller, seller2, seeded_db):
    await create_opportunity(seller, seeded_db)
    assert (await seller2.get(f"{API}/reports/initiative-register")).json()["rows"] == []
    assert len((await seller.get(f"{API}/reports/initiative-register")).json()["rows"]) == 1


async def test_classification_performance_report(head, seller, seeded_db):
    si = await create_opportunity(seller, seeded_db, provisional_value=70_000)
    await win(seller, si["id"], seeded_db)
    await head.post(f"{API}/targets", json={"fy_id": str(seeded_db["fy"]), "quarter": current_quarter(), "target_value": 140_000,
                                            "dimension": "classification", "classification_id": str(seeded_db["cls:SBU"]),
                                            "value_id": str(seeded_db["val:DIGITAL"])})
    body = (await head.get(f"{API}/reports/classification-performance",
                           params={"classification_id": str(seeded_db["cls:SBU"])})).json()
    row = next(r for r in body["rows"] if r["name"] == "Digital")
    assert row["bookings"] == 70_000 and row["target"] == 140_000 and row["achievement_pct"] == 50.0


async def test_initiative_funnel_reached_from_stage_history(seller, seller2, seeded_db):
    """Decision 2026-11-03: reached = furthest stage in the history at or past the band; lost
    and discontinued records count up to where they got, never "here now"."""
    close = (date.today() + timedelta(days=40)).isoformat()
    await create_si(seller, seeded_db)  # Prospect only
    lead = await create_si(seller, seeded_db)
    await move(seller, lead["id"], seeded_db, "Qualified", "Lead")
    await create_opportunity(seller, seeded_db)  # created straight at L3: Prospect and Lead count as reached
    l2 = await create_opportunity(seller, seeded_db)
    assert (await move(seller, l2["id"], seeded_db, "Proposal Submission", expected_close_date=close)).status_code == 200
    won = await create_opportunity(seller, seeded_db)
    await win(seller, won["id"], seeded_db)  # L3 straight to won: L2 and L1 count as reached
    lost = await create_opportunity(seller, seeded_db)
    assert (await move(seller, lost["id"], seeded_db, "Commercial Negotiation", expected_close_date=close)).status_code == 200
    await lose(seller, lost["id"], seeded_db)  # got to L1, then lost
    gone = await create_si(seller, seeded_db)
    await seller.post(f"{API}/initiatives/{gone['id']}/disposition", json={"disposition": "Not Interested", "remarks": "No fit"})

    body = (await seller.get(f"{API}/dashboards/initiative-funnel", params={"state": "open"})).json()  # state ignored
    bands = {b["key"]: b for b in body["bands"]}
    assert [bands[k]["reached"] for k in ("prospect", "lead", "l3", "l2", "l1", "won")] == [7, 5, 4, 3, 2, 1]
    assert bands["prospect"]["conversion"] == pytest.approx(5 / 7) and bands["won"]["conversion"] is None
    assert [bands[k]["now_count"] for k in ("prospect", "lead", "l3", "l2", "l1", "won")] == [1, 1, 1, 1, 0, 1]
    assert bands["l3"]["drill"] == {"state": "open", "funnel_code": "L3"}
    assert (body["won_count"], body["lost_count"], body["discontinued_count"], body["open_count"]) == (1, 1, 1, 4)
    assert body["win_rate"] == 0.5
    # Scope: another salesperson's funnel is empty.
    other = (await seller2.get(f"{API}/dashboards/initiative-funnel")).json()
    assert other["bands"][0]["reached"] == 0 and other["win_rate"] is None


async def test_needs_attention_rule_and_long_open(head, seller, seeded_db):
    """Decision 2026-11-04: no next step, past close, > 30 days in stage, or open > 90 days."""
    fine = await create_opportunity(seller, seeded_db, provisional_value=10_000)
    no_step = await create_opportunity(seller, seeded_db, provisional_value=20_000, next_step=None)
    old = await create_opportunity(seller, seeded_db, provisional_value=30_000)
    async with AsyncSessionLocal() as db:
        await db.execute(update(SalesInitiative).where(SalesInitiative.id == UUID(old["id"])).values(
            created_at=datetime.now(UTC) - timedelta(days=120)))
        await db.commit()

    body = (await head.get(f"{API}/dashboards/pipeline")).json()
    assert body["attention_count"] == 2
    flags = {r["id"]: r["attention_flags"] for r in body["attention"]}
    assert flags == {no_step["id"]: ["no_next_step"], old["id"]: ["long_open"]}
    assert _kpis(body)["over90"] == 1
    assert next(k for k in body["kpis"] if k["key"] == "over90")["drill"]["long_open"] == "true"

    def ids(page):
        return {r["id"] for r in page["items"]}

    url = f"{API}/dashboards/pipeline/opportunities"
    assert ids((await head.get(url, params={"long_open": "true"})).json()) == {old["id"]}
    assert ids((await head.get(url, params={"attention": "true"})).json()) == {no_step["id"], old["id"]}
    row = next(r for r in (await head.get(url)).json()["items"] if r["id"] == old["id"])
    assert row["days_open"] >= 120
    # The Sales Initiative list uses the same rule, and its long_open drill matches the KPI.
    listed = (await seller.get(f"{API}/initiatives", params={"attention": "true", "limit": 50})).json()
    assert ids(listed) == {no_step["id"], old["id"]}
    assert ids((await seller.get(f"{API}/initiatives", params={"long_open": "true"})).json()) == {old["id"]}
    assert fine["id"] not in ids(listed)


async def test_report_exports_as_csv_with_a_plain_header_row(head, seller, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=100_000)
    resp = await head.get(f"{API}/reports/open-pipeline/export", params={"format": "csv"})
    assert resp.status_code == 200 and resp.headers["content-type"].startswith("text/csv")
    assert resp.headers["content-disposition"].endswith('.csv"')
    text = resp.content.decode("utf-8-sig")
    lines = text.strip().splitlines()
    assert lines[0].startswith("Initiative ID,Name,Account") and "Value (USD)" in lines[0]
    assert len(lines) == 1 + (await head.get(f"{API}/reports/open-pipeline")).json()["kpis"][0]["value"]
    assert (await head.get(f"{API}/reports/open-pipeline/export", params={"format": "pdf"})).status_code == 422


def test_csv_cells_cannot_start_a_formula():
    from app.services.excel import _csv_cell

    assert _csv_cell("=HYPERLINK(1)") == "'=HYPERLINK(1)" and _csv_cell("+1") == "'+1" and _csv_cell(None) == ""
    assert _csv_cell("Gulf") == "Gulf" and _csv_cell(12.5) == 12.5
