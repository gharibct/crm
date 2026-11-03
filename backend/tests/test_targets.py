from datetime import date

from tests.helpers import create_opp, current_fy_start, fy_quarter_date, win

URL = "/api/v1/targets"
CR = 10_000_000  # 1 crore


def _target(ids, **overrides) -> dict:
    body = {
        "name": "Unit A FY",
        "fy_id": str(ids["fy"]),
        "status": "Published",
        "annual": 12 * CR,
        "quarters": [2 * CR, 3 * CR, 4 * CR, 3 * CR],
        "org_unit_id": str(ids["unit_a"]),
    }
    body.update(overrides)
    return body


async def test_quarterly_allocations_must_sum_to_annual(manager, seeded_db):
    """Scenario 4: a Sales Manager creates a 12 crore target with validated quarters."""
    bad = await manager.post(URL, json=_target(seeded_db, quarters=[2 * CR, 3 * CR, 4 * CR, 2 * CR]))
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "TARGET_ALLOCATION_MISMATCH"
    ok = await manager.post(URL, json=_target(seeded_db))
    assert ok.status_code == 201, ok.text
    body = ok.json()
    assert body["scope_label"] == "unit_a" and body["achievement"]["won"] == 0 and body["can_edit"] is True


async def test_planning_permissions(manager, manager2, seller, head, seeded_db):
    # Salesperson: not a planning role.
    assert (await seller.post(URL, json=_target(seeded_db))).status_code == 403
    # Manager: only their own units or team members.
    assert (await manager.post(URL, json=_target(seeded_db, org_unit_id=str(seeded_db["unit_b"])))).status_code == 403
    assert (await manager.post(URL, json=_target(seeded_db, org_unit_id=None))).status_code == 403  # entire company
    own_member = _target(seeded_db, org_unit_id=None, salesperson_id=str(seeded_db["seller"]))
    assert (await manager.post(URL, json=own_member)).status_code == 201
    # Head: anything.
    created = (await head.post(URL, json=_target(seeded_db, org_unit_id=None))).json()
    assert created["scope_label"] == "Entire company"
    # Everyone may read; only permitted planners see can_edit.
    listed = {t["id"]: t["can_edit"] for t in (await seller.get(URL)).json()}
    assert created["id"] in listed and listed[created["id"]] is False
    assert (await manager2.patch(f"{URL}/{created['id']}", json={"name": "x"})).status_code == 403


async def test_achievement_updates_when_deal_is_won(seller, manager, seeded_db):
    """Scenario 5: Closed Won updates actual bookings and achievement."""
    target = (await manager.post(URL, json=_target(seeded_db))).json()
    opp = await create_opp(seller, seeded_db, value=3 * CR, expected_close_date=date.today().isoformat())
    open_now = (await manager.get(f"{URL}/{target['id']}")).json()["achievement"]
    assert open_now["open"] == 3 * CR and open_now["won"] == 0

    await win(seller, opp["id"], seeded_db)
    after = (await manager.get(f"{URL}/{target['id']}")).json()["achievement"]
    assert after["won"] == 3 * CR and after["open"] == 0
    assert round(after["pct"]) == 25 and after["remaining"] == 9 * CR


async def test_flexible_target_counts_only_matching_deals(seller, head, seeded_db):
    """Scenario 6: Middle East + Banking only counts deals matching every dimension."""
    ids = seeded_db
    geo, vert = str(ids["dim:Geography"]), str(ids["dim:Vertical"])
    target = (
        await head.post(
            URL,
            json=_target(ids, org_unit_id=None, dimensions={geo: str(ids["val:Middle East"]), vert: str(ids["val:Banking"])}),
        )
    ).json()
    assert target["scope_label"] == "Middle East + Banking"

    match = await create_opp(seller, ids, value=2 * CR, dimensions={geo: str(ids["val:Middle East"]), vert: str(ids["val:Banking"])})
    other_vertical = await create_opp(seller, ids, value=5 * CR, dimensions={geo: str(ids["val:Middle East"]), vert: str(ids["val:Energy"])})
    no_vertical = await create_opp(seller, ids, value=7 * CR, dimensions={geo: str(ids["val:Middle East"])})
    for opp in (match, other_vertical, no_vertical):
        await win(seller, opp["id"], ids)

    assert (await head.get(f"{URL}/{target['id']}")).json()["achievement"]["won"] == 2 * CR


async def test_quarter_buckets_use_closure_date(seller, head, seeded_db):
    from uuid import UUID

    from sqlalchemy import update

    from app.core.db import AsyncSessionLocal
    from app.models.opportunity import Opportunity

    target = (await head.post(URL, json=_target(seeded_db, org_unit_id=None))).json()
    opp = await create_opp(seller, seeded_db, value=1 * CR)
    await win(seller, opp["id"], seeded_db)
    q1 = fy_quarter_date(current_fy_start(), 1)
    async with AsyncSessionLocal() as db:
        await db.execute(update(Opportunity).where(Opportunity.id == UUID(opp["id"])).values(closed_date=q1))
        await db.commit()
    ach = (await head.get(f"{URL}/{target['id']}")).json()["achievement"]
    assert ach["won_by_quarter"] == [1 * CR, 0, 0, 0]


async def test_update_and_delete(head, seeded_db):
    target = (await head.post(URL, json=_target(seeded_db, status="Draft"))).json()
    patched = await head.patch(f"{URL}/{target['id']}", json={"status": "Published", "annual": 10 * CR})
    assert patched.status_code == 422  # quarters no longer add up
    patched = await head.patch(
        f"{URL}/{target['id']}", json={"status": "Published", "annual": 10 * CR, "quarters": [CR, 2 * CR, 3 * CR, 4 * CR]}
    )
    assert patched.status_code == 200 and patched.json()["status"] == "Published"
    assert (await head.delete(f"{URL}/{target['id']}")).status_code == 204
    assert (await head.get(f"{URL}/{target['id']}")).status_code == 404
