from datetime import date, timedelta

from app.core.db import AsyncSessionLocal
from app.services.notification_scans import scan_opportunities_past_close, scan_tasks_due
from tests.helpers import create_opp, win


async def _task(c, **body):
    resp = await c.post("/api/v1/tasks", json={"title": "Follow up", "due_date": date.today().isoformat(), **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_task_assignment_notifies_assignee_but_not_self(manager, seller, seeded_db):
    await _task(manager)  # self-assigned
    assert (await manager.get("/api/v1/notifications")).json()["total"] == 0

    await _task(manager, assignee_id=str(seeded_db["seller"]))
    inbox = (await seller.get("/api/v1/notifications")).json()
    assert inbox["total"] == 1 and inbox["items"][0]["type"] == "task_assigned"
    assert (await seller.get("/api/v1/notifications/unread-count")).json() == {"unread": 1}


async def test_mark_read_and_read_all(manager, seller, seller2, seeded_db):
    for title in ("a", "b"):
        await _task(manager, title=title, assignee_id=str(seeded_db["seller"]))
    first = (await seller.get("/api/v1/notifications")).json()["items"][0]
    # Someone else's notification looks like it does not exist.
    assert (await seller2.post(f"/api/v1/notifications/{first['id']}/read")).status_code == 404

    assert (await seller.post(f"/api/v1/notifications/{first['id']}/read")).json()["read_at"] is not None
    assert (await seller.get("/api/v1/notifications/unread-count")).json() == {"unread": 1}
    assert (await seller.post("/api/v1/notifications/read-all")).status_code == 204
    assert (await seller.get("/api/v1/notifications", params={"unread_only": True})).json()["total"] == 0


async def test_task_scan_is_idempotent_and_rearms_on_new_due_date(seller):
    soon = date.today() + timedelta(days=1)
    task = await _task(seller, due_date=soon.isoformat())

    async with AsyncSessionLocal() as db:
        assert await scan_tasks_due(db) == 1
        assert await scan_tasks_due(db) == 0
        await db.commit()

    await seller.patch(f"/api/v1/tasks/{task['id']}", json={"due_date": (soon - timedelta(days=3)).isoformat()})
    async with AsyncSessionLocal() as db:
        assert await scan_tasks_due(db) == 1
        await db.commit()

    types = [n["type"] for n in (await seller.get("/api/v1/notifications")).json()["items"]]
    assert sorted(types) == ["task_due_soon", "task_overdue"]


async def test_task_scan_skips_done_and_far_future(seller):
    await _task(seller, due_date=(date.today() + timedelta(days=30)).isoformat())
    await _task(seller, due_date=(date.today() - timedelta(days=3)).isoformat(), status="Completed")
    async with AsyncSessionLocal() as db:
        assert await scan_tasks_due(db) == 0


async def test_past_close_scan_notifies_owner_of_open_deals_only(seller, seeded_db):
    past = (date.today() - timedelta(days=5)).isoformat()
    await create_opp(seller, seeded_db, name="late", expected_close_date=past)
    won = await create_opp(seller, seeded_db, name="won", expected_close_date=past)
    await win(seller, won["id"], seeded_db)
    async with AsyncSessionLocal() as db:
        assert await scan_opportunities_past_close(db) == 1
        assert await scan_opportunities_past_close(db) == 0
        await db.commit()
    types = [n["type"] for n in (await seller.get("/api/v1/notifications")).json()["items"]]
    assert types == ["opportunity_close_overdue"]


async def test_closed_won_notifies_unit_manager_and_head(seller, manager, head, seeded_db):
    opp = await create_opp(seller, seeded_db)
    await win(seller, opp["id"], seeded_db)
    for c in (manager, head):
        assert [n["type"] for n in (await c.get("/api/v1/notifications")).json()["items"]] == ["opportunity_won"]
