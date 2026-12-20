"""Rules of the Claude connector's OAuth 2.1 authorization server (docs/MCP_SERVER.md section 7): dynamic client
registration, PKCE S256, one-time codes, rotating refresh tokens. Public clients only (no secret).

Protocol failures are raised as OAuthError; api/oauth.py answers them in the RFC 6749 shape without letting them reach
get_db, so what must persist despite the error (a spent code, a revocation) is still committed."""

import base64
import hashlib
import hmac
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from urllib.parse import SplitResult, parse_qsl, urlencode, urlsplit, urlunsplit
from uuid import UUID

import jwt
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_permissions
from app.core.config import settings
from app.crud import mcp as crud
from app.crud.audit import record_audit
from app.models.mcp import McpOAuthClient, McpOAuthGrant
from app.models.users import User
from app.services.assistant.ratelimit import RateLimiter
from app.services.reference import get_settings

SCOPE = "crm.read"
PERMISSION = "assistant.mcp"
CODE_TTL = timedelta(minutes=5)
REQUEST_TTL = timedelta(minutes=10)
CLAUDE_CALLBACK_PATH = "/api/mcp/auth_callback"
LOOPBACK_HOSTS = {"localhost", "127.0.0.1"}

MAX_REDIRECT_URIS = 10
MAX_URI_CHARS = 2000
MAX_STATE_CHARS = 4000
MAX_NAME_CHARS = 120

# Anonymous endpoints, per client IP and minute. Claude's cloud shares a few addresses across all our users, so the
# token limit is generous; it only stops floods.
REGISTER_PER_MINUTE = 20
TOKEN_PER_MINUTE = 120
register_limiter = RateLimiter()
token_limiter = RateLimiter()

_REQUEST_AUDIENCE = "mcp-consent"  # keeps a consent request from being usable as a session cookie, and vice versa
_ALGORITHM = "HS256"
_VERIFIER = re.compile(r"[A-Za-z0-9\-._~]{43,128}")
_CHALLENGE = re.compile(r"[A-Za-z0-9_-]{43}")  # base64url of a SHA-256

OFF = ("MCP_OFF", "CRMpulse connector is switched off.")
NO_PERMISSION = ("MCP_NO_PERMISSION", "Your role can't use the Claude connector.")


class OAuthError(Exception):
    def __init__(self, error: str, description: str, status: int = 400):
        super().__init__(description)
        self.error, self.description, self.status = error, description, status


def utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)  # SQLite returns naive UTC


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


# --- switches (section 4) ------------------------------------------------------------------------------------------

async def blocked(db: AsyncSession, user: User) -> tuple[str, str] | None:
    """Why this user can't use the connector now (code, message): switch 2, then switch 3. None = allowed."""
    if not (await get_settings(db)).mcp_enabled:
        return OFF
    if PERMISSION not in await get_permissions(db, user):
        return NO_PERMISSION
    return None


# --- redirect URIs -------------------------------------------------------------------------------------------------

def _split(uri: str) -> SplitResult | None:
    """The parts of a plain absolute URI; None for anything two parsers could read differently."""
    if not uri or len(uri) > MAX_URI_CHARS or not uri.isascii() or not uri.isprintable() or any(c in uri for c in " \\#"):
        return None
    try:
        parts = urlsplit(uri)
        _ = parts.port  # raises on a malformed port
    except ValueError:
        return None
    return parts if parts.hostname and "@" not in parts.netloc else None


def is_loopback(uri: str) -> bool:
    parts = _split(uri)
    return parts is not None and parts.hostname in LOOPBACK_HOSTS


def redirect_uri_allowed(uri: str) -> bool:
    """A program on the user's machine (http loopback, any port), or Claude's own callback over https. Hosts come
    from MCP_ALLOWED_REDIRECT_HOSTS; for a web host only Claude's callback path, so no other page of it gets codes."""
    parts = _split(uri)
    if parts is None or parts.hostname not in settings.mcp_redirect_host_list:
        return False
    if parts.hostname in LOOPBACK_HOSTS:
        return parts.scheme == "http"
    return parts.scheme == "https" and parts.port in (None, 443) and parts.path == CLAUDE_CALLBACK_PATH and not parts.query


def redirect_uri_matches(registered: list[str], uri: str) -> bool:
    """Exact match; a loopback URI ignores the port, which the client picks at each sign-in (RFC 8252)."""
    if uri in registered:
        return True
    parts = _split(uri)
    if parts is None or parts.hostname not in LOOPBACK_HOSTS:
        return False

    def key(p: SplitResult) -> tuple:
        return p.scheme, p.hostname, p.path, p.query

    return any(key(p) == key(parts) for p in map(_split, registered) if p is not None)


def redirect_with(uri: str, params: dict[str, str | None]) -> str:
    parts = urlsplit(uri)
    query = parse_qsl(parts.query, keep_blank_values=True) + [(k, v) for k, v in params.items() if v is not None]
    return urlunsplit(parts._replace(query=urlencode(query)))


