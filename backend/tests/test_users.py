async def _role_id(admin, code: str) -> str:
    roles = (await admin.get("/api/v1/roles")).json()
    return next(r["id"] for r in roles if r["code"] == code)


async def test_any_user_can_list_and_search(seller):
    resp = await seller.get("/api/v1/users", params={"search": "manag"})
    assert resp.status_code == 200
    assert [u["ldap_username"] for u in resp.json()["items"]] == ["manager", "manager2"]


async def test_filter_by_role_code(seller):
    resp = await seller.get("/api/v1/users", params=[("role_code", "ADMIN"), ("role_code", "SALES_HEAD")])
    assert {u["ldap_username"] for u in resp.json()["items"]} == {"admin", "head"}


async def test_filter_by_permission(seller):
    """Opportunity owner pickers list everyone who may create opportunities, not only Sales Users."""
    resp = await seller.get("/api/v1/users", params={"permission": "opportunity.create"})
    names = {u["ldap_username"] for u in resp.json()["items"]}
    # admin is a Corporate User with every permission; presales / finance are Corporate Users who can't create.
    assert {"admin", "seller"} <= names and not names & {"presales", "finance"}
    bad = await seller.get("/api/v1/users", params={"permission": "no.such"})
    assert bad.status_code == 422


async def test_resolve_by_ids_ignores_paging(seller, seeded_db):
    ids = f"{seeded_db['admin']},{seeded_db['seller']}"
    body = (await seller.get("/api/v1/users", params={"ids": ids, "limit": 1})).json()
    assert body["total"] == 2 and len(body["items"]) == 2


async def test_user_payload_never_exposes_hash(admin, seeded_db):
    user = (await admin.get(f"/api/v1/users/{seeded_db['seller']}")).json()
    assert "password_hash" not in user and user["password_set"] is False


async def test_admin_creates_user(admin):
    payload = {
        "ldap_username": "newbie",
        "full_name": "New Bie",
        "email": "newbie@example.com",
        "role_id": await _role_id(admin, "SALESPERSON"),
    }
    assert (await admin.post("/api/v1/users", json=payload)).status_code == 201
    dup = await admin.post("/api/v1/users", json={**payload, "ldap_username": "other"})
    assert dup.status_code == 409


async def test_create_user_rejects_unknown_role(admin):
    payload = {
        "ldap_username": "x",
        "full_name": "X",
        "email": "x@example.com",
        "role_id": "00000000-0000-0000-0000-000000000000",
    }
    assert (await admin.post("/api/v1/users", json=payload)).status_code == 422


async def test_non_admin_cannot_write_users(head, seller, seeded_db):
    for c in (head, seller):
        assert (await c.put(f"/api/v1/users/{seeded_db['seller']}", json={"full_name": "Hax"})).status_code == 403
        assert (
            await c.put(f"/api/v1/users/{seeded_db['seller']}/password", json={"password": "longenough1"})
        ).status_code == 403


async def test_admin_updates_user(admin, seeded_db):
    resp = await admin.put(f"/api/v1/users/{seeded_db['seller']}", json={"is_active": False})
    assert resp.status_code == 200 and resp.json()["is_active"] is False
    # Deactivated users lose their session immediately.


async def test_admin_cannot_lock_themselves_out(admin, seeded_db):
    me = f"/api/v1/users/{seeded_db['admin']}"
    assert (await admin.put(me, json={"is_active": False})).status_code == 422
    member_role = await _role_id(admin, "SALESPERSON")
    assert (await admin.put(me, json={"role_id": member_role})).status_code == 422
    assert (await admin.put(me, json={"full_name": "Renamed Admin"})).status_code == 200


async def test_update_rejects_duplicate_email_and_unknown_role(admin, seeded_db):
    target = f"/api/v1/users/{seeded_db['seller']}"
    assert (await admin.put(target, json={"email": "MANAGER@example.com"})).status_code == 409
    bad_role = "00000000-0000-0000-0000-000000000000"
    assert (await admin.put(target, json={"role_id": bad_role})).status_code == 422


async def test_null_fields_mean_no_change(admin, seeded_db):
    resp = await admin.put(f"/api/v1/users/{seeded_db['seller']}", json={"full_name": None, "is_active": None})
    assert resp.status_code == 200 and resp.json()["full_name"] == "Seller" and resp.json()["is_active"] is True


async def test_user_admin_actions_are_audited(admin, seeded_db):
    from sqlalchemy import select

    from app.core.db import AsyncSessionLocal
    from app.models.audit import UserActivityLog

    await admin.put(f"/api/v1/users/{seeded_db['seller']}", json={"full_name": "New Name"})
    await admin.put(f"/api/v1/users/{seeded_db['seller']}/password", json={"password": "longenough1"})
    async with AsyncSessionLocal() as db:
        actions = (await db.execute(select(UserActivityLog.action))).scalars().all()
    assert {"user.update", "user.password_set"} <= set(actions)


async def test_dashboard_people_filters_follow_the_reporting_branch(head, manager, seller, admin, seeded_db):
    async def names(c, team: str) -> set[str]:
        resp = await c.get("/api/v1/users", params={"team": team, "limit": 200})
        assert resp.status_code == 200, resp.text
        return {u["full_name"] for u in resp.json()["items"]}

    assert await names(manager, "members") == {"Manager", "Seller"}
    assert await names(manager, "managers") == {"Manager"}
    assert await names(seller, "members") == {"Seller"}
    assert await names(seller, "managers") == set()
    assert await names(head, "managers") == {"Head", "Manager", "Manager2"}
    # An Administrator (sees and edits all opportunities) picks from everyone.
    assert {"Head", "Seller", "Seller2", "Admin"} <= await names(admin, "members")
