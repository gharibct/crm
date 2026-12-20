"""Helpers for the Claude connector tests: an app built with MCP_ENABLED, the OAuth dance and JSON-RPC calls."""

import base64
import hashlib
from contextlib import asynccontextmanager
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.core.session import SESSION_COOKIE_NAME, create_session_token
from app.main import create_app
from app.models.access import RolePermission
from app.models.users import Role
from app.services.reference import get_settings

BASE = "http://localhost:8100"
CLAUDE = "https://claude.ai/api/mcp/auth_callback"
LOOPBACK = "http://localhost:5555/callback"
VERIFIER = "v" * 64
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).rstrip(b"=").decode()


async def grant_permission(*role_codes: str) -> None:
    async with AsyncSessionLocal() as db:
        for code in role_codes:
            role = (await db.execute(select(Role).where(Role.code == code))).scalar_one()
            db.add(RolePermission(id=uuid4(), role_id=role.id, permission_code="assistant.mcp"))
        await db.commit()


async def switch(on: bool) -> None:
    async with AsyncSessionLocal() as db:
        (await get_settings(db)).mcp_enabled = on
        await db.commit()


def browser(app, user_id=None) -> AsyncClient:
    """The user's browser on our own origin: session cookie and API key."""
    cookies = {SESSION_COOKIE_NAME: create_session_token(user_id)} if user_id else {}
    return AsyncClient(transport=ASGITransport(app=app), base_url=BASE, headers={"X-API-Key": settings.api_key},
                       cookies=cookies)


def outside(app) -> AsyncClient:
    """Claude: no cookie, no API key."""
    return AsyncClient(transport=ASGITransport(app=app), base_url=BASE)


async def register(c: AsyncClient, *uris: str, name: str = "Claude") -> str:
    resp = await c.post("/oauth/register", json={"client_name": name, "redirect_uris": list(uris or (CLAUDE,))})
    assert resp.status_code == 201, resp.text
    return resp.json()["client_id"]


def authorize_params(client_id: str, redirect_uri: str = CLAUDE, **overrides) -> dict:
    return {"response_type": "code", "client_id": client_id, "redirect_uri": redirect_uri, "code_challenge": CHALLENGE,
            "code_challenge_method": "S256", "state": "xyz", "resource": f"{BASE}/mcp", "scope": "crm.read", **overrides}


def query(url: str) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}


async def request_token(c: AsyncClient, client_id: str, redirect_uri: str = CLAUDE) -> str:
    """/oauth/authorize -> the signed `req` the consent page gets."""
    resp = await c.get("/oauth/authorize", params=authorize_params(client_id, redirect_uri))
    assert resp.status_code == 302, resp.text
    return query(resp.headers["location"])["req"]


async def get_code(app, user_id, client_id: str, redirect_uri: str = CLAUDE) -> str:
    async with outside(app) as c, browser(app, user_id) as b:
        resp = await b.post("/api/v1/oauth/consent", json={"req": await request_token(c, client_id, redirect_uri),
                                                           "approve": True})
    assert resp.status_code == 200, resp.text
    assert query(resp.json()["redirect"])["state"] == "xyz"
    return query(resp.json()["redirect"])["code"]


def code_form(client_id: str, code: str, redirect_uri: str = CLAUDE, **overrides) -> dict:
    return {"grant_type": "authorization_code", "client_id": client_id, "code": code, "redirect_uri": redirect_uri,
            "code_verifier": VERIFIER, "resource": f"{BASE}/mcp", **overrides}


async def connect(app, user_id, client_id: str | None = None) -> dict:
    """The whole sign-in: the token response plus the client id."""
    async with outside(app) as c:
        client_id = client_id or await register(c)
        resp = await c.post("/oauth/token", data=code_form(client_id, await get_code(app, user_id, client_id)))
    assert resp.status_code == 200, resp.text
    return {**resp.json(), "client_id": client_id}


async def rpc(c: AsyncClient, token: str | None, method: str, params: dict | None = None, **headers):
    auth = {"Authorization": f"Bearer {token}"} if token else {}
    return await c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
                        headers={"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18",
                                 **auth, **headers})


class Claude:
    """A connected Claude: `data = await claude.call("list_leads", limit=5)`."""

    def __init__(self, client: AsyncClient, token: str) -> None:
        self.client, self.token = client, token

    async def raw(self, name: str, /, **arguments) -> dict:
        resp = await rpc(self.client, self.token, "tools/call", {"name": name, "arguments": arguments})
        assert resp.status_code == 200, resp.text
        return resp.json()["result"]

    async def call(self, name: str, /, **arguments) -> dict:
        """The structured answer of a call that must succeed."""
        result = await self.raw(name, **arguments)
        assert not result["isError"] and result["structuredContent"]["status"] == "answered", result
        return result["structuredContent"]


@asynccontextmanager
async def running():
    """The app with its MCP session manager running. Used inside the test body, not as a fixture: the manager's task
    group must be entered and left by the same task."""
    app = create_app()
    async with app.state.mcp_sessions.run():
        yield app


@asynccontextmanager
async def claude_of(app, user_id):
    tokens = await connect(app, user_id)
    async with outside(app) as c:
        yield Claude(c, tokens["access_token"])
