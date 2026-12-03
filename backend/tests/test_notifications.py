from datetime import date, timedelta

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.engagement import Task
from app.services.notification_scans import scan_opportunities_past_close, scan_tasks_due
from tests.helpers import create_opportunity, win


async def _task(c, assignee, **body):
    resp = await c.post("/api/v1/tasks", json={"title": "Follow up", "due_date": date.today().isoformat(),
                                               "assignee_id": str(assignee), **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_task_assignment_notifies_assignee_but_not_self(manager, seller, seeded_db):
    await _task(manager, seeded_db["manager"])  # self-assigned
    assert (await manager.get("/api/v1/notifications")).json()["total"] == 0

    await _task(manager, seeded_db["seller"])
    inbox = (await seller.get("/api/v1/notifications")).json()
    assert inbox["total"] == 1 and inbox["items"][0]["type"] == "task_assigned"
    assert (await seller.get("/api/v1/notifications/unread-count")).json() == {"unread": 1}


async def test_mark_read_and_read_all(manager, seller, seller2, seeded_db):
    for title in ("a", "b"):
        await _task(manager, seeded_db["seller"], title=title)
    first = (await seller.get("/api/v1/notifications")).json()["items"][0]
    # Someone else's notification looks like it does not exist.
    assert (await seller2.post(f"/api/v1/notifications/{first['id']}/read")).status_code == 404

    assert (await seller.post(f"/api/v1/notifications/{first['id']}/read")).json()["read_at"] is not None
    assert (await seller.get("/api/v1/notifications/unread-count")).json() == {"unread": 1}
    assert (await seller.post("/api/v1/notifications/read-all")).status_code == 204
    assert (await seller.get("/api/v1/notifications", params={"unread_only": True})).json()["total"] == 0


async def test_task_scan_is_idempotent_and_rearms_on_new_due_date(seller, seeded_db):
    soon = date.today() + timedelta(days=1)
    task = await _task(seller, seeded_db["seller"], due_date=soon.isoformat())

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


async def test_task_scan_skips_done_and_far_future(seller, seeded_db):
    await _task(seller, seeded_db["seller"], due_date=(date.today() + timedelta(days=30)).isoformat())
    done = await _task(seller, seeded_db["seller"], due_date=(date.today() - timedelta(days=3)).isoformat())
    assert (await seller.patch(f"/api/v1/tasks/{done['id']}", json={"status": "Completed"})).status_code == 200
    async with AsyncSessionLocal() as db:
        assert await scan_tasks_due(db) == 0


async def test_past_close_scan_notifies_owner_of_open_opportunities_only(seller, seeded_db):
    past = (date.today() - timedelta(days=5)).isoformat()
    await create_opportunity(seller, seeded_db, name="late", expected_close_date=past)
    won = await create_opportunity(seller, seeded_db, name="won", expected_close_date=past)
    await win(seller, won["id"], seeded_db)
    async with AsyncSessionLocal() as db:
        assert await scan_opportunities_past_close(db) == 1
        assert await scan_opportunities_past_close(db) == 0
        await db.commit()
    types = [n["type"] for n in (await seller.get("/api/v1/notifications")).json()["items"]]
    assert types == ["opportunity_close_overdue"]


async def test_closed_won_notifies_team_manager_and_head(seller, manager, manager2, head, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    await win(seller, si["id"], seeded_db)
    for c in (manager, head):
        assert [n["type"] for n in (await c.get("/api/v1/notifications")).json()["items"]] == ["opportunity_won"]
    assert (await manager2.get("/api/v1/notifications")).json()["total"] == 0


async def test_overdue_task_flag_and_filter(seller, seeded_db):
    task = await _task(seller, seeded_db["seller"])
    async with AsyncSessionLocal() as db:
        await db.execute(update(Task).where(Task.code == task["code"]).values(due_date=date.today() - timedelta(days=2)))
        await db.commit()
    listed = (await seller.get("/api/v1/tasks", params={"overdue": True})).json()
    assert listed["total"] == 1 and listed["items"][0]["is_overdue"] is True
    assert (await seller.get("/api/v1/tasks/summary")).json()["my_overdue"] == 1
