"""Sales Targets & Allocation: single-dimension monthly targets (geography, region, salesperson or a
classification value), one per value per FY month, quarters and the year as sums of months, planning
permissions, Target vs Achievement, the per-dimension plan grid and its bulk save, and audited revisions."""

from datetime import date
from uuid import uuid4

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.models.audit import UserActivityLog
from app.models.config import FinancialYear
from tests.helpers import (
    API,
    create_opportunity,
    current_fy_start,
    current_month,
    current_quarter,
    first_line_id,
    first_month,
    fy_date,
    lose,
    win,
)


def _target(ids, dimension="salesperson", value_key="seller", **overrides):
    body = {"fy_id": str(ids["fy"]), "month": current_month(), "dimension": dimension,
            "value_id": str(ids[value_key]), "target_value": 200_000, "currency": "USD"}
    body.update(overrides)
    return body


def _cls(ids, value_key="val:DIGITAL", **overrides):
    return _target(ids, "classification", value_key, classification_id=str(ids["cls:SBU"]), **overrides)


async def _plan(client, ids, dimension, **params):
    resp = await client.get(f"{API}/targets/plan", params={"fy_id": str(ids["fy"]), "dimension": dimension, **params})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_one_dimension_value_per_target(head, seeded_db):
    created = (await head.post(f"{API}/targets", json=_target(seeded_db))).json()
    assert created["code"].startswith("TGT-") and created["dimension"] == "salesperson"
    assert created["value_id"] == str(seeded_db["seller"])
    assert created["month"] == current_month() and created["quarter"] == current_quarter()
    assert created["period_start"] <= created["period_end"]  # one calendar month
    # A second target for the same value and month is refused; another month is fine.
    dup = await head.post(f"{API}/targets", json=_target(seeded_db, target_value=1))
    assert dup.status_code == 422 and dup.json()["detail"]["code"] == "TARGET_EXISTS"
    other = 1 if current_month() != 1 else 2
    assert (await head.post(f"{API}/targets", json=_target(seeded_db, month=other))).status_code == 201
    assert (await head.post(f"{API}/targets", json=_target(seeded_db, month=13))).status_code == 422
    # The value must belong to the dimension.
    assert (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "reg:UAE"))).status_code == 422
    assert (await head.post(f"{API}/targets", json=_cls(seeded_db, "val:BANKING"))).status_code == 422  # not an SBU value


