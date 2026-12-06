"""User Access History: sign-in log, last time active, and who may see them."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.users import User


async def test_sign_in_and_sign_out_are_logged(client, admin, seeded_db):
    assert (await client.post("/api/v1/auth/login", json={"identifier": "seller"})).status_code == 200
    assert (await client.post("/api/v1/auth/logout")).status_code == 200

    log = (await admin.get("/api/v1/access-history/events", params={"user_id": str(seeded_db["seller"])})).json()
    assert [e["event"] for e in log["items"]] == ["sign_out", "sign_in"]
    assert log["items"][1]["detail"] == "no_password"
    assert log["items"][0]["user_name"]

    only_in = (await admin.get("/api/v1/access-history/events", params={"event": "sign_in"})).json()
    assert {e["event"] for e in only_in["items"]} == {"sign_in"}

    # Sign-ins are not changes to the user record: its change history stays clean.
    hist = await admin.get(f"/api/v1/history/admin/user/{seeded_db['seller']}")
    assert hist.status_code == 200
    assert all(not e["action"].startswith("auth.") for e in hist.json())


async def test_users_list_last_access_and_counts(client, admin, seeded_db):
    await client.post("/api/v1/auth/login", json={"identifier": "seller"})
    await client.post("/api/v1/auth/login", json={"identifier": "seller"})

    page = (await admin.get("/api/v1/access-history/users", params={"search": "seller"})).json()
    row = next(u for u in page["items"] if u["id"] == str(seeded_db["seller"]))
    assert row["sign_ins_30d"] == 2
    assert row["last_login_at"] and row["last_seen_at"]

    recent = (await admin.get("/api/v1/access-history/users", params={"activity": "day"})).json()
    assert str(seeded_db["seller"]) in {u["id"] for u in recent["items"]}
    never = (await admin.get("/api/v1/access-history/users", params={"activity": "never"})).json()
    assert str(seeded_db["seller"]) not in {u["id"] for u in never["items"]}

    summary = (await admin.get("/api/v1/access-history/summary")).json()
    assert summary["active_day"] >= 1 and summary["active_users"] >= summary["active_month"]


async def test_last_seen_is_refreshed_by_use_not_every_request(as_user, seeded_db):
    long_ago = datetime.now(UTC) - timedelta(days=40)
    async with AsyncSessionLocal() as db:
        await db.execute(update(User).where(User.id == seeded_db["manager"]).values(last_seen_at=long_ago))
        await db.commit()

    async with as_user("manager") as manager, as_user("admin") as admin:
        idle = (await admin.get("/api/v1/access-history/users", params={"activity": "idle_month"})).json()
        # The admin's own request just touched the admin, not the manager.
        assert str(seeded_db["manager"]) in {u["id"] for u in idle["items"]}

        assert (await manager.get("/api/v1/auth/me")).status_code == 200
        today = (await admin.get("/api/v1/access-history/users", params={"activity": "day"})).json()
        assert str(seeded_db["manager"]) in {u["id"] for u in today["items"]}


async def test_work_as_is_logged_with_the_person(as_user, seeded_db):
    async with as_user("admin") as admin:
        assert (await admin.put("/api/v1/auth/work-as", json={"user_id": str(seeded_db["seller"])})).status_code == 200
        # The session cookie now carries the act claim; switching back is logged too.
        assert (await admin.delete("/api/v1/auth/work-as")).status_code == 200
        log = (await admin.get("/api/v1/access-history/events", params={"user_id": str(seeded_db["admin"])})).json()
    events = [(e["event"], e["detail"]) for e in log["items"]]
    assert events[0][0] == "work_as_stop" and events[1][0] == "work_as_start"
    assert events[0][1] == events[1][1] and events[1][1]


async def test_needs_user_management_permission(seller, manager, head):
    for c in (seller, manager, head):
        assert (await c.get("/api/v1/access-history/users")).status_code == 403
        assert (await c.get("/api/v1/access-history/events")).status_code == 403
        assert (await c.get("/api/v1/access-history/summary")).status_code == 403
