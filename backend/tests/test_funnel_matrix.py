"""Funnel & Performance Matrix dashboard (2026-12-02): count and value by salesperson, funnel bucket and period, with the
deals behind the figures, for checking migrated data person by person."""

import io
from datetime import date

from openpyxl import load_workbook

from tests.helpers import API, create_opportunity, line, lose, move, unschedule, win

URL = f"{API}/dashboards/funnel-matrix"
OPPS = f"{API}/opportunities"


def _today() -> date:
    return date.today()


def _cell(matrix: dict, owner: str, bucket: str, key: str) -> dict:
    row = next(r for r in matrix["pivot"] if r["owner"] == owner and r["bucket"] == bucket)
    return row["cells"].get(key, {"count": 0, "value": 0})


async def _pipeline(seller, ids) -> dict:
    """Seller: L3 (100k), L2 (50k), L1 (30k), a held L3 (20k), a won (10k) and a lost (5k) deal, all closing this FY."""
    close = _today().isoformat()
    made = {}
    for name, stage, value in (("l3", "Opportunity Identification", 100_000), ("l2", "Proposal Preparation", 50_000),
                               ("l1", "Commercial Negotiation", 30_000), ("held", "Opportunity Identification", 20_000),
                               ("won", "Opportunity Identification", 10_000), ("lost", "Opportunity Identification", 5_000)):
        made[name] = await create_opportunity(seller, ids, stage, provisional_value=value, expected_close_date=close)
    await seller.post(f"{OPPS}/{made['held']['id']}/hold", json={"reason_id": str(ids["HOLD_REASON:Customer deferred"]), "remarks": "x"})
    await win(seller, made["won"]["id"], ids)
    await lose(seller, made["lost"]["id"], ids)
    return made


async def test_buckets_count_and_value_by_funnel(seller, seeded_db):
    await _pipeline(seller, seeded_db)
    m = (await seller.get(URL)).json()
    fy_key = m["periods"][0]["key"]
    name = next(r["owner"] for r in m["pivot"])
    for bucket, count, value in (("L3", 1, 100_000), ("L2", 1, 50_000), ("L1", 1, 30_000), ("Hold", 1, 20_000), ("L0", 1, 10_000), ("Lost", 1, 5_000)):
        assert _cell(m, name, bucket, fy_key) == {"count": count, "value": value}, bucket
    sub = next(r for r in m["pivot"] if r["kind"] == "subtotal")
    assert sub["total"] == {"count": 6, "value": 215_000} and m["deal_count"] == 6 and len(m["detail"]) == 6
    # Hold is its own bucket: the held L3 deal is not counted under L3.
    assert {d["code"]: d["funnel"] for d in m["detail"]}[_held_code(m)] == "Hold"


def _held_code(m: dict) -> str:
    return next(d["code"] for d in m["detail"] if d["funnel"] == "Hold")


async def test_outcome_views(seller, seeded_db):
    await _pipeline(seller, seeded_db)
    won = (await seller.get(URL, params={"outcome": "won"})).json()
    assert won["deal_count"] == 1 and {r["bucket"] for r in won["pivot"]} == {"L0"}
    lost = (await seller.get(URL, params={"outcome": "lost"})).json()
    assert lost["deal_count"] == 1 and lost["detail"][0]["funnel"] == "Lost"
    hold = (await seller.get(URL, params={"outcome": "hold"})).json()
    assert hold["deal_count"] == 1 and hold["detail"][0]["funnel"] == "Hold"


async def test_period_grains_and_no_date(seller, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=1_000, expected_close_date=_today().isoformat())
    # No revenue rows: "Not scheduled", in the No date column (decision 2026-12-02).
    await unschedule(seller, await create_opportunity(seller, seeded_db, provisional_value=2_000))
    year = (await seller.get(URL)).json()
    assert [p["key"] for p in year["periods"]][-1] == "none"
    quarters = (await seller.get(URL, params={"period_by": "quarter"})).json()
    assert len([p for p in quarters["periods"] if p["key"] != "none"]) == 4  # every quarter of the year shows
    months = (await seller.get(URL, params={"period_by": "month"})).json()
    assert len([p for p in months["periods"] if p["key"] != "none"]) == 12
    total = (await seller.get(URL, params={"period_by": "all"})).json()
    assert [p["key"] for p in total["periods"]] == ["all"] and total["deal_count"] == 2
    # Everything adds up whatever the grain.
    for m in (year, quarters, months, total):
        assert sum(r["total"]["count"] for r in m["pivot"] if r["kind"] == "row") == m["deal_count"]


async def test_one_year_versus_all_years(seller, seeded_db):
    old = await create_opportunity(seller, seeded_db, provisional_value=7_000, expected_close_date=_today().isoformat())
    # The untouched system row follows the expected close date into 2001.
    resp = await seller.patch(f"{OPPS}/{old['id']}", json={"expected_close_date": date(2001, 5, 5).isoformat(), "change_reason": "Test"})
    assert resp.status_code == 200, resp.text
    await create_opportunity(seller, seeded_db, provisional_value=1_000, expected_close_date=_today().isoformat())
    this_year = (await seller.get(URL)).json()
    assert this_year["deal_count"] == 1 and this_year["fy_label"] == "FY-current"
    everything = (await seller.get(URL, params={"all_years": "true"})).json()
    assert everything["deal_count"] == 2 and everything["fy_label"] == "All years"
    assert any(p["key"] == "other" for p in everything["periods"])  # 2001 is outside the configured years


