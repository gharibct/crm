from uuid import uuid4

from app.core.config import settings
from app.core.security import hash_password, verify_password
from app.core.session import SESSION_COOKIE_NAME, SessionClaims, create_session_token, decode_session_token


async def test_health(client):
    assert (await client.get("/health")).json() == {"status": "ok"}


async def test_api_requires_api_key(client):
    client.headers.pop("X-API-Key")
    assert (await client.get("/api/v1/opportunities")).status_code == 401


async def test_api_requires_session(client):
    assert (await client.get("/api/v1/opportunities")).status_code == 401


async def test_no_password_login_sets_cookie_and_returns_role(client):
    resp = await client.post("/api/v1/auth/login", json={"identifier": "Manager@Example.com"})
    assert resp.status_code == 200
    assert resp.json()["role"]["code"] == "SALES_MANAGER"
    assert "password_hash" not in resp.json()
    assert SESSION_COOKIE_NAME in resp.cookies
    assert (await client.get("/api/v1/auth/me")).status_code == 200


async def test_login_unknown_user_404(client):
    assert (await client.post("/api/v1/auth/login", json={"identifier": "nobody"})).status_code == 404


async def test_password_login(client, monkeypatch, admin):
    monkeypatch.setattr(settings, "auth_type", "password")
    user_id = (await admin.get("/api/v1/auth/me")).json()["id"]
    assert (await admin.put(f"/api/v1/users/{user_id}/password", json={"password": "s3cret-pass"})).status_code == 204

    bad = await client.post("/api/v1/auth/login", json={"identifier": "admin", "password": "wrong"})
    assert bad.status_code == 401
    unknown = await client.post("/api/v1/auth/login", json={"identifier": "nobody", "password": "x"})
    assert unknown.status_code == 401 and unknown.json() == bad.json()  # no account enumeration

    ok = await client.post("/api/v1/auth/login", json={"identifier": "admin", "password": "s3cret-pass"})
    assert ok.status_code == 200


async def test_change_password(admin, monkeypatch):
    monkeypatch.setattr(settings, "auth_type", "password")
    user_id = (await admin.get("/api/v1/auth/me")).json()["id"]
    await admin.put(f"/api/v1/users/{user_id}/password", json={"password": "old-password"})

    wrong = await admin.post(
        "/api/v1/auth/change-password", json={"current_password": "nope", "new_password": "new-password"}
    )
    assert wrong.status_code == 400
    same = await admin.post(
        "/api/v1/auth/change-password", json={"current_password": "old-password", "new_password": "old-password"}
    )
    assert same.status_code == 400
    ok = await admin.post(
        "/api/v1/auth/change-password", json={"current_password": "old-password", "new_password": "new-password"}
    )
    assert ok.status_code == 204


async def test_password_login_disabled_under_entra(client, monkeypatch):
    monkeypatch.setattr(settings, "auth_type", "entra")
    assert (await client.post("/api/v1/auth/login", json={"identifier": "admin"})).status_code == 403


async def test_logout_clears_cookie(admin):
    resp = await admin.post("/api/v1/auth/logout")
    assert resp.status_code == 200 and resp.json() == {"logout_url": None}


def test_password_hash_roundtrip():
    stored = hash_password("correct horse")
    assert stored.startswith("scrypt$")
    assert verify_password("correct horse", stored)
    assert not verify_password("wrong", stored)
    assert not verify_password("anything", None)
    assert not verify_password("anything", "garbage")


# --- Work as (role administrators; testing and simulating issues) -----------------------------------------------


def _acting(c, ids, user: str, as_user: str) -> None:
    """Puts the cookie the Work as endpoint issues on the test client (the jar can't replace the fixture's)."""
    c.cookies.set(SESSION_COOKIE_NAME, create_session_token(ids[user], acting_as=ids[as_user]))


async def test_work_as_switches_the_whole_session(admin, seeded_db):
    resp = await admin.put("/api/v1/auth/work-as", json={"user_id": str(seeded_db["seller"])})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["id"] == str(seeded_db["seller"]) and body["role"]["code"] == "SALESPERSON"
    assert body["signed_in_user"]["id"] == str(seeded_db["admin"]) and body["can_work_as"] is True
    assert "admin.roles" not in body["permissions"]
    assert decode_session_token(resp.cookies[SESSION_COOKIE_NAME]) == SessionClaims(
        seeded_db["admin"], seeded_db["seller"]
    )

    _acting(admin, seeded_db, "admin", "seller")
    me = (await admin.get("/api/v1/auth/me")).json()
    assert me["id"] == str(seeded_db["seller"]) and me["signed_in_user"]["full_name"]
    # The seller's permissions apply: Role Management is closed while working as them.
    assert (await admin.get("/api/v1/roles/permissions")).status_code == 403
    # Switching to another person works from inside a Work as session (the signed-in user's permission counts).
    assert (await admin.put("/api/v1/auth/work-as", json={"user_id": str(seeded_db["manager"])})).status_code == 200

    back = await admin.delete("/api/v1/auth/work-as")
    assert back.status_code == 200 and back.json()["id"] == str(seeded_db["admin"])
    assert back.json()["signed_in_user"] is None
    assert decode_session_token(back.cookies[SESSION_COOKIE_NAME]).acting_as is None


async def test_work_as_needs_role_management(manager, seeded_db):
    resp = await manager.put("/api/v1/auth/work-as", json={"user_id": str(seeded_db["seller"])})
    assert resp.status_code == 403
    assert (await manager.get("/api/v1/auth/me")).json()["can_work_as"] is False
    # A forged acting claim without the permission runs as the signed-in user.
    _acting(manager, seeded_db, "manager", "seller")
    assert (await manager.get("/api/v1/auth/me")).json()["id"] == str(seeded_db["manager"])


async def test_work_as_unknown_or_inactive_user(admin, seeded_db):
    assert (await admin.put("/api/v1/auth/work-as", json={"user_id": str(uuid4())})).status_code == 404
    assert (await admin.put("/api/v1/auth/work-as", json={"user_id": "nope"})).status_code == 422
    seller = str(seeded_db["seller"])
    assert (await admin.put(f"/api/v1/users/{seller}", json={"is_active": False})).status_code == 200
    assert (await admin.put("/api/v1/auth/work-as", json={"user_id": seller})).status_code == 404
    # Deactivated after the switch: requests fall back to the signed-in user.
    _acting(admin, seeded_db, "admin", "seller")
    assert (await admin.get("/api/v1/auth/me")).json()["id"] == str(seeded_db["admin"])
