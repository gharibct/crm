"""Sales Targets & Allocation: single-dimension quarterly targets (geography, region, salesperson or a
classification value), one per value per quarter, planning permissions, Target vs Achievement, the
per-dimension plan grid and its bulk save, and audited revisions."""

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.models.audit import UserActivityLog
from tests.helpers import API, create_opportunity, current_quarter, lose, win


def _target(ids, dimension="salesperson", value_key="seller", **overrides):
    body = {"fy_id": str(ids["fy"]), "quarter": current_quarter(), "dimension": dimension,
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
    assert created["value_id"] == str(seeded_db["seller"]) and created["period_label"].startswith(f"Q{current_quarter()}")
    # A second target for the same value and quarter is refused.
    dup = await head.post(f"{API}/targets", json=_target(seeded_db, target_value=1))
    assert dup.status_code == 422 and dup.json()["detail"]["code"] == "TARGET_EXISTS"
    # The value must belong to the dimension.
    assert (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "reg:UAE"))).status_code == 422
    assert (await head.post(f"{API}/targets", json=_cls(seeded_db, "val:BANKING"))).status_code == 422  # not an SBU value
    assert (await head.post(f"{API}/targets", json=_target(seeded_db, "team", "team_a"))).status_code == 422  # no team targets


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
    await win(seller, won["id"], seeded_db)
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


async def test_target_currency_converts_to_usd(head, seeded_db):
    created = (await head.post(f"{API}/targets", json=_target(seeded_db, currency="INR", target_value=10_000_000))).json()
    assert round(created["target_usd"]) == 120_000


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
    assert len((await head.get(f"{API}/targets", params={"quarter": current_quarter()})).json()) == 2


async def test_plan_grid_lists_every_value_with_quarters_and_annual(head, seller, seeded_db):
    for q in (1, 2, 3, 4):
        await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", quarter=q, target_value=100_000))
    won = await create_opportunity(seller, seeded_db, provisional_value=60_000)
    await win(seller, won["id"], seeded_db)

    page = await _plan(seller, seeded_db, "geography")
    assert page["total"] == 2  # both geographies, with or without targets
    me = next(r for r in page["items"] if r["value_id"] == str(seeded_db["geo:ME"]))
    assert [c["target_value"] for c in me["quarters"]] == [100_000] * 4
    assert me["annual_target_usd"] == 400_000 and me["annual_achievement_usd"] == 60_000 and me["achievement_pct"] == 15.0
    assert me["quarters"][current_quarter() - 1]["achievement_usd"] == 60_000
    india = next(r for r in page["items"] if r["value_id"] == str(seeded_db["geo:IN"]))
    assert india["annual_target_usd"] is None and all(c["target_id"] is None for c in india["quarters"])
    assert not me["can_edit"]  # a salesperson reads but never plans

    regions = await _plan(head, seeded_db, "region", search="uae")
    assert [r["label"] for r in regions["items"]] == ["UAE"] and regions["items"][0]["sub"] == "Middle East"
    sbu = await _plan(head, seeded_db, "classification", classification_id=str(seeded_db["cls:SBU"]), limit=1)
    assert sbu["total"] > 1 and len(sbu["items"]) == 1 and sbu["items"][0]["can_edit"]
    people = await _plan(head, seeded_db, "salesperson")
    assert any(r["value_id"] == str(seeded_db["seller"]) for r in people["items"])
    missing = await head.get(f"{API}/targets/plan", params={"fy_id": str(seeded_db["fy"]), "dimension": "classification"})
    assert missing.status_code == 422


async def test_plan_save_creates_revises_and_deletes(head, seeded_db):
    existing = (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", quarter=1))).json()
    old = (await head.post(f"{API}/targets", json=_target(seeded_db, "geography", "geo:ME", quarter=2))).json()
    me, india = str(seeded_db["geo:ME"]), str(seeded_db["geo:IN"])
    body = {"fy_id": str(seeded_db["fy"]), "dimension": "geography", "currency": "USD", "cells": [
        {"value_id": me, "quarter": 1, "target_value": 260_000, "remarks": "Stretch"},  # revise value + remarks
        {"value_id": me, "quarter": 2, "target_value": None},  # delete
        {"value_id": india, "quarter": 3, "target_value": 90_000},  # create
        {"value_id": india, "quarter": 4, "target_value": None},  # nothing to delete
    ]}
    resp = await head.put(f"{API}/targets/plan", json=body)
    assert resp.status_code == 200 and resp.json()["changed"] == 3
    row = {r["value_id"]: r for r in (await _plan(head, seeded_db, "geography"))["items"]}
    assert [c["target_value"] for c in row[me]["quarters"]][:2] == [260_000, None]
    assert row[me]["quarters"][0]["target_id"] == existing["id"] and row[me]["quarters"][0]["remarks"] == "Stretch"
    # Remarks alone are a revision; an unchanged cell is not.
    same = {**body, "cells": [{"value_id": me, "quarter": 1, "target_value": 260_000}]}
    assert (await head.put(f"{API}/targets/plan", json=same)).json()["changed"] == 0
    note = {**body, "cells": [{"value_id": me, "quarter": 1, "target_value": 260_000, "remarks": "Agreed"}]}
    assert (await head.put(f"{API}/targets/plan", json=note)).json()["changed"] == 1
    assert row[india]["quarters"][2]["target_value"] == 90_000
    assert (await head.get(f"{API}/targets/{old['id']}")).status_code == 404
    async with AsyncSessionLocal() as db:
        actions = list((await db.execute(select(UserActivityLog.action).where(UserActivityLog.action.like("target.%")))).scalars())
    assert actions.count("target.update") == 2 and actions.count("target.delete") == 1 and actions.count("target.create") == 3


async def test_plan_save_is_all_or_nothing(manager, seeded_db):
    body = {"fy_id": str(seeded_db["fy"]), "dimension": "salesperson", "cells": [
        {"value_id": str(seeded_db["seller"]), "quarter": 1, "target_value": 50_000},  # own team member
        {"value_id": str(seeded_db["seller2"]), "quarter": 1, "target_value": 50_000},  # another team
    ]}
    assert (await manager.put(f"{API}/targets/plan", json=body)).status_code == 403
    rows = (await _plan(manager, seeded_db, "salesperson"))["items"]
    mine = next(r for r in rows if r["value_id"] == str(seeded_db["seller"]))
    assert mine["quarters"][0]["target_id"] is None and mine["can_edit"]
    other = next(r for r in rows if r["value_id"] == str(seeded_db["seller2"]))
    assert not other["can_edit"]