# --- registration (RFC 7591) ---------------------------------------------------------------------------------------

async def register(db: AsyncSession, body: object) -> McpOAuthClient:
    if not isinstance(body, dict):
        raise OAuthError("invalid_client_metadata", "Send a JSON object.")
    uris = body.get("redirect_uris")
    if not isinstance(uris, list) or not uris or len(uris) > MAX_REDIRECT_URIS:
        raise OAuthError("invalid_redirect_uri", f"redirect_uris must list 1 to {MAX_REDIRECT_URIS} URIs.")
    if not all(isinstance(u, str) and redirect_uri_allowed(u) for u in uris):
        raise OAuthError("invalid_redirect_uri", "That redirect URI is not allowed on this server.")
    raw = body.get("client_name")
    name = "".join(c if c.isprintable() else " " for c in raw) if isinstance(raw, str) else ""
    return await crud.add_client(db, new_token(), " ".join(name.split())[:MAX_NAME_CHARS] or None, uris)


# --- authorize -----------------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class AuthRequest:
    client_id: str
    redirect_uri: str
    code_challenge: str
    state: str | None


def _resource_ok(resource: str | None) -> bool:
    return not resource or resource.rstrip("/") == settings.mcp_resource_url


async def client_for(db: AsyncSession, client_id: str | None, redirect_uri: str | None) -> tuple[McpOAuthClient, str]:
    """The registered client and the redirect URI to use. Failures here are shown, never redirected: the URI can't be
    trusted yet."""
    client = await crud.get_client(db, client_id) if client_id else None
    if client is None:
        raise OAuthError("invalid_client", "Unknown client. Remove the connector and add it again.")
    if not redirect_uri:
        if len(client.redirect_uris) != 1:
            raise OAuthError("invalid_request", "redirect_uri is required.")
        redirect_uri = client.redirect_uris[0]
    # Checked against today's settings too: a host taken off the list stops working for existing clients.
    if not redirect_uri_matches(client.redirect_uris, redirect_uri) or not redirect_uri_allowed(redirect_uri):
        raise OAuthError("invalid_request", "redirect_uri does not match the registered one.")
    return client, redirect_uri


def check_authorize(params: dict[str, str]) -> None:
    """The errors that go back to the client through its redirect URI."""
    if params.get("response_type") != "code":
        raise OAuthError("unsupported_response_type", "response_type must be code.")
    if params.get("code_challenge_method") != "S256" or not _CHALLENGE.fullmatch(params.get("code_challenge", "")):
        raise OAuthError("invalid_request", "PKCE with code_challenge_method S256 is required.")
    if not _resource_ok(params.get("resource")):
        raise OAuthError("invalid_target", "Unknown resource.")
    if len(params.get("state", "")) > MAX_STATE_CHARS:
        raise OAuthError("invalid_request", "state is too long.")


def sign_request(req: AuthRequest) -> str:
    now = datetime.now(UTC)
    return jwt.encode({"aud": _REQUEST_AUDIENCE, "iat": now, "exp": now + REQUEST_TTL, "cid": req.client_id,
                       "uri": req.redirect_uri, "cc": req.code_challenge, "state": req.state},
                      settings.session_secret, algorithm=_ALGORITHM)


def read_request(token_value: str) -> AuthRequest | None:
    """None when it was tampered with or is older than REQUEST_TTL."""
    try:
        p = jwt.decode(token_value, settings.session_secret, algorithms=[_ALGORITHM], audience=_REQUEST_AUDIENCE,
                       options={"require": ["exp", "aud"]})
        return AuthRequest(client_id=p["cid"], redirect_uri=p["uri"], code_challenge=p["cc"], state=p.get("state"))
    except (jwt.PyJWTError, KeyError):
        return None


async def decide(db: AsyncSession, user: User, req: AuthRequest, approve: bool) -> str:
    """The URL that takes the browser back to the client, with a code or access_denied. The caller has checked
    blocked() for an approval."""
    client, redirect_uri = await client_for(db, req.client_id, req.redirect_uri)
    await record_audit(db, user_id=user.id, action="mcp.consent", entity_type="mcp_client", entity_id=client.id,
                       details={"approved": approve, "client_name": client.client_name,
                                "redirect_host": urlsplit(redirect_uri).hostname})
    if not approve:
        return redirect_with(redirect_uri, {"error": "access_denied", "state": req.state})
    code = new_token()
    await crud.add_code(db, code_hash=hash_token(code), client_id=client.client_id, user_id=user.id,
                        redirect_uri=redirect_uri, code_challenge=req.code_challenge,
                        resource=settings.mcp_resource_url, scope=SCOPE, expires_at=datetime.now(UTC) + CODE_TTL)
    return redirect_with(redirect_uri, {"code": code, "state": req.state})


