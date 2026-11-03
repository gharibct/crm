from app.core.config import settings
from app.core.security import hash_password, verify_password
from app.core.session import SESSION_COOKIE_NAME


async def test_health(client):
    assert (await client.get("/health")).json() == {"status": "ok"}


async def test_api_requires_api_key(client):
    client.headers.pop("X-API-Key")
    assert (await client.get("/api/v1/initiatives")).status_code == 401


async def test_api_requires_session(client):
    assert (await client.get("/api/v1/initiatives")).status_code == 401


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
