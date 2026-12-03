"""Sales Activities (context, contacts, seven-day window, interaction date) and Tasks
(follow-ups, cross-functional assignment, lifecycle, reassignment, audit)."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.access import CorporateTeamMember
from app.models.engagement import Activity
from app.models.opportunity import OpportunityHistory
from app.services.access import rebuild_effective_access
from app.services.accounts import refresh_all_last_interaction
from tests.helpers import API, create_opportunity, win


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
    assert created["code"].startswith("ACT-") and created["opportunity_id"] is None and created["owner_id"] == str(seeded_db["seller"])


async def test_opportunity_activity_derives_account_and_appears_on_timeline(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    body = _activity(seeded_db, context_type="opportunity", opportunity_id=si["id"], account_id=None,
                     contact_ids=[str(seeded_db["contact"])])
    created = (await seller.post(f"{API}/activities", json=body)).json()
    assert created["account_id"] == str(seeded_db["account"]) and created["contacts"][0]["name"] == "Asha Rao"
    timeline = (await seller.get(f"{API}/activities", params={"account_id": str(seeded_db["account"])})).json()
    assert timeline["total"] == 1
    assert (await seller.get(f"{API}/activities", params={"opportunity_id": si["id"]})).json()["total"] == 1


async def test_contacts_must_belong_to_the_account(seller, seeded_db):
    other = (await seller.post(f"{API}/contacts", json={"account_id": str(seeded_db["fresh_account"]), "first_name": "Z",
                                                        "last_name": "Q"})).json()
    resp = await seller.post(f"{API}/activities", json=_activity(seeded_db, contact_ids=[other["id"]]))
    assert resp.status_code == 422


async def test_opportunity_activity_follows_opportunity_scope(seller, seller2, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    created = (await seller.post(f"{API}/activities", json=_activity(seeded_db, context_type="opportunity",
                                                                      opportunity_id=si["id"], account_id=None))).json()
    assert (await seller2.get(f"{API}/activities/{created['id']}")).status_code == 404
    resp = await seller2.post(f"{API}/activities", json=_activity(seeded_db, context_type="opportunity", opportunity_id=si["id"], account_id=None))
    assert resp.status_code == 404


async def test_activity_type_counts_follow_filters_and_scope(seller, seller2, head, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    visit, call = seeded_db["ACTIVITY_TYPE:Customer / Prospect Visit"], seeded_db["ACTIVITY_TYPE:Phone Call"]
    for type_id in (visit, visit, call):
        resp = await seller.post(f"{API}/activities", json=_activity(seeded_db, context_type="opportunity", opportunity_id=si["id"],
                                                                      account_id=None, type_id=str(type_id)))
        assert resp.status_code == 201, resp.text
    await seller.post(f"{API}/activities", json=_activity(seeded_db))  # account-level: not on this opportunity

    params = {"opportunity_id": si["id"]}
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


async def test_interaction_flag_change_rederives_last_interaction(seller, admin, seeded_db):
    """Last Interaction is calculated from activities: un-flagging a type as an interaction (or
    flagging it again) re-derives every account at once, not at the next daily scan."""
    await seller.post(f"{API}/activities", json=_activity(seeded_db, activity_at="2026-01-10T09:00:00Z"))
    account_url = f"{API}/accounts/{seeded_db['account']}"
    assert (await seller.get(account_url)).json()["last_interaction_date"] == "2026-01-10"
    type_url = f"{API}/config/lookups/{seeded_db['ACTIVITY_TYPE:Customer / Prospect Visit']}"
    assert (await admin.patch(type_url, json={"is_interaction": False})).status_code == 200
    assert (await seller.get(account_url)).json()["last_interaction_date"] is None
    assert (await admin.patch(type_url, json={"is_interaction": True})).status_code == 200
    assert (await seller.get(account_url)).json()["last_interaction_date"] == "2026-01-10"


async def test_deleting_activity_refreshes_last_interaction(seller, seeded_db):
    created = (await seller.post(f"{API}/activities", json=_activity(seeded_db, activity_at="2026-01-10T09:00:00Z"))).json()
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["last_interaction_date"] == "2026-01-10"
    assert (await seller.delete(f"{API}/activities/{created['id']}")).status_code == 204
    assert (await seller.get(f"{API}/accounts/{seeded_db['account']}")).json()["last_interaction_date"] is None


# --- Activities page: Mine / My teams / Everyone, Period, summary tiles --------------------------


def _ago(days: int) -> str:
    return (datetime.now(UTC) - timedelta(days=days)).isoformat()


async def _log(c, ids, **overrides) -> dict:
    resp = await c.post(f"{API}/activities", json=_activity(ids, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _total(c, **params) -> int:
    resp = await c.get(f"{API}/activities", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()["total"]


async def test_who_narrows_within_visibility(seller, seller2, manager, head, seeded_db):
    # Account-level activities are visible to everyone, so only `who` tells them apart.
    for c in (seller, seller2, manager):
        await _log(c, seeded_db)
    assert await _total(seller, who="mine") == 1
    # "My team" = the caller and everyone reporting to them: a salesperson's is their own work only.
    assert await _total(seller, who="team") == 1
    assert await _total(manager, who="team") == 2
    assert await _total(seller, who="all") == 3 and await _total(seller) == 3
    # The Sales Head's branch is the whole organization.
    assert await _total(head, who="team") == 3
    counts = (await manager.get(f"{API}/activities/type-counts", params={"who": "team"})).json()
    assert sum(c["count"] for c in counts) == 2
    assert (await seller.get(f"{API}/activities", params={"who": "others"})).status_code == 422


async def test_who_never_widens_visibility(seller, manager2, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    await _log(seller, seeded_db, context_type="opportunity", opportunity_id=si["id"], account_id=None)
    # A peer branch's manager can't see seller's opportunity activity under any `who`.
    for who in ("mine", "team", "all"):
        assert await _total(manager2, who=who) == 0


async def test_period_is_resolved_on_the_server(seller, seeded_db):
    await _log(seller, seeded_db, activity_at=_ago(0))
    await _log(seller, seeded_db, activity_at=_ago(100))
    assert await _total(seller, period="this_week") == 1
    assert await _total(seller, period="last_60") == 1
    assert await _total(seller, period="all") == 2
    # A named period wins over stray dates; custom uses them.
    old = (date.today() - timedelta(days=100)).isoformat()
    assert await _total(seller, period="this_month", date_from=old, date_to=old) == 1
    assert await _total(seller, period="custom", date_from=old, date_to=old) == 1
    counts = (await seller.get(f"{API}/activities/type-counts", params={"period": "last_60"})).json()
    assert sum(c["count"] for c in counts) == 1
    assert (await seller.get(f"{API}/activities", params={"period": "yesterday"})).status_code == 422


async def test_summary_tiles(seller, seller2, manager, seeded_db):
    empty = (await seller.get(f"{API}/activities/summary", params={"who": "mine"})).json()
    # ABC Bank (Approved, owned by seller) has never been contacted; Fresh Co isn't Approved.
    assert empty["quiet_accounts"] == 1 and empty["quiet_account_names"] == ["ABC Bank"] and empty["this_week"] == 0

    act = await _log(seller, seeded_db, activity_at=_ago(0))
    await _log(seller, seeded_db, activity_at=_ago(20))
    await _log(seller, seeded_db, activity_at=_ago(45))  # outside both windows
    await _log(seller, seeded_db, activity_at=(datetime.now(UTC) + timedelta(days=3)).isoformat())  # planned: not counted
    await _log(seller2, seeded_db, activity_at=_ago(0))
    resp = await seller.post(f"{API}/tasks", json={"title": "Send proposal", "source_activity_id": act["id"],
                                                   "due_date": date.today().isoformat(), "assignee_id": str(seeded_db["seller"])})
    assert resp.status_code == 201

    mine = (await seller.get(f"{API}/activities/summary", params={"who": "mine"})).json()
    assert mine == {"this_week": 1, "this_week_accounts": 1, "last_30_days": 2, "last_30_days_accounts": 1,
                    "quiet_accounts": 0, "quiet_account_names": [], "follow_ups_created": 1}
    everyone = (await seller.get(f"{API}/activities/summary", params={"who": "all"})).json()
    assert everyone["this_week"] == 2 and everyone["last_30_days"] == 3
    # A manager's team view covers the seller's work and accounts; their own covers nothing.
    team = (await manager.get(f"{API}/activities/summary", params={"who": "team"})).json()
    assert team["last_30_days"] == 2 and team["follow_ups_created"] == 1
    own = (await manager.get(f"{API}/activities/summary", params={"who": "mine"})).json()
    assert own["last_30_days"] == 0 and own["quiet_accounts"] == 0


# --- Tasks -------------------------------------------------------------------------------------


async def test_follow_up_tasks_from_an_activity(seller, seeded_db, as_user):
    si = await create_opportunity(seller, seeded_db)
    act = (await seller.post(f"{API}/activities", json=_activity(seeded_db, context_type="opportunity", opportunity_id=si["id"],
                                                                  account_id=None, follow_up_required=True))).json()
    due = (date.today() + timedelta(days=3)).isoformat()
    for title in ("Send proposal", "Legal review"):
        resp = await seller.post(f"{API}/tasks", json={"title": title, "source_activity_id": act["id"], "due_date": due,
                                                       "assignee_id": str(seeded_db["finance"])})
        assert resp.status_code == 201
    task = resp.json()
    assert task["code"].startswith("TSK-") and task["status"] == "Not Started"
    assert task["account_id"] == str(seeded_db["account"]) and task["opportunity_id"] == si["id"]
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
        assert (await c.patch(url, json={"status": "In Progress", "description": "Started"})).json()["status"] == "In Progress"
        done = (await c.patch(url, json={"status": "Completed"})).json()
        assert done["completed_at"] is not None
        assert _code(await c.patch(url, json={"status": "In Progress"})) == "TASK_CLOSED"
    history = (await seller.get(f"{API}/history/task/{task['id']}")).json()
    assert [h["changes"]["status"] for h in history if h["action"] == "task.status"] == [
        ["In Progress", "Completed"], ["Not Started", "In Progress"],
    ]
    # Completing a task never changes the opportunity or activity.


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
    cancelled = (await seller.patch(f"{API}/tasks/{task['id']}", json={"status": "Cancelled", "closing_note": "Not needed"})).json()
    assert cancelled["status"] == "Cancelled" and cancelled["closing_note"] == "Not needed"


async def test_task_visibility(seller, seller2, manager, seeded_db):
    task = (await seller.post(f"{API}/tasks", json={"title": "Mine", "due_date": date.today().isoformat(),
                                                    "assignee_id": str(seeded_db["seller"])})).json()
    assert (await seller2.get(f"{API}/tasks/{task['id']}")).status_code == 404
    assert (await manager.get(f"{API}/tasks/{task['id']}")).status_code == 200  # team member's task


# --- Log activity drawer: next step and follow-up task (decision 2026-11-04) ------------------


def _opportunity_activity(ids, si_id, **overrides):
    return _activity(ids, context_type="opportunity", opportunity_id=si_id, account_id=None, **overrides)


async def test_logging_an_activity_updates_the_opportunity_next_step(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    follow_up = (date.today() + timedelta(days=5)).isoformat()
    resp = await seller.post(f"{API}/activities", json=_opportunity_activity(
        seeded_db, si["id"], next_step_update={"next_step": "  Send revised proposal ", "next_follow_up_date": follow_up}))
    assert resp.status_code == 201, resp.text
    after = (await seller.get(f"{API}/opportunities/{si['id']}")).json()
    assert after["next_step"] == "Send revised proposal" and after["next_follow_up_date"] == follow_up
    history = (await seller.get(f"{API}/history/opportunity/{si['id']}")).json()
    row = next(h for h in history if h["action"] == "opportunity.update")
    assert row["changes"]["next_step"] == ["Schedule a discovery call", "Send revised proposal"]


async def test_next_step_update_needs_an_editable_open_opportunity(seller, finance, seeded_db):
    si = await create_opportunity(seller, seeded_db)
    update = {"next_step": "Call back"}
    # Account-level activities have no opportunity to update.
    assert (await seller.post(f"{API}/activities", json=_activity(seeded_db, next_step_update=update))).status_code == 422
    # Read-only (all-data) visibility may log on the opportunity, but not change its next step. Finance joins the
    # all-data team (the Administrator now sees and edits everything through lead/opportunity.edit_all).
    async with AsyncSessionLocal() as db:
        db.add(CorporateTeamMember(id=uuid4(), team_id=seeded_db["team:exec"], user_id=seeded_db["finance"]))
        await rebuild_effective_access(db)
        await db.commit()
    assert (await finance.post(f"{API}/activities", json=_opportunity_activity(seeded_db, si["id"]))).status_code == 201
    resp = await finance.post(f"{API}/activities", json=_opportunity_activity(seeded_db, si["id"], subject="With update",
                                                                            next_step_update=update))
    assert resp.status_code == 403
    # Nothing was saved: the activity and the update are one transaction.
    listed = (await seller.get(f"{API}/activities", params={"opportunity_id": si["id"], "search": "With update"})).json()
    assert listed["total"] == 0
    # Closed opportunities can't be edited (rule 9), so their next step can't change either.
    await win(seller, si["id"], seeded_db)
    resp = await seller.post(f"{API}/activities", json=_opportunity_activity(seeded_db, si["id"], next_step_update=update))
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"
    # After Closed Won no activity can be logged on it at all (decision 2026-12-03: only revenue and attachments).
    resp = await seller.post(f"{API}/activities", json=_opportunity_activity(seeded_db, si["id"]))
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


async def test_follow_up_task_is_created_with_the_activity(seller, seeded_db, as_user):
    si = await create_opportunity(seller, seeded_db)
    due = (date.today() + timedelta(days=3)).isoformat()
    act = (await seller.post(f"{API}/activities", json=_opportunity_activity(
        seeded_db, si["id"], follow_up_task={"title": "Send meeting minutes", "assignee_id": str(seeded_db["presales"]),
                                             "due_date": due}))).json()
    assert act["follow_up_required"] is True and act["task_count"] == 1
    tasks = (await seller.get(f"{API}/tasks", params={"source_activity_id": act["id"]})).json()["items"]
    assert tasks[0]["title"] == "Send meeting minutes" and tasks[0]["opportunity_id"] == si["id"]
    assert tasks[0]["assignee_id"] == str(seeded_db["presales"]) and tasks[0]["due_date"] == due
    async with as_user("presales") as c:
        assert (await c.get("/api/v1/notifications")).json()["items"][0]["type"] == "task_assigned"
    # An invalid task (unknown assignee) rolls the whole log back.
    resp = await seller.post(f"{API}/activities", json=_opportunity_activity(
        seeded_db, si["id"], subject="Rolled back",
        follow_up_task={"title": "X", "assignee_id": "00000000-0000-0000-0000-000000000000", "due_date": due}))
    assert resp.status_code == 422
    assert (await seller.get(f"{API}/activities", params={"search": "Rolled back"})).json()["total"] == 0


# --- Task drawer: closing note and usual assignee (decision 2026-11-04) -----------------------


async def test_cancelling_needs_a_reason_and_completing_keeps_the_outcome(seller, seeded_db, as_user):
    due = date.today().isoformat()

    async def new_task(title: str) -> str:
        return (await seller.post(f"{API}/tasks", json={"title": title, "due_date": due,
                                                        "assignee_id": str(seeded_db["presales"])})).json()["id"]

    first = await new_task("Update BoQ")
    resp = await seller.patch(f"{API}/tasks/{first}", json={"status": "Cancelled"})
    assert resp.status_code == 422 and _code(resp) == "REASON_REQUIRED"
    resp = await seller.patch(f"{API}/tasks/{first}", json={"status": "Cancelled", "closing_note": "  "})
    assert _code(resp) == "REASON_REQUIRED"
    # An outcome is recorded only together with the move to Completed / Cancelled.
    assert (await seller.patch(f"{API}/tasks/{first}", json={"closing_note": "Early note"})).status_code == 422
    second = await new_task("Send meeting minutes")
    third = await new_task("Arrange reference call")
    async with as_user("presales") as c:  # the assignee completes, optionally with an outcome
        resp = await c.patch(f"{API}/tasks/{second}", json={"status": "Completed", "closing_note": "Minutes sent to Asha"})
        assert resp.json()["status"] == "Completed" and resp.json()["closing_note"] == "Minutes sent to Asha"
        assert (await c.patch(f"{API}/tasks/{third}", json={"status": "Completed"})).json()["closing_note"] is None
    history = (await seller.get(f"{API}/history/task/{second}")).json()
    assert history[0]["changes"]["closing_note"] == [None, "Minutes sent to Asha"]


async def test_usual_assignee_is_the_most_frequent_active_person(seller, presales, admin, seeded_db):
    due = date.today().isoformat()
    url = f"{API}/tasks/usual-assignee"
    for title, who in (("Credit check", "finance"), ("credit check ", "finance"), ("Credit check", "presales"),
                       ("Contract redlines", "presales")):
        resp = await seller.post(f"{API}/tasks", json={"title": title, "due_date": due, "assignee_id": str(seeded_db[who])})
        assert resp.status_code == 201
    # Case and outer spaces are ignored; anyone may ask (a team habit, not a task list).
    usual = (await presales.get(url, params={"title": "CREDIT CHECK"})).json()
    assert usual["user_id"] == str(seeded_db["finance"]) and usual["task_count"] == 2
    # One task is not a habit.
    assert (await presales.get(url, params={"title": "Contract redlines"})).json() is None
    assert (await presales.get(url, params={"title": "Unknown"})).json() is None
    # Deactivated people are never suggested.
    assert (await admin.put(f"{API}/users/{seeded_db['finance']}", json={"is_active": False})).status_code == 200
    assert (await presales.get(url, params={"title": "Credit check"})).json() is None



# --- Review decisions 2026-11-04 ------------------------------------------------------------


async def test_activity_cannot_predate_its_opportunity(seller, seeded_db):
    si = await create_opportunity(seller, seeded_db)  # created today
    last_week = (datetime.now(UTC) - timedelta(days=7)).isoformat()
    resp = await seller.post(f"{API}/activities", json=_opportunity_activity(seeded_db, si["id"], activity_at=last_week))
    assert resp.status_code == 422 and _code(resp) == "ACTIVITY_BEFORE_RECORD"
    # Account-level activities have no such check; planned (future) ones are fine.
    assert (await seller.post(f"{API}/activities", json=_activity(seeded_db, activity_at=last_week))).status_code == 201
    future = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    created = (await seller.post(f"{API}/activities", json=_opportunity_activity(seeded_db, si["id"], activity_at=future))).json()
    assert _code(await seller.patch(f"{API}/activities/{created['id']}", json={"activity_at": last_week})) == "ACTIVITY_BEFORE_RECORD"
    # A back-dated first stage moves the start, so the same date is now accepted.
    async with AsyncSessionLocal() as db:
        await db.execute(update(OpportunityHistory).where(OpportunityHistory.opportunity_id == UUID(si["id"])).values(
            effective_date=date.today() - timedelta(days=30)))
        await db.commit()
    assert (await seller.patch(f"{API}/activities/{created['id']}", json={"activity_at": last_week})).status_code == 200


async def test_planned_activities_count_as_interaction_only_once_past(seller, seeded_db):
    account_url = f"{API}/accounts/{seeded_db['account']}"
    tomorrow = datetime.now(UTC) + timedelta(days=1)
    assert (await seller.post(f"{API}/activities", json=_activity(seeded_db, activity_at=tomorrow.isoformat()))).status_code == 201
    assert (await seller.get(account_url)).json()["last_interaction_date"] is None
    # The daily job picks it up once the date has passed.
    async with AsyncSessionLocal() as db:
        assert await refresh_all_last_interaction(db, now=tomorrow + timedelta(hours=1)) == 1
        await db.commit()
    assert (await seller.get(account_url)).json()["last_interaction_date"] == tomorrow.date().isoformat()


async def test_details_stay_editable_on_a_closed_task(seller, seeded_db):
    task = (await seller.post(f"{API}/tasks", json={"title": "Credit check", "due_date": date.today().isoformat(),
                                                    "assignee_id": str(seeded_db["finance"]), "description": "Rating A"})).json()
    assert "remarks" not in task and task["description"] == "Rating A"
    url = f"{API}/tasks/{task['id']}"
    await seller.patch(url, json={"status": "Cancelled", "closing_note": "Customer withdrew"})
    assert (await seller.patch(url, json={"description": "Rating A (expired)"})).json()["description"] == "Rating A (expired)"
    assert _code(await seller.patch(url, json={"title": "x"})) == "TASK_CLOSED"


async def test_my_open_tasks_view(seller, seeded_db, as_user):
    due = date.today().isoformat()
    ids = []
    for title in ("One", "Two"):
        ids.append((await seller.post(f"{API}/tasks", json={"title": title, "due_date": due,
                                                            "assignee_id": str(seeded_db["presales"])})).json()["id"])
    async with as_user("presales") as c:
        await c.patch(f"{API}/tasks/{ids[0]}", json={"status": "Completed"})
        assert [t["title"] for t in (await c.get(f"{API}/tasks", params={"view": "mine_open"})).json()["items"]] == ["Two"]
        assert (await c.get(f"{API}/tasks", params={"view": "mine"})).json()["total"] == 2


# --- Tasks page: view tiles, groups, open / closed, days overdue ------------------------------


async def _task(c, ids, title: str, assignee: str, due_in: int) -> dict:
    resp = await c.post(f"{API}/tasks", json={"title": title, "assignee_id": str(ids[assignee]),
                                              "due_date": (date.today() + timedelta(days=due_in)).isoformat()})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _titles(c, **params) -> list[str]:
    resp = await c.get(f"{API}/tasks", params=params)
    assert resp.status_code == 200, resp.text
    return [t["title"] for t in resp.json()["items"]]


async def test_tasks_page_views_groups_and_tiles(seller, seller2, manager, seeded_db):
    await _task(seller, seeded_db, "Late", "seller", -5)
    await _task(seller, seeded_db, "Given", "finance", 0)
    await _task(seller, seeded_db, "Later", "seller", 30)
    done = await _task(seller, seeded_db, "Done", "seller", -2)
    assert (await seller.patch(f"{API}/tasks/{done['id']}", json={"status": "Completed"})).status_code == 200

    tiles = (await seller.get(f"{API}/tasks/summary")).json()
    assert {k: tiles[k] for k in ("my_open", "my_overdue", "given_open", "overdue", "oldest_overdue_days", "due_this_week", "open")} == {
        "my_open": 2, "my_overdue": 1, "given_open": 1, "overdue": 1, "oldest_overdue_days": 5, "due_this_week": 1, "open": 3}

    # Group headers follow the view; closed tasks are counted apart from the open groups.
    assert (await seller.get(f"{API}/tasks/groups", params={"view": "mine"})).json() == {"overdue": 1, "today": 0, "later": 1, "closed": 1}
    assert (await seller.get(f"{API}/tasks/groups", params={"view": "all"})).json() == {"overdue": 1, "today": 1, "later": 1, "closed": 1}

    late = (await seller.get(f"{API}/tasks", params={"view": "team_overdue", "state": "open"})).json()["items"]
    assert [t["title"] for t in late] == ["Late"] and late[0]["days_overdue"] == 5
    assert await _titles(seller, view="team_overdue", state="closed") == ["Done"]
    assert await _titles(seller, view="week", state="open") == ["Given"]
    assert await _titles(seller, view="given") == ["Given"]
    # Open work by due date, most overdue first.
    assert await _titles(seller, view="all", state="open") == ["Late", "Given", "Later"]
    assert (await seller.get(f"{API}/tasks", params={"view": "everything"})).status_code == 422

    # Scope: another team sees none of it; the seller's manager sees all of it.
    other = (await seller2.get(f"{API}/tasks/summary")).json()
    assert other["open"] == 0 and other["overdue"] == 0
    assert (await seller2.get(f"{API}/tasks/groups", params={"view": "all"})).json() == {"overdue": 0, "today": 0, "later": 0, "closed": 0}
    team = (await manager.get(f"{API}/tasks/summary")).json()
    assert team["open"] == 3 and team["overdue"] == 1 and team["my_open"] == 0


async def test_tasks_table_sort_puts_open_tasks_first(seller, seller2, seeded_db):
    await _task(seller, seeded_db, "beta", "seller", 3)
    await _task(seller, seeded_db, "Alpha", "finance", 10)
    await _task(seller, seeded_db, "Gamma", "seller", -4)
    done = await _task(seller, seeded_db, "Aardvark", "seller", -9)
    assert (await seller.patch(f"{API}/tasks/{done['id']}", json={"status": "Completed"})).status_code == 200
    started = await _task(seller, seeded_db, "Delta", "seller", 20)
    assert (await seller.patch(f"{API}/tasks/{started['id']}", json={"status": "In Progress"})).status_code == 200

    # Without state both open and closed come back; sorted, the closed task stays at the end.
    assert await _titles(seller, view="all", sort="due") == ["Gamma", "beta", "Alpha", "Delta", "Aardvark"]
    assert await _titles(seller, view="all", sort="title") == ["Alpha", "beta", "Delta", "Gamma", "Aardvark"]
    status_order = await _titles(seller, view="all", sort="status")
    assert status_order[-2:] == ["Delta", "Aardvark"] and set(status_order[:3]) == {"Gamma", "beta", "Alpha"}
    by_assignee = (await seller.get(f"{API}/tasks", params={"view": "all", "sort": "assignee"})).json()["items"]
    names = [t["assignee_name"].lower() for t in by_assignee if t["status"] != "Completed"]
    assert names == sorted(names) and by_assignee[-1]["title"] == "Aardvark"
    # Paging follows the same order, and the open state filter still applies.
    page2 = (await seller.get(f"{API}/tasks", params={"view": "all", "sort": "due", "skip": 2, "limit": 2})).json()
    assert [t["title"] for t in page2["items"]] == ["Alpha", "Delta"] and page2["total"] == 5
    assert await _titles(seller, view="all", state="open", sort="title") == ["Alpha", "beta", "Delta", "Gamma"]

    assert (await seller.get(f"{API}/tasks", params={"sort": "priority"})).status_code == 422
    # Sorting never widens visibility: another team still sees none of these.
    assert await _titles(seller2, view="all", sort="title") == []