async def test_my_records_versus_my_team_and_scope(seller, seller2, manager, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=100, expected_close_date=_today().isoformat())
    await create_opportunity(manager, seeded_db, provisional_value=200, expected_close_date=_today().isoformat())
    # The seller has no reportees: only their own deal, however the team switch is set.
    assert (await seller.get(URL, params={"team": "team"})).json()["deal_count"] == 1
    assert (await seller2.get(URL)).json()["deal_count"] == 0
    # The manager sees their own deal alone, or with their reportee's, by salesperson.
    mine = (await manager.get(URL, params={"team": "me"})).json()
    assert mine["deal_count"] == 1 and mine["team"] == "me"
    # My records is the default for everyone (decision 2026-12-02).
    default = (await manager.get(URL)).json()
    assert default["deal_count"] == 1 and default["team"] == "me"
    team = (await manager.get(URL, params={"team": "team"})).json()
    assert team["deal_count"] == 2 and team["team"] == "team"
    owners = {r["owner"] for r in team["pivot"] if r["kind"] == "row"}
    assert len(owners) == 2
    combined = (await manager.get(URL, params={"team": "team", "by_person": "false"})).json()
    assert {r["owner"] for r in combined["pivot"]} == {"All salespeople"} and combined["deal_count"] == 2


async def test_whole_organisation_view_and_filters(head, seller, seller2, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=100, expected_close_date=_today().isoformat())
    await create_opportunity(seller2, seeded_db, provisional_value=300, expected_close_date=_today().isoformat())
    m = (await head.get(URL, params={"team": "all"})).json()
    assert m["deal_count"] == 2 and m["pivot"][-1]["kind"] == "grand" and m["pivot"][-1]["total"] == {"count": 2, "value": 400}
    one = (await head.get(URL, params={"team": "all", "owner_id": str(seeded_db["seller"])})).json()
    assert one["deal_count"] == 1


async def test_dropped_line_is_not_counted(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db, expected_close_date=_today().isoformat(),
                                   line_items=[line(seeded_db, 60_000), line(seeded_db, 40_000, sbu="INFRA", product="MAXIMO", description="Licences")])
    items = (await seller.get(f"{OPPS}/{opp['id']}/line-items")).json()
    await seller.post(f"{OPPS}/{opp['id']}/line-items/{items[1]['id']}/drop", json={"reason_id": str(seeded_db["LOSS_REASON:No budget"])})
    assert (await seller.get(URL, params={"outcome": "funnel"})).json()["pivot"][-1]["total"]["value"] == 60_000


async def test_detail_matches_pivot_and_closed_deals_use_actual_close(seller, seeded_db):
    made = await _pipeline(seller, seeded_db)
    m = (await seller.get(URL, params={"period_by": "month"})).json()
    assert round(sum(d["value"] for d in m["detail"]), 2) == round(sum(r["total"]["value"] for r in m["pivot"] if r["kind"] == "row"), 2)
    open_deal = next(d for d in m["detail"] if d["code"] == made["l3"]["code"])
    assert open_deal["date_basis"] == "Revenue date" and open_deal["fy"] == "FY-current" and open_deal["month"]
    # Revenue (the default) places a won deal at its revenue rows; Sales at its actual close date, whole (2026-12-11).
    won_rows = [d for d in m["detail"] if d["code"] == made["won"]["code"]]
    assert won_rows and all(d["date_basis"] in ("Revenue date", "Actual close") for d in won_rows)
    s = (await seller.get(URL, params={"period_by": "month", "measure": "sales"})).json()
    won = next(d for d in s["detail"] if d["code"] == made["won"]["code"])
    assert won["date_basis"] == "Actual close" and won["period_date"] == _today().isoformat()
    assert next(d for d in s["detail"] if d["code"] == made["l3"]["code"])["date_basis"] == "Expected close"


async def test_export_has_summary_and_detail_sheets_and_permissions(seller, presales, seeded_db):
    await _pipeline(seller, seeded_db)
    resp = await seller.get(f"{URL}/export")
    assert resp.status_code == 200
    wb = load_workbook(io.BytesIO(resp.content))
    assert wb.sheetnames == ["Summary", "Detail"]
    assert wb["Detail"].max_row >= 4 + 6  # title, subtitle, blank, header + 6 deals
    csv = await seller.get(f"{URL}/export", params={"format": "csv"})
    assert csv.status_code == 200 and csv.text.splitlines()[0].startswith("﻿Opportunity ID")
    # No access without the Sales Performance permission.
    assert (await presales.get(URL)).status_code == 403 and (await presales.get(f"{URL}/export")).status_code == 403
