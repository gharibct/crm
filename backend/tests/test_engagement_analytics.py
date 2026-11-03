from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.engagement import Activity
from tests.helpers import create_opp, win


def _activity(ids, context_type, context_id, **overrides):
    body = {
        "type_id": str(ids["ACTIVITY_TYPE:Phone Call"]),
        "purpose_id": str(ids["ACTIVITY_PURPOSE:Follow-up"]),
        "subject": "Follow-up call",
        "activity_at": datetime.now(UTC).isoformat(),
        "context_type": context_type,
        "context_id": str(context_id),
    }
    body.update(overrides)
    return body


async def test_activity_context_scope_and_account_timeline(seller, seller2, head, seeded_db):
    ids = seeded_db
    opp = await create_opp(seller, ids)
    on_opp = await seller.post("/api/v1/activities", json=_activity(ids, "opportunity", opp["id"]))
    assert on_opp.status_code == 201 and on_opp.json()["context_label"].endswith("GenAI Assistant")
    on_account = await seller2.post("/api/v1/activities", json=_activity(ids, "account", ids["account"], subject="QBR"))
    assert on_account.status_code == 201
    # seller2 cannot log against a deal they cannot see.
    assert (await seller2.post("/api/v1/activities", json=_activity(ids, "opportunity", opp["id"]))).status_code == 422

    timeline = (await head.get("/api/v1/activities", params={"account_id": str(ids["account"])})).json()
    assert timeline["total"] == 2
    # seller2 sees the account activity but not the one on seller's deal.
    assert [a["subject"] for a in (await seller2.get("/api/v1/activities", params={"account_id": str(ids["account"])})).json()["items"]] == ["QBR"]


async def test_activity_edit_window(seller, seller2, admin, seeded_db):
    act = (await seller.post("/api/v1/activities", json=_activity(seeded_db, "account", seeded_db["account"]))).json()
    assert act["can_edit"] is True
    assert (await seller.patch(f"/api/v1/activities/{act['id']}", json={"subject": "Edited"})).status_code == 200
    # Someone else's activity is read-only for them.
    assert (await seller2.patch(f"/api/v1/activities/{act['id']}", json={"subject": "x"})).status_code == 422
    async with AsyncSessionLocal() as db:
        await db.execute(update(Activity).where(Activity.id == UUID(act["id"])).values(created_at=datetime.now(UTC) - timedelta(days=8)))
        await db.commit()
    locked = await seller.delete(f"/api/v1/activities/{act['id']}")
    assert locked.status_code == 422 and locked.json()["detail"]["code"] == "ACTIVITY_LOCKED"
    assert (await admin.delete(f"/api/v1/activities/{act['id']}")).status_code == 204


async def test_tasks_views_overdue_and_completion(manager, seller, presales, seeded_db):
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    task = (
        await manager.post(
            "/api/v1/tasks",
            json={"title": "Credit check", "due_date": yesterday, "assignee_id": str(seeded_db["presales"]), "department": "Finance"},
        )
    ).json()
    assert task["is_overdue"] is True and task["assignee_name"] == "Presales"
    assert (await presales.get("/api/v1/tasks", params={"view": "mine"})).json()["total"] == 1
    assert (await presales.get("/api/v1/tasks/summary")).json()["my_overdue"] == 1
    assert (await seller.get("/api/v1/tasks")).json()["total"] == 0

    done = (await presales.patch(f"/api/v1/tasks/{task['id']}", json={"status": "Completed"})).json()
    assert done["completed_at"] and done["is_overdue"] is False
    assert (await presales.delete(f"/api/v1/tasks/{task['id']}")).status_code == 403  # only creator / oversight
    assert (await manager.delete(f"/api/v1/tasks/{task['id']}")).status_code == 204


async def test_task_context_must_be_visible(seller2, seller, seeded_db):
    opp = await create_opp(seller, seeded_db)
    body = {"title": "x", "due_date": date.today().isoformat(), "context_type": "opportunity", "context_id": opp["id"]}
    assert (await seller2.post("/api/v1/tasks", json=body)).status_code == 422
    assert (await seller.post("/api/v1/tasks", json=body)).json()["context_label"].startswith("OPP-")


async def test_pipeline_analytics(manager, seller, seeded_db):
    """Scenario 1 + 7: a new deal appears in totals and in the matching drill-down buckets."""
    ids = seeded_db
    geo = str(ids["dim:Geography"])
    soon = (date.today() + timedelta(days=5)).isoformat()
    big = await create_opp(seller, ids, value=20_000_000, expected_close_date=soon)
    await create_opp(seller, ids, value=10_000_000, dimensions={geo: str(ids["val:India"])})
    won = await create_opp(seller, ids, value=5_000_000)
    await win(seller, won["id"], ids)

    body = (await manager.get("/api/v1/analytics/pipeline", params={"by": geo})).json()
    s = body["summary"]
    assert s["open_value"] == 30_000_000 and s["weighted_value"] == 3_000_000 and s["won_value"] == 5_000_000
    prospecting = next(b for b in body["by_stage"] if b["name"] == "Prospecting")
    assert prospecting["count"] == 2
    by_geo = {r["label"]: r for r in body["breakdown"]}
    assert by_geo["Middle East"]["open"] == 20_000_000 and by_geo["Middle East"]["won"] == 5_000_000
    assert body["top_open"][0]["id"] == big["id"]
    assert {a["reason"] for a in body["attention"]} == {"closing_soon", "no_close_date"}
    # Every quarter bucket key works as a drill-down filter.
    for bucket in body["by_quarter"]:
        drilled = (await manager.get("/api/v1/opportunities", params={"quarter": bucket["key"]})).json()
        assert drilled["total"] >= 1

    filtered = (await manager.get("/api/v1/analytics/pipeline", params={"dim": f"{geo}:{ids['val:India']}"})).json()
    assert filtered["summary"]["open_value"] == 10_000_000


async def test_reports_run_for_every_report(head, seller, seeded_db):
    opp = await create_opp(seller, seeded_db)
    await win(seller, opp["id"], seeded_db)
    for report in (await head.get("/api/v1/reports")).json():
        resp = await head.get(f"/api/v1/reports/{report['id']}")
        assert resp.status_code == 200, (report, resp.text)
        assert resp.json()["columns"]
    sales = (await head.get("/api/v1/reports/salespeople")).json()
    assert sales["rows"][0]["name"] == "Seller" and sales["rows"][0]["won"] == 20_000_000
    assert (await head.get("/api/v1/reports/nope")).status_code == 404