# --- token ---------------------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Tokens:
    access: str
    refresh: str

    @classmethod
    def new(cls) -> "Tokens":
        return cls(new_token(), new_token())

    def fields(self) -> dict:
        """The grant columns: hashes and expiries. Using the connector keeps it connected: each refresh starts a new
        MCP_REFRESH_TOKEN_DAYS."""
        now = datetime.now(UTC)
        return {"access_hash": hash_token(self.access),
                "access_expires_at": now + timedelta(minutes=settings.mcp_access_token_minutes),
                "refresh_hash": hash_token(self.refresh),
                "refresh_expires_at": now + timedelta(days=settings.mcp_refresh_token_days)}

    def response(self) -> dict:
        return {"access_token": self.access, "token_type": "Bearer", "expires_in": settings.mcp_access_token_minutes * 60,
                "refresh_token": self.refresh, "scope": SCOPE}


def _invalid_grant() -> OAuthError:
    return OAuthError("invalid_grant", "The code or refresh token is invalid or has expired.")


def _verifier_ok(verifier: str, challenge: str) -> bool:
    if not _VERIFIER.fullmatch(verifier):
        return False
    digest = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return hmac.compare_digest(digest, challenge)


async def _is_active(db: AsyncSession, user_id: UUID) -> bool:
    user = await db.get(User, user_id)
    return user is not None and user.is_active


async def token(db: AsyncSession, form: dict[str, str]) -> dict:
    grant_type = form.get("grant_type")
    if not grant_type:
        raise OAuthError("invalid_request", "grant_type is required.")
    if grant_type not in ("authorization_code", "refresh_token"):
        raise OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.")
    client = await crud.get_client(db, form["client_id"]) if form.get("client_id") else None
    if client is None:
        raise OAuthError("invalid_client", "Unknown client.", 401)
    if not _resource_ok(form.get("resource")):
        raise OAuthError("invalid_target", "Unknown resource.")
    if grant_type == "authorization_code":
        return await _exchange_code(db, client, form)
    return await _refresh(db, client, form)


async def _exchange_code(db: AsyncSession, client: McpOAuthClient, form: dict[str, str]) -> dict:
    if not form.get("code") or not form.get("code_verifier"):
        raise OAuthError("invalid_request", "code and code_verifier are required.")
    row = await crud.get_code(db, hash_token(form["code"]))
    if row is None or row.client_id != client.client_id:
        raise _invalid_grant()
    mine = (McpOAuthGrant.user_id == row.user_id, McpOAuthGrant.client_id == client.client_id)
    if not await crud.use_code(db, row.id):
        # A second use means the code leaked: whatever it was exchanged for is revoked too (RFC 6749 4.1.2).
        await crud.revoke(db, *mine)
        raise _invalid_grant()
    if (utc(row.expires_at) <= datetime.now(UTC) or form.get("redirect_uri", row.redirect_uri) != row.redirect_uri
            or not _verifier_ok(form["code_verifier"], row.code_challenge) or not await _is_active(db, row.user_id)):
        raise _invalid_grant()
    await crud.revoke(db, *mine)  # one live grant per user and client: connecting again replaces the old one
    tokens = Tokens.new()
    await crud.add_grant(db, client_id=client.client_id, user_id=row.user_id, **tokens.fields())
    return tokens.response()


async def _refresh(db: AsyncSession, client: McpOAuthClient, form: dict[str, str]) -> dict:
    if not form.get("refresh_token"):
        raise OAuthError("invalid_request", "refresh_token is required.")
    old_hash = hash_token(form["refresh_token"])
    grant = await crud.grant_by_refresh(db, old_hash)
    if (grant is None or grant.client_id != client.client_id or grant.revoked_at is not None
            or utc(grant.refresh_expires_at) <= datetime.now(UTC) or not await _is_active(db, grant.user_id)):
        raise _invalid_grant()
    tokens = Tokens.new()
    if not await crud.rotate(db, grant.id, old_hash, **tokens.fields()):
        raise _invalid_grant()
    return tokens.response()


async def revoke_token(db: AsyncSession, token_value: str | None, client_id: str | None) -> None:
    """RFC 7009: an access or a refresh token ends the whole grant; an unknown token is not an error."""
    if not token_value:
        return
    digest = hash_token(token_value)
    grant = await crud.grant_by_access(db, digest) or await crud.grant_by_refresh(db, digest)
    if grant is not None and (not client_id or client_id == grant.client_id):
        await crud.revoke(db, McpOAuthGrant.id == grant.id)


# --- discovery documents (RFC 9728, RFC 8414) ------------------------------------------------------------------------

def resource_metadata() -> dict:
    return {"resource": settings.mcp_resource_url, "authorization_servers": [settings.mcp_base_url],
            "scopes_supported": [SCOPE], "bearer_methods_supported": ["header"]}


def server_metadata() -> dict:
    base = settings.mcp_base_url
    return {
        "issuer": base,
        "authorization_endpoint": f"{base}/oauth/authorize",
        "token_endpoint": f"{base}/oauth/token",
        "registration_endpoint": f"{base}/oauth/register",
        "revocation_endpoint": f"{base}/oauth/revoke",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "scopes_supported": [SCOPE],
    }
