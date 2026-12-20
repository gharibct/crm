"""The Claude connector's authorization server and switches (docs/MCP_SERVER.md sections 4 and 7)."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, update

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.core.session import create_session_token
from app.main import create_app
from app.models.audit import UserActivityLog
from app.models.mcp import McpOAuthCode, McpOAuthGrant
from app.models.users import User
from app.services import mcp_oauth as svc
from tests.helpers import API
from tests.mcp_helpers import (
    BASE,
    CLAUDE,
    LOOPBACK,
    authorize_params,
    browser,
    code_form,
    connect,
    get_code,
    grant_permission,
    outside,
    query,
    register,
    request_token,
    rpc,
    running,
    switch,
)


@pytest.fixture
async def mcp(monkeypatch, seeded_db):
    """MCP_ENABLED, the Administration switch on, salespeople and managers allowed."""
    monkeypatch.setattr(settings, "mcp_enabled", True)
    monkeypatch.setattr(settings, "mcp_public_base_url", BASE)
    monkeypatch.setattr(settings, "frontend_base_url", "http://localhost:3100")
    svc.register_limiter.reset()
    svc.token_limiter.reset()
    await switch(True)
    await grant_permission("SALESPERSON", "SALES_MANAGER")
    return seeded_db


async def _token(c, form: dict) -> tuple[int, dict]:
    resp = await c.post("/oauth/token", data=form)
    assert resp.headers["cache-control"] == "no-store"
    return resp.status_code, resp.json()


def _refresh_form(tokens: dict, **overrides) -> dict:
    return {"grant_type": "refresh_token", "client_id": tokens["client_id"], "refresh_token": tokens["refresh_token"],
            **overrides}


async def _invalid_grant(c, form: dict) -> None:
    status, body = await _token(c, form)
    assert (status, body["error"]) == (400, "invalid_grant"), body


# --- switch 1 -----------------------------------------------------------------------------------------------------

async def test_server_switch_off_means_the_endpoints_do_not_exist(seeded_db):
    assert settings.mcp_enabled is False  # the default
    app = create_app()
    async with browser(app, seeded_db["seller"]) as c:
        for method, path in (("POST", "/mcp"), ("GET", "/mcp"), ("GET", "/.well-known/oauth-protected-resource"),
                             ("GET", "/.well-known/oauth-protected-resource/mcp"),
                             ("GET", "/.well-known/oauth-authorization-server"), ("POST", "/oauth/register"),
                             ("GET", "/oauth/authorize"), ("POST", "/oauth/token"), ("POST", "/oauth/revoke"),
                             ("GET", f"{API}/oauth/consent"), ("POST", f"{API}/oauth/consent")):
            assert (await c.request(method, path)).status_code == 404, path


# --- discovery ----------------------------------------------------------------------------------------------------

async def test_metadata_documents(mcp):
    async with outside(create_app()) as c:
        for path in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"):
            assert (await c.get(path)).json() == {
                "resource": f"{BASE}/mcp", "authorization_servers": [BASE], "scopes_supported": ["crm.read"],
                "bearer_methods_supported": ["header"]}
        assert (await c.get("/.well-known/oauth-authorization-server")).json() == {
            "issuer": BASE, "authorization_endpoint": f"{BASE}/oauth/authorize", "token_endpoint": f"{BASE}/oauth/token",
            "registration_endpoint": f"{BASE}/oauth/register", "revocation_endpoint": f"{BASE}/oauth/revoke",
            "response_types_supported": ["code"], "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"], "token_endpoint_auth_methods_supported": ["none"],
            "scopes_supported": ["crm.read"]}


async def test_unauthenticated_mcp_points_to_the_metadata(mcp):
    async with running() as app, outside(app) as c:
        resp = await rpc(c, None, "tools/list")
        assert resp.status_code == 401
        assert resp.headers["www-authenticate"] == (
            f'Bearer resource_metadata="{BASE}/.well-known/oauth-protected-resource/mcp"')
        resp = await rpc(c, "nonsense", "tools/list")
        assert resp.status_code == 401 and 'error="invalid_token"' in resp.headers["www-authenticate"]


# --- registration -------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("uri", [CLAUDE, LOOPBACK, "http://127.0.0.1:6274/oauth/callback"])
async def test_register_accepts(mcp, uri):
    async with outside(create_app()) as c:
        resp = await c.post("/oauth/register", json={"redirect_uris": [uri], "client_name": " Claude\nCode "})
    body = resp.json()
    assert resp.status_code == 201 and body["client_id"] and "client_secret" not in body
    assert body["token_endpoint_auth_method"] == "none" and body["redirect_uris"] == [uri]
    assert body["client_name"] == "Claude Code"


@pytest.mark.parametrize("uri", [
    "https://evil.example/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback",
    "https://claude.ai@evil.example/api/mcp/auth_callback", "https://evil.example\\@claude.ai/api/mcp/auth_callback",
    "http://claude.ai/api/mcp/auth_callback", "https://claude.ai:8443/api/mcp/auth_callback",
    "https://claude.ai/somewhere/else", "https://claude.ai/api/mcp/auth_callback?next=x",
    "https://claude.ai/api/mcp/auth_callback#x", "https://localhost/callback", "http://user@localhost/callback",
    "javascript:alert(1)", "/callback", "", 5,
])
async def test_register_refuses_other_redirects(mcp, uri):
    async with outside(create_app()) as c:
        # One bad URI is enough, even next to a good one.
        resp = await c.post("/oauth/register", json={"redirect_uris": [CLAUDE, uri]})
    assert resp.status_code == 400 and resp.json()["error"] == "invalid_redirect_uri"


async def test_register_bad_bodies_and_rate_limit(mcp, monkeypatch):
    async with outside(create_app()) as c:
        assert (await c.post("/oauth/register", content=b"not json")).json()["error"] == "invalid_client_metadata"
        assert (await c.post("/oauth/register", json=[1])).json()["error"] == "invalid_client_metadata"
        assert (await c.post("/oauth/register", json={"redirect_uris": []})).json()["error"] == "invalid_redirect_uri"
        assert (await c.post("/oauth/register", content=b"x" * 20_000)).status_code == 413
        svc.register_limiter.reset()
        monkeypatch.setattr(svc, "REGISTER_PER_MINUTE", 1)
        await register(c)
        assert (await c.post("/oauth/register", json={"redirect_uris": [CLAUDE]})).status_code == 429


# --- authorize ----------------------------------------------------------------------------------------------------

async def test_authorize_errors(mcp):
    async with outside(create_app()) as c:
        client_id = await register(c)

        async def go(**overrides):
            return await c.get("/oauth/authorize", params=authorize_params(client_id, **overrides))

        # Never redirected to an address that isn't the registered one.
        for bad in ({"client_id": "unknown"}, {"redirect_uri": "https://evil.example/api/mcp/auth_callback"},
                    {"redirect_uri": LOOPBACK}):
            params = {**authorize_params(client_id), **bad}
            resp = await c.get("/oauth/authorize", params=params)
            assert resp.status_code == 400 and "location" not in resp.headers

        for bad, error in (({"code_challenge_method": "plain"}, "invalid_request"), ({"code_challenge": ""}, "invalid_request"),
                           ({"response_type": "token"}, "unsupported_response_type"),
                           ({"resource": "https://other.example/mcp"}, "invalid_target")):
            resp = await go(**bad)
            assert resp.status_code == 302 and resp.headers["location"].startswith(CLAUDE + "?")
            assert (query(resp.headers["location"])["error"], query(resp.headers["location"])["state"]) == (error, "xyz")

        resp = await go()
        assert resp.status_code == 302 and resp.headers["location"].startswith("http://localhost:3100/oauth/consent?req=")


async def test_loopback_ignores_the_port_only(mcp):
    app = create_app()
    async with outside(app) as c:
        client_id = await register(c, LOOPBACK)
        other_port = "http://localhost:61234/callback"
        code = await get_code(app, mcp["seller"], client_id, other_port)
        status, _ = await _token(c, code_form(client_id, code, other_port))
        assert status == 200
        resp = await c.get("/oauth/authorize", params=authorize_params(client_id, "http://localhost:5555/other"))
        assert resp.status_code == 400


# --- consent ------------------------------------------------------------------------------------------------------

async def test_consent_page_details_and_denial(mcp):
    app = create_app()
    async with outside(app) as c, browser(app, mcp["seller"]) as b:
        client_id = await register(c, LOOPBACK, name="Claude Code")
        req = await request_token(c, client_id, LOOPBACK)
        assert (await c.get(f"{API}/oauth/consent", params={"req": req})).status_code in (401, 403)  # no API key
        async with browser(app) as anonymous:
            assert (await anonymous.get(f"{API}/oauth/consent", params={"req": req})).status_code == 401
            assert (await anonymous.post(f"{API}/oauth/consent", json={"req": req, "approve": True})).status_code == 401

        body = (await b.get(f"{API}/oauth/consent", params={"req": req})).json()
        assert body["client_name"] == "Claude Code" and body["redirect_host"] == "localhost" and body["local"]
        assert body["environment_label"] == "TEST" and body["blocked_code"] is None and body["user_name"]

        redirect = (await b.post(f"{API}/oauth/consent", json={"req": req, "approve": False})).json()["redirect"]
        assert query(redirect) == {"error": "access_denied", "state": "xyz"}
    async with AsyncSessionLocal() as db:
        assert (await db.execute(select(McpOAuthCode))).first() is None
        row = (await db.execute(select(UserActivityLog).where(UserActivityLog.action == "mcp.consent"))).scalar_one()
        assert row.user_id == mcp["seller"] and row.details["approved"] is False


async def test_consent_request_cannot_be_forged_or_swapped_with_a_session(mcp, monkeypatch):
    app = create_app()
    async with outside(app) as c, browser(app, mcp["seller"]) as b:
        client_id = await register(c)
        req = await request_token(c, client_id)
        for bad in (req[:-4] + "aaaa", create_session_token(mcp["seller"]), "x"):
            resp = await b.post(f"{API}/oauth/consent", json={"req": bad, "approve": True})
            assert resp.status_code == 400 and resp.json()["detail"]["code"] == "CONSENT_EXPIRED"
        b.cookies.set("app_session", req)
        async with browser(app) as forged:
            forged.cookies.set("app_session", req)
            assert (await forged.get(f"{API}/mcp/grants")).status_code == 401
        monkeypatch.setattr(svc, "REQUEST_TTL", timedelta(seconds=-1))
        old = await request_token(c, client_id)
    async with browser(app, mcp["seller"]) as b:
        assert (await b.post(f"{API}/oauth/consent", json={"req": old, "approve": True})).status_code == 400


async def test_consent_refused_by_the_switches(mcp):
    app = create_app()
    async with outside(app) as c, browser(app, mcp["finance"]) as finance, browser(app, mcp["seller"]) as seller:
        req = await request_token(c, await register(c))
        body = (await finance.get(f"{API}/oauth/consent", params={"req": req})).json()
        assert body["blocked_code"] == "MCP_NO_PERMISSION"
        resp = await finance.post(f"{API}/oauth/consent", json={"req": req, "approve": True})
        assert resp.status_code == 403 and resp.json()["detail"]["code"] == "MCP_NO_PERMISSION"
        await switch(False)
        assert (await seller.get(f"{API}/oauth/consent", params={"req": req})).json()["blocked_code"] == "MCP_OFF"
        resp = await seller.post(f"{API}/oauth/consent", json={"req": req, "approve": True})
        assert resp.status_code == 403 and resp.json()["detail"]["code"] == "MCP_OFF"


# --- token --------------------------------------------------------------------------------------------------------

async def test_code_exchange_and_what_is_stored(mcp):
    app = create_app()
    tokens = await connect(app, mcp["seller"])
    assert tokens["token_type"] == "Bearer" and tokens["expires_in"] == 3600 and tokens["scope"] == "crm.read"
    async with AsyncSessionLocal() as db:
        grant = (await db.execute(select(McpOAuthGrant))).scalar_one()
    assert grant.user_id == mcp["seller"]
    assert grant.access_hash == svc.hash_token(tokens["access_token"])
    assert tokens["access_token"] not in str(vars(grant)) and tokens["refresh_token"] not in str(vars(grant))


@pytest.mark.parametrize("bad", [{"code_verifier": "w" * 64}, {"redirect_uri": LOOPBACK}, {"code": "unknown"}])
async def test_code_refused(mcp, bad):
    app = create_app()
    async with outside(app) as c:
        client_id = await register(c)
        form = code_form(client_id, await get_code(app, mcp["seller"], client_id))
        await _invalid_grant(c, {**form, **bad})
        if "code" not in bad:  # a failed attempt spends the code
            await _invalid_grant(c, form)


async def test_code_of_another_client_expired_or_of_a_disabled_user(mcp):
    app = create_app()
    async with outside(app) as c:
        client_id, other = await register(c), await register(c)
        code = await get_code(app, mcp["seller"], client_id)
        await _invalid_grant(c, code_form(other, code))

        async with AsyncSessionLocal() as db:
            await db.execute(update(McpOAuthCode).values(expires_at=datetime.now(UTC) - timedelta(seconds=1)))
            await db.commit()
        await _invalid_grant(c, code_form(client_id, code))

        code = await get_code(app, mcp["seller"], client_id)
        await _set_active(mcp["seller"], False)
        await _invalid_grant(c, code_form(client_id, code))


async def _set_active(user_id, active: bool) -> None:
    async with AsyncSessionLocal() as db:
        await db.execute(update(User).where(User.id == user_id).values(is_active=active))
        await db.commit()


async def test_reusing_a_code_ends_the_connection_it_gave(mcp):
    async with running() as app, outside(app) as c:
        client_id = await register(c)
        form = code_form(client_id, await get_code(app, mcp["seller"], client_id))
        _, tokens = await _token(c, form)
        assert (await rpc(c, tokens["access_token"], "tools/list")).status_code == 200
        await _invalid_grant(c, form)
        assert (await rpc(c, tokens["access_token"], "tools/list")).status_code == 401


async def test_refresh_rotates(mcp):
    async with running() as app, outside(app) as c:
        old = await connect(app, mcp["seller"])
        status, new = await _token(c, _refresh_form(old))
        assert status == 200 and new["refresh_token"] != old["refresh_token"]
        assert (await rpc(c, old["access_token"], "tools/list")).status_code == 401
        assert (await rpc(c, new["access_token"], "tools/list")).status_code == 200
        await _invalid_grant(c, _refresh_form(old))
        new["client_id"] = old["client_id"]
        await _invalid_grant(c, _refresh_form(new, client_id=await register(c)))  # another client's token
        await _set_active(mcp["seller"], False)
        assert (await rpc(c, new["access_token"], "tools/list")).status_code == 401
        await _invalid_grant(c, _refresh_form(new))
        await _set_active(mcp["seller"], True)
        assert (await c.post("/oauth/revoke", data={"token": new["refresh_token"]})).status_code == 200
        await _invalid_grant(c, _refresh_form(new))
        assert (await rpc(c, new["access_token"], "tools/list")).status_code == 401
        assert (await c.post("/oauth/revoke", data={"token": "unknown"})).status_code == 200


async def test_expired_tokens(mcp):
    async with running() as app, outside(app) as c:
        tokens = await connect(app, mcp["seller"])
        past = datetime.now(UTC) - timedelta(seconds=1)
        async with AsyncSessionLocal() as db:
            await db.execute(update(McpOAuthGrant).values(access_expires_at=past))
            await db.commit()
        assert (await rpc(c, tokens["access_token"], "tools/list")).status_code == 401
        async with AsyncSessionLocal() as db:
            await db.execute(update(McpOAuthGrant).values(refresh_expires_at=past))
            await db.commit()
        await _invalid_grant(c, _refresh_form(tokens))


async def test_token_request_errors(mcp):
    async with outside(create_app()) as c:
        client_id = await register(c)
        for form, status, error in (
            ({}, 400, "invalid_request"), ({"grant_type": "password"}, 400, "unsupported_grant_type"),
            ({"grant_type": "refresh_token", "client_id": "unknown"}, 401, "invalid_client"),
            ({"grant_type": "refresh_token", "client_id": client_id}, 400, "invalid_request"),
            ({"grant_type": "refresh_token", "client_id": client_id, "resource": "https://x.example"}, 400, "invalid_target"),
        ):
            resp = await c.post("/oauth/token", data=form, headers={"Content-Type": "application/x-www-form-urlencoded"})
            assert (resp.status_code, resp.json()["error"]) == (status, error)
        assert (await c.post("/oauth/token", json={})).json()["error"] == "invalid_request"


# --- switches on every request ------------------------------------------------------------------------------------

async def test_switch_and_permission_are_checked_on_every_request(mcp):
    async with running() as app, outside(app) as c:
        tokens = await connect(app, mcp["seller"])
        token = tokens["access_token"]
        assert (await rpc(c, token, "tools/list")).status_code == 200
        assert (await c.get("/mcp", headers={"Authorization": f"Bearer {token}"})).status_code == 405
        await switch(False)
        resp = await rpc(c, token, "tools/list")
        assert resp.status_code == 503 and resp.json()["error"]["message"] == "CRMpulse connector is switched off."
        await switch(True)
        async with AsyncSessionLocal() as db:
            from sqlalchemy import delete

            from app.models.access import RolePermission

            await db.execute(delete(RolePermission).where(RolePermission.permission_code == "assistant.mcp"))
            await db.commit()
        assert (await rpc(c, token, "tools/list")).status_code == 403


async def test_a_session_cookie_does_not_open_mcp_and_other_hosts_are_refused(mcp):
    async with running() as app, browser(app, mcp["seller"]) as b, outside(app) as c:
        assert (await rpc(b, None, "tools/list")).status_code == 401
        token = (await connect(app, mcp["seller"]))["access_token"]
        assert (await rpc(c, token, "tools/list", Host="evil.example")).status_code == 421
        assert (await rpc(c, token, "tools/list", Origin="https://evil.example")).status_code == 403


# --- Connected apps and Administration ----------------------------------------------------------------------------

async def test_connected_apps(mcp):
    async with running() as app, outside(app) as c, browser(app, mcp["seller"]) as me, browser(app, mcp["manager"]) as other:
        token = (await connect(app, mcp["seller"]))["access_token"]
        row, = (await me.get(f"{API}/mcp/grants")).json()
        assert row["client_name"] == "Claude" and row["last_used_at"] is None
        await rpc(c, token, "tools/list")
        assert (await me.get(f"{API}/mcp/grants")).json()[0]["last_used_at"]
        assert (await other.get(f"{API}/mcp/grants")).json() == []
        assert (await other.delete(f"{API}/mcp/grants/{row['id']}")).status_code == 404
        assert (await me.delete(f"{API}/mcp/grants/{row['id']}")).status_code == 204
        assert (await me.get(f"{API}/mcp/grants")).json() == []
        assert (await rpc(c, token, "tools/list")).status_code == 401


async def test_connecting_again_replaces_the_connection(mcp):
    app = create_app()
    first = await connect(app, mcp["seller"])
    await connect(app, mcp["seller"], first["client_id"])
    async with browser(app, mcp["seller"]) as me, outside(app) as c:
        assert len((await me.get(f"{API}/mcp/grants")).json()) == 1
        await _invalid_grant(c, _refresh_form(first))


async def test_admin_card(mcp):
    app = create_app()
    await connect(app, mcp["seller"])
    async with browser(app, mcp["admin"]) as admin, browser(app, mcp["seller"]) as seller:
        for method, path in (("GET", "admin"), ("PUT", "admin"), ("POST", "admin/revoke-all")):
            assert (await seller.request(method, f"{API}/mcp/{path}", json={"mcp_enabled": True})).status_code == 403
        body = (await admin.get(f"{API}/mcp/admin")).json()
        assert body == {"server_enabled": True, "connector_url": f"{BASE}/mcp", "environment_label": "TEST",
                        "mcp_enabled": True, "active_connections": 1}
        assert (await admin.put(f"{API}/mcp/admin", json={"mcp_enabled": False})).json()["mcp_enabled"] is False
        assert (await admin.post(f"{API}/mcp/admin/revoke-all")).json() == {"revoked": 1}
        assert (await admin.get(f"{API}/mcp/admin")).json()["active_connections"] == 0
    async with AsyncSessionLocal() as db:
        actions = set((await db.execute(select(UserActivityLog.action))).scalars())
    assert {"mcp.toggle", "mcp.revoke_all", "mcp.consent"} <= actions


async def test_status_tells_the_ui_about_the_connector(seller, monkeypatch):
    status = (await seller.get(f"{API}/assistant/status")).json()
    assert status["mcp_available"] is False and status["mcp_enabled"] is False
    monkeypatch.setattr(settings, "mcp_enabled", True)
    await switch(True)
    status = (await seller.get(f"{API}/assistant/status")).json()
    assert status["mcp_available"] and status["mcp_enabled"]