async def test_planner_permissions(head, manager, seller, seeded_db):
    assert (await seller.post(f"{API}/targets", json=_target(seeded_db))).status_code == 403
    assert (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:IN"))).status_code == 201
    # A Sales Manager plans only their team members' targets.
    assert (await manager.post(f"{API}/targets", json=_target(seeded_db))).status_code == 201
    assert (await manager.post(f"{API}/targets", json=_target(seeded_db, value_key="seller2"))).status_code == 403
    assert (await manager.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME"))).status_code == 403
    assert (await manager.post(f"{API}/targets", json=_cls(seeded_db))).status_code == 403


async def test_achievement_matches_the_single_dimension(head, seller, seeded_db):
    person = (await head.post(f"{API}/targets", json=_target(seeded_db))).json()
    geo = (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", target_value=500_000))).json()
    region = (await head.post(f"{API}/targets", json=_target(seeded_db, "region", "reg:OMAN"))).json()
    digital = (await head.post(f"{API}/targets", json=_cls(seeded_db, target_value=300_000))).json()
    infra = (await head.post(f"{API}/targets", json=_cls(seeded_db, "val:INFRA", target_value=0))).json()
    won = await create_opportunity(seller, seeded_db, provisional_value=150_000)  # account in ME / UAE, SBU DIGITAL
    await win(seller, won["id"], seeded_db)  # closes today: this month
    lost = await create_opportunity(seller, seeded_db, provisional_value=999_000)
    await lose(seller, lost["id"], seeded_db)
    await create_opportunity(seller, seeded_db, provisional_value=777_000)  # open: never achievement

    rows = {r["id"]: r for r in (await seller.get(f"{API}/targets", params={"fy_id": str(seeded_db["fy"])})).json()}
    assert rows[person["id"]]["achievement_usd"] == 150_000 and rows[person["id"]]["achievement_pct"] == 75.0
    assert rows[person["id"]]["variance_usd"] == -50_000
    # The same booking counts towards each independent dimension's target.
    assert rows[geo["id"]]["achievement_usd"] == 150_000 and rows[geo["id"]]["won_count"] == 1
    assert rows[digital["id"]]["achievement_usd"] == 150_000 and rows[digital["id"]]["value_label"]
    assert rows[region["id"]]["achievement_usd"] == 0  # deal is in UAE, not Oman
    assert rows[infra["id"]]["achievement_pct"] is None  # zero target -> N/A


async def test_targets_are_always_in_usd(head, seeded_db):
    resp = await head.post(f"{API}/targets", json=_target(seeded_db, currency="INR", target_value=10_000_000))
    assert resp.status_code == 422
    created = (await head.post(f"{API}/targets", json=_target(seeded_db, target_value=120_000))).json()
    assert created["currency"] == "USD" and created["target_usd"] == 120_000


async def test_revision_is_audited_and_readable_by_everyone(head, seller, seeded_db):
    created = (await head.post(f"{API}/targets", json=_target(seeded_db))).json()
    resp = await head.patch(f"{API}/targets/{created['id']}", json={"target_value": 250_000, "remarks": "Stretch"})
    assert resp.status_code == 200 and resp.json()["target_value"] == 250_000
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(UserActivityLog).where(UserActivityLog.action == "target.update"))).scalar_one()
    assert row.details["changes"]["target_value"] == [200_000, 250_000]
    history = (await seller.get(f"{API}/history/target/{created['id']}")).json()
    assert history[0]["action"] == "target.update"


async def test_filters(head, seeded_db):
    await head.post(f"{API}/targets", json=_target(seeded_db))
    await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:IN"))
    geo = (await head.get(f"{API}/targets", params={"dimension": "geography", "value_id": str(seeded_db["geo:IN"])})).json()
    assert len(geo) == 1 and geo[0]["value_label"] == "India"
    # A quarter filter covers its three months; a month filter that month only.
    assert len((await head.get(f"{API}/targets", params={"quarter": current_quarter()})).json()) == 2
    assert len((await head.get(f"{API}/targets", params={"month": current_month()})).json()) == 2
    other = 1 if current_month() != 1 else 2
    assert (await head.get(f"{API}/targets", params={"month": other})).json() == []


async def test_plan_grid_lists_every_value_with_months_quarters_and_annual(head, seller, seeded_db):
    for q in (1, 2, 3, 4):
        await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", month=first_month(q),
                                                       target_value=60_000))
        await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", month=first_month(q) + 1,
                                                       target_value=40_000))
    won = await create_opportunity(seller, seeded_db, provisional_value=60_000)
    await win(seller, won["id"], seeded_db)

    page = await _plan(seller, seeded_db, "geography")
    assert page["total"] == 2  # both geographies, with or without targets
    me = next(r for r in page["items"] if r["value_id"] == str(seeded_db["geo:ME"]))
    assert len(me["months"]) == 12 and [m["month"] for m in me["months"]] == list(range(1, 13))
    assert [m["target_value"] for m in me["months"][:3]] == [60_000, 40_000, None]
    assert me["months"][0]["label"] and me["months"][0]["start"] <= me["months"][0]["end"]
    # A quarter is the sum of its months; the year the sum of the quarters.
    assert [q["target_value"] for q in me["quarters"]] == [100_000] * 4 and me["quarters"][0]["currency"] == "USD"
    assert me["annual_target_usd"] == 400_000 and me["annual_achievement_usd"] == 60_000 and me["achievement_pct"] == 15.0
    assert me["months"][current_month() - 1]["achievement_usd"] == 60_000
    assert me["quarters"][current_quarter() - 1]["achievement_usd"] == 60_000
    india = next(r for r in page["items"] if r["value_id"] == str(seeded_db["geo:IN"]))
    assert india["annual_target_usd"] is None and all(m["target_id"] is None for m in india["months"])
    assert all(q["target_value"] is None for q in india["quarters"])
    assert not me["can_edit"]  # a salesperson reads but never plans

    regions = await _plan(head, seeded_db, "region", search="uae")
    assert [r["label"] for r in regions["items"]] == ["UAE"] and regions["items"][0]["sub"] == "Middle East"
    sbu = await _plan(head, seeded_db, "classification", classification_id=str(seeded_db["cls:SBU"]), limit=1)
    assert sbu["total"] > 1 and len(sbu["items"]) == 1 and sbu["items"][0]["can_edit"]
    people = await _plan(head, seeded_db, "salesperson")
    assert any(r["value_id"] == str(seeded_db["seller"]) for r in people["items"])
    missing = await head.get(f"{API}/targets/plan", params={"fy_id": str(seeded_db["fy"]), "dimension": "classification"})
    assert missing.status_code == 422


