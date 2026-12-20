"""The gate in front of /mcp (docs/MCP_SERVER.md section 8): bearer token -> grant -> active user, then the switches,
on every request and before the MCP SDK sees it. 401 makes Claude sign in again; 503 / 403 tell it why it can't.

The SDK's own TokenVerifier only knows 401 and missing scopes, so the checks live here instead."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import Headers
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.crud import mcp as crud
from app.models.users import User
from app.services import mcp_oauth

# "Last used" in Connected apps: one write per connection per window, not one per request.
LAST_USED_EVERY = timedelta(minutes=1)

STATE_KEY = "mcp_user_id"  # request.state: the signed-in person the tools run as


@dataclass(frozen=True)
class Refusal:
    status: int
    message: str


def _rpc_error(refusal: Refusal, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32001, "message": refusal.message}},
                        refusal.status, headers=headers)


def _unauthorized(token_sent: bool) -> Response:
    metadata = f'resource_metadata="{settings.mcp_base_url}/.well-known/oauth-protected-resource/mcp"'
    challenge = f'Bearer error="invalid_token", {metadata}' if token_sent else f"Bearer {metadata}"
    return _rpc_error(Refusal(401, "Sign in to CRMpulse to use this connector."), {"WWW-Authenticate": challenge})


async def user_of(db: AsyncSession, token: str) -> User | None:
    """The active user a live access token belongs to."""
    now = datetime.now(UTC)
    grant = await crud.grant_by_access(db, mcp_oauth.hash_token(token))
    if grant is None or grant.revoked_at is not None or mcp_oauth.utc(grant.access_expires_at) <= now:
        return None
    user = await db.get(User, grant.user_id)
    if user is None or not user.is_active:
        return None
    if grant.last_used_at is None or now - mcp_oauth.utc(grant.last_used_at) >= LAST_USED_EVERY:
        grant.last_used_at = now
    return user


async def check(authorization: str | None) -> UUID | Refusal | None:
    """The user id to run as, why they are refused, or None when they must sign in."""
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    async with AsyncSessionLocal() as db:
        user = await user_of(db, token.strip())
        if user is None:
            return None
        blocked = await mcp_oauth.blocked(db, user)
        user_id = user.id
        await db.commit()
    if blocked is None:
        return user_id
    return Refusal(503 if blocked == mcp_oauth.OFF else 403, blocked[1])


class McpGate:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        authorization = Headers(scope=scope).get("authorization")
        result = await check(authorization)
        if result is None:
            await _unauthorized(token_sent=bool(authorization))(scope, receive, send)
        elif isinstance(result, Refusal):
            await _rpc_error(result)(scope, receive, send)
        elif scope["method"] != "POST":
            # Stateless server: there is no event stream to open (GET) and no session to end (DELETE).
            await _rpc_error(Refusal(405, "Use POST."), {"Allow": "POST"})(scope, receive, send)
        else:
            await self.app({**scope, "state": {**scope.get("state", {}), STATE_KEY: result}}, receive, send)
