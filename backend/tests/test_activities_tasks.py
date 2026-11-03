"""Sales Activities (context, contacts, seven-day window, interaction date) and Tasks
(follow-ups, cross-functional assignment, lifecycle, reassignment, audit)."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.engagement import Activity
from tests.helpers import API, create_opportunity


def _code(resp):
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


def _activity(ids, **overrides):
    body = {"type_id": str(ids["ACTIVITY_TYPE:Customer / Prospect Visit"]), "purpose_id": str(ids["ACTIVITY_PURPOSE:Introduction"]),
            "subject": "Kick-off visit", "context_type": "account", "account_id": str(ids["account"]),
            "activity_at": datetime.now(UTC).isoformat()}
    body.update(overrides)
    return body


async def test_account_activity_needs_approved_account(seller, seeded_db):
    resp = await seller.post(f"{API}/activities", json=_activity(seeded_db, account_id=str(seeded_db["fresh_account"])))
    assert resp.status_code == 422 and _code(resp) == "ACCOUNT_NOT_APPROVED"
    created = (await seller.post(f"{API}/activities", json=_activity(seeded_db))).json()
    assert created["code"].startswith("ACT-") and created["initiative_id"] is None and created["owner_id"] == str(seeded_db["seller"])


async def test_initiative_activity_derives_account_and_appears_on_timeline(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    body = _activity(seeded_db, context_type="initiative", initiative_id=si["id"], account_id=None,
                     contact_ids=[str(seeded_db["contact"])])
    created = (await seller.post(f"{API}/activities", json=body)).json()
    assert created["account_id"] == str(seeded_db["account"]) and created["contacts"][0]["name"] == "Asha Rao"
    timeline = (await seller.get(f"{API}/activities", params={"account_id": str(seeded_db["account"])})).json()
    assert timeline["total"] == 1
    assert (await seller.get(f"{API}/activities", params={"initiative_id": si["id"]})).json()["total"] == 1


async def test_contacts_must_belong_to_the_account(seller, seeded_db):
    other = (await seller.post(f"{API}/contacts", json={"account_id": str(seeded_db["fresh_account"]), "first_name": "Z",
                                                        "last_name": "Q"})).json()
    resp = await seller.post(f"{API}/activities", json=_activity(seeded_db, contact_ids=[other["id"]]))
    assert resp.status_code == 422


async def test_initiative_activity_follows_initiative_scope(seller, seller2, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    created = (await seller.post(f"{API}/activities", json=_activity(seeded_db, context_type="initiative",
                                                                      initiative_id=si["id"], account_id=None))).json()
    assert (await seller2.get(f"{API}/activities/{created['id']}")).status_code == 404
    resp = await seller2.post(f"{API}/activities", json=_activity(seeded_db, context_type="initiative", initiative_id=si["id"], account_id=None))
    assert resp.status_code == 404


async def test_activity_type_counts_follow_filters_and_scope(seller, seller2, head, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    visit, call = seeded_db["ACTIVITY_TYPE:Customer / Prospect Visit"], seeded_db["ACTIVITY_TYPE:Phone Call"]
    for type_id in (visit, visit, call):
        resp = await seller.post(f"{API}/activities", json=_activity(seeded_db, context_type="initiative", initiative_id=si["id"],
                                                                      account_id=None, type_id=str(type_id)))
        assert resp.status_code == 201, resp.text
    await seller.post(f"{API}/activities", json=_activity(seeded_db))  # account-level: not on this initiative

    params = {"initiative_id": si["id"]}
    counts = {c["type_id"]: c["count"] for c in (await seller.get(f"{API}/activities/type-counts", params=params)).json()}
    assert counts == {str(visit): 2, str(call): 1}
    # Same totals as the list it labels, per type.
    listed = (await seller.get(f"{API}/activities", params={**params, "type_id": str(visit)})).json()
    assert listed["total"] == 2
    # Scope: an unrelated salesperson counts nothing; oversight counts everything.
    assert (await seller2.get(f"{API}/activities/type-counts", params=params)).json() == []
    assert sum(c["count"] for c in (await head.get(f"{API}/activities/type-counts", params=params)).json()) == 3


async def test_seven_day_edit_and_delete_window(seller, seller2, admin, seeded_db):
    created = (await seller.post(f"{API}/activities", json=_activity(seeded_db))).json()
    url = f"{API}/activities/{created['id']}"
    assert created["can_edit"] is True
    resp = await seller2.patch(url, json={"subject": "x"})  # account activities are visible, not editable
    assert resp.status_code == 422 and _code(resp) == "ACTIVITY_LOCKED"
    assert (await seller.patch(url, json={"subject": "Visit (updated)"})).status_code == 200
    async with AsyncSessionLocal() as db:
        await db.execute(update(Activity).where(Activity.code == created["code"]).values(
            created_at=datetime.now(UTC) - timedelta(days=8)))
        await db.commit()
    assert _code(await seller.patch(url, json={"subject": "late"})) == "ACTIVITY_LOCKED"
    assert _code(await seller.delete(url)) == "ACTIVITY_LOCKED"
    assert (await admin.patch(url, json={"notes": "admin fix"})).status_code == 200


async def test_deleting_activity_refreshes_last_interaction(seller, seeded_db):
    created = (await seller.post(f"{API}/activities", json=_activity(seeded_db, activity_at="2026-01-10T09:00:00Z"))).json()
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["last_interaction_date"] == "2026-01-10"
    assert (await seller.delete(f"{API}/activities/{created['id']}")).status_code == 204
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["last_interaction_date"] is None


# --- Tasks -------------------------------------------------------------------------------------


async def test_follow_up_tasks_from_an_activity(seller, seeded_db, as_user):
    si = await create_opportunity(seller, seeded_db)
    act = (await seller.post(f"{API}/activities", json=_activity(seeded_db, context_type="initiative", initiative_id=si["id"],
                                                                  account_id=None, follow_up_required=True))).json()
    due = (date.today() + timedelta(days=3)).isoformat()
    for title in ("Send proposal", "Legal review"):
        resp = await seller.post(f"{API}/tasks", json={"title": title, "source_activity_id": act["id"], "due_date": due,
                                                       "assignee_id": str(seeded_db["finance"])})
        assert resp.status_code == 201
    task = resp.json()
    assert task["code"].startswith("TSK-") and task["status"] == "Not Started"
    assert task["account_id"] == str(seeded_db["account"]) and task["initiative_id"] == si["id"]
    assert task["assigned_by"] == str(seeded_db["seller"]) and task["source_activity_label"].startswith(act["code"])
    assert (await seller.get(f"{API}/activities/{act['id']}")).json()["task_count"] == 2
    async with as_user("finance") as c:
        assert (await c.get(f"{API}/tasks", params={"view": "mine"})).json()["total"] == 2


async def test_task_lifecycle_by_assignee_and_assigner(seller, seeded_db, as_user):
    due = (date.today() + timedelta(days=3)).isoformat()
    task = (await seller.post(f"{API}/tasks", json={"title": "Prepare BoQ", "due_date": due,
                                                    "assignee_id": str(seeded_db["presales"])})).json()
    url = f"{API}/tasks/{task['id']}"
    async with as_user("presales") as c:
        assert (await c.patch(url, json={"due_date": "2099-01-01"})).status_code == 403  # assignee: progress only
        assert (await c.patch(url, json={"status": "Cancelled"})).status_code == 403
        assert (await c.patch(url, json={"status": "In Progress", "remarks": "Started"})).json()["status"] == "In Progress"
        done = (await c.patch(url, json={"status": "Completed"})).json()
        assert done["completed_at"] is not None
        assert _code(await c.patch(url, json={"status": "In Progress"})) == "TASK_CLOSED"
    history = (await seller.get(f"{API}/history/task/{task['id']}")).json()
    assert [h["changes"]["status"] for h in history if h["action"] == "task.status"] == [
        ["In Progress", "Completed"], ["Not Started", "In Progress"],
    ]
    # Completing a task never changes the initiative or activity.


async def test_reassignment_records_previous_and_new_owner(seller, seeded_db, as_user):
    due = date.today().isoformat()
    task = (await seller.post(f"{API}/tasks", json={"title": "Credit check", "due_date": due,
                                                    "assignee_id": str(seeded_db["finance"])})).json()
    resp = await seller.patch(f"{API}/tasks/{task['id']}", json={"assignee_id": str(seeded_db["presales"])})
    assert resp.status_code == 200
    history = (await seller.get(f"{API}/history/task/{task['id']}")).json()
    assert history[0]["action"] == "task.reassign"
    assert history[0]["changes"]["assignee_id"] == [str(seeded_db["finance"]), str(seeded_db["presales"])]
    async with as_user("presales") as c:
        assert (await c.get("/api/v1/notifications")).json()["items"][0]["type"] == "task_assigned"
    assert (await seller.patch(f"{API}/tasks/{task['id']}", json={"status": "Cancelled"})).json()["status"] == "Cancelled"


async def test_task_visibility(seller, seller2, manager, seeded_db):
    task = (await seller.post(f"{API}/tasks", json={"title": "Mine", "due_date": date.today().isoformat(),
                                                    "assignee_id": str(seeded_db["seller"])})).json()
    assert (await seller2.get(f"{API}/tasks/{task['id']}")).status_code == 404
    assert (await manager.get(f"{API}/tasks/{task['id']}")).status_code == 200  # team member's task