async def test_month_period_drills_down_to_won_opportunities(head, seller, seeded_db):
    won = await create_opportunity(seller, seeded_db, provisional_value=70_000)
    await win(seller, won["id"], seeded_db)
    key = f"{seeded_db['fy']}|M{current_month()}"
    rows = (await head.get(f"{API}/opportunities", params={"closed_period": key, "state": "won"})).json()
    assert any(r["id"] == won["id"] for r in rows["items"])


async def test_plan_save_creates_revises_and_deletes(head, seeded_db):
    existing = (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", month=1))).json()
    old = (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", month=2))).json()
    me, india = str(seeded_db["geo:ME"]), str(seeded_db["geo:IN"])
    body = {"fy_id": str(seeded_db["fy"]), "dimension": "geography", "currency": "USD", "cells": [
        {"value_id": me, "month": 1, "target_value": 260_000, "remarks": "Stretch"},  # revise value + remarks
        {"value_id": me, "month": 2, "target_value": None},  # delete
        {"value_id": india, "month": 7, "target_value": 90_000},  # create
        {"value_id": india, "month": 12, "target_value": None},  # nothing to delete
    ]}
    resp = await head.put(f"{API}/targets/plan", json=body)
    assert resp.status_code == 200 and resp.json()["changed"] == 3
    row = {r["value_id"]: r for r in (await _plan(head, seeded_db, "geography"))["items"]}
    assert [m["target_value"] for m in row[me]["months"]][:2] == [260_000, None]
    assert row[me]["months"][0]["target_id"] == existing["id"] and row[me]["months"][0]["remarks"] == "Stretch"
    # Remarks alone are a revision; an unchanged cell is not.
    same = {**body, "cells": [{"value_id": me, "month": 1, "target_value": 260_000}]}
    assert (await head.put(f"{API}/targets/plan", json=same)).json()["changed"] == 0
    note = {**body, "cells": [{"value_id": me, "month": 1, "target_value": 260_000, "remarks": "Agreed"}]}
    assert (await head.put(f"{API}/targets/plan", json=note)).json()["changed"] == 1
    assert row[india]["months"][6]["target_value"] == 90_000 and row[india]["quarters"][2]["target_value"] == 90_000
    assert (await head.get(f"{API}/targets/{old['id']}")).status_code == 404
    async with AsyncSessionLocal() as db:
        actions = list((await db.execute(select(UserActivityLog.action).where(UserActivityLog.action.like("target.%")))).scalars())
    assert actions.count("target.update") == 2 and actions.count("target.delete") == 1 and actions.count("target.create") == 3


async def test_plan_save_twelve_months_at_once(head, seeded_db):
    """The drawer's "Split equally" sends all twelve months in one save."""
    cells = [{"value_id": str(seeded_db["geo:ME"]), "month": m, "target_value": 100_000 if m < 12 else 100_004}
             for m in range(1, 13)]
    body = {"fy_id": str(seeded_db["fy"]), "dimension": "geography", "currency": "USD", "cells": cells}
    assert (await head.put(f"{API}/targets/plan", json=body)).json()["changed"] == 12
    me = next(r for r in (await _plan(head, seeded_db, "geography"))["items"] if r["value_id"] == str(seeded_db["geo:ME"]))
    assert me["annual_target_usd"] == 1_200_004 and me["quarters"][3]["target_value"] == 300_004


async def test_plan_save_is_all_or_nothing(manager, seeded_db):
    body = {"fy_id": str(seeded_db["fy"]), "dimension": "salesperson", "cells": [
        {"value_id": str(seeded_db["seller"]), "month": 1, "target_value": 50_000},  # own team member
        {"value_id": str(seeded_db["seller2"]), "month": 1, "target_value": 50_000},  # another team
    ]}
    assert (await manager.put(f"{API}/targets/plan", json=body)).status_code == 403
    rows = (await _plan(manager, seeded_db, "salesperson"))["items"]
    mine = next(r for r in rows if r["value_id"] == str(seeded_db["seller"]))
    assert mine["months"][0]["target_id"] is None and mine["can_edit"]
    other = next(r for r in rows if r["value_id"] == str(seeded_db["seller2"]))
    assert not other["can_edit"]


async def test_sales_and_revenue_targets_are_independent(head, seller, seeded_db):
    """Decision 2026-12-11: each value has a Sales and a Revenue target per month. Sales achievement = the whole
    won value at the actual close date; Revenue achievement = the won revenue dated in the month."""
    sales = await head.post(f"{API}/targets", json=_target(seeded_db, target_type="sales", target_value=100_000))
    revenue = await head.post(f"{API}/targets", json=_target(seeded_db, target_type="revenue", target_value=100_000))
    assert sales.status_code == 201 and revenue.status_code == 201
    assert sales.json()["target_type"] == "sales" and revenue.json()["target_type"] == "revenue"
    dup = await head.post(f"{API}/targets", json=_target(seeded_db, target_type="sales", target_value=1))
    assert dup.status_code == 422 and dup.json()["detail"]["code"] == "TARGET_EXISTS"

    # Won today for 100,000; 40,000 of its revenue moves to next financial year.
    start = current_fy_start()
    next_fy = FinancialYear(id=uuid4(), label="FY-next", start_date=date(start.year + 1, 4, 1),
                            end_date=date(start.year + 2, 3, 31), is_active=True)
    async with AsyncSessionLocal() as db:
        db.add(next_fy)
        await db.commit()
    opp = await create_opportunity(seller, seeded_db, provisional_value=100_000, expected_close_date=date.today().isoformat())
    await win(seller, opp["id"], seeded_db)
    later = {"line_item_id": await first_line_id(seller, opp["id"]), "description": "Year 2", "revenue_date": fy_date(2, years_on=1), "revenue_type_id": str(seeded_db["REVENUE_STREAM:Hardware"]),
             "amount": 40_000}
    assert (await seller.post(f"{API}/opportunities/{opp['id']}/revenue", json=later)).status_code == 201

    rows = {r["id"]: r for r in (await head.get(f"{API}/targets", params={"fy_id": str(seeded_db["fy"])})).json()}
    assert rows[sales.json()["id"]]["achievement_usd"] == 100_000
    assert rows[revenue.json()["id"]]["achievement_usd"] == 60_000
    only_sales = (await head.get(f"{API}/targets", params={"fy_id": str(seeded_db["fy"]), "target_type": "sales"})).json()
    assert [r["id"] for r in only_sales] == [sales.json()["id"]]

    # The plan grid shows one type at a time.
    def mine(plan):
        return next(r for r in plan["items"] if r["value_id"] == str(seeded_db["seller"]))

    s_row = mine(await _plan(head, seeded_db, "salesperson", target_type="sales"))
    r_row = mine(await _plan(head, seeded_db, "salesperson", target_type="revenue"))
    assert s_row["annual_target_usd"] == 100_000 and s_row["annual_achievement_usd"] == 100_000
    assert r_row["annual_target_usd"] == 100_000 and r_row["annual_achievement_usd"] == 60_000

    # Dashboards read the target of their measure.
    for measure, booked in (("sales", 100_000), ("revenue", 60_000)):
        perf = (await head.get(f"{API}/dashboards/performance",
                               params={"owner_id": str(seeded_db["seller"]), "measure": measure})).json()
        kpis = {k["key"]: k["value"] for k in perf["kpis"]}
        assert kpis["booked"] == booked and kpis["target"] == 100_000

    # Saving the plan grid touches only its type.
    month = {"value_id": str(seeded_db["seller"]), "month": current_month(), "target_value": None}
    resp = await head.put(f"{API}/targets/plan", json={"target_type": "sales", "fy_id": str(seeded_db["fy"]),
                                                       "dimension": "salesperson", "cells": [month]})
    assert resp.status_code == 200 and resp.json()["changed"] == 1
    left = (await head.get(f"{API}/targets", params={"fy_id": str(seeded_db["fy"])})).json()
    assert [r["target_type"] for r in left] == ["revenue"]
