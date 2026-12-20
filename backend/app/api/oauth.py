"""OAuth endpoints of the Claude connector (docs/MCP_SERVER.md section 7), mounted by main.py only when MCP_ENABLED.
`router` is called by Claude and by browser navigation, so it has no X-API-Key; `consent_router` is our own consent
page's API (session + API key)."""

import json
from urllib.parse import parse_qsl, urlencode, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, RedirectResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_signed_in_user
from app.core.config import settings
from app.core.db import get_db
from app.models.users import User
from app.schemas.mcp import ConsentIn, ConsentRead, ConsentResult
from app.services import mcp_oauth as svc
from app.services.assistant.ratelimit import RateLimiter

router = APIRouter(tags=["Claude connector (OAuth)"])
consent_router = APIRouter(prefix="/oauth", tags=["Claude connector (OAuth)"])

_NO_STORE = {"Cache-Control": "no-store", "Pragma": "no-cache"}
_MAX_BODY = 16_384


def _error(exc: svc.OAuthError) -> JSONResponse:
    return JSONResponse({"error": exc.error, "error_description": exc.description}, exc.status, headers=_NO_STORE)


def _check_rate(request: Request, limiter: RateLimiter, per_minute: int) -> None:
    """Behind nginx the address is the caller's: uvicorn trusts X-Forwarded-For from the local proxy."""
    address = request.client.host if request.client else "unknown"
    if not limiter.allow(address, per_minute):
        raise svc.OAuthError("temporarily_unavailable", "Too many requests. Try again shortly.",
                             status.HTTP_429_TOO_MANY_REQUESTS)


async def _body(request: Request) -> bytes:
    """The request body, refused beyond _MAX_BODY: these endpoints are anonymous."""
    out = b""
    async for chunk in request.stream():
        out += chunk
        if len(out) > _MAX_BODY:
            raise svc.OAuthError("invalid_request", "The request is too large.", status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
    return out


async def _form(request: Request) -> dict[str, str]:
    if not request.headers.get("content-type", "").startswith("application/x-www-form-urlencoded"):
        raise svc.OAuthError("invalid_request", "Send application/x-www-form-urlencoded.")
    try:
        pairs = parse_qsl((await _body(request)).decode(), keep_blank_values=True, max_num_fields=30)
    except ValueError as exc:
        raise svc.OAuthError("invalid_request", "The form could not be read.") from exc
    form = dict(pairs)
    if len(form) != len(pairs):
        raise svc.OAuthError("invalid_request", "A parameter was sent twice.")
    return form


@router.get("/.well-known/oauth-protected-resource/mcp")
@router.get("/.well-known/oauth-protected-resource")
async def protected_resource_metadata() -> dict:
    return svc.resource_metadata()


@router.get("/.well-known/oauth-authorization-server")
async def authorization_server_metadata() -> dict:
    return svc.server_metadata()


@router.post("/oauth/register")
async def register(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    try:
        _check_rate(request, svc.register_limiter, svc.REGISTER_PER_MINUTE)
        try:
            body = json.loads(await _body(request))
        except ValueError as exc:
            raise svc.OAuthError("invalid_client_metadata", "Send a JSON object.") from exc
        client = await svc.register(db, body)
    except svc.OAuthError as exc:
        return _error(exc)
    return JSONResponse({
        "client_id": client.client_id, "client_id_issued_at": int(client.created_at.timestamp()),
        "client_name": client.client_name or "", "redirect_uris": client.redirect_uris,
        "token_endpoint_auth_method": "none", "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"], "scope": svc.SCOPE,
    }, status.HTTP_201_CREATED, headers=_NO_STORE)


@router.get("/oauth/authorize")
async def authorize(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """Checks the request and hands over to the consent page, which signs the user in first when needed. The switches
    are checked there, for the signed-in user, so they see why it is refused."""
    params = dict(request.query_params)
    try:
        client, redirect_uri = await svc.client_for(db, params.get("client_id"), params.get("redirect_uri"))
    except svc.OAuthError as exc:
        return _error(exc)
    try:
        svc.check_authorize(params)
    except svc.OAuthError as exc:
        state = params.get("state")
        return RedirectResponse(svc.redirect_with(redirect_uri, {
            "error": exc.error, "error_description": exc.description,
            "state": state if state and len(state) <= svc.MAX_STATE_CHARS else None,
        }), status.HTTP_302_FOUND, headers=_NO_STORE)
    req = svc.sign_request(svc.AuthRequest(client.client_id, redirect_uri, params["code_challenge"], params.get("state")))
    return RedirectResponse(f"{settings.frontend_base_url.rstrip('/')}/oauth/consent?{urlencode({'req': req})}",
                            status.HTTP_302_FOUND, headers=_NO_STORE)


@router.post("/oauth/token")
async def token(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    try:
        _check_rate(request, svc.token_limiter, svc.TOKEN_PER_MINUTE)
        return JSONResponse(await svc.token(db, await _form(request)), headers=_NO_STORE)
    except svc.OAuthError as exc:
        return _error(exc)


@router.post("/oauth/revoke")
async def revoke(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    try:
        _check_rate(request, svc.token_limiter, svc.TOKEN_PER_MINUTE)
        form = await _form(request)
    except svc.OAuthError as exc:
        return _error(exc)
    await svc.revoke_token(db, form.get("token"), form.get("client_id"))
    return Response(status_code=status.HTTP_200_OK, headers=_NO_STORE)


# --- the consent page's API -----------------------------------------------------------------------------------------

def _read(req: str) -> svc.AuthRequest:
    parsed = svc.read_request(req)
    if parsed is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, {
            "code": "CONSENT_EXPIRED", "message": "This request has expired. Go back to Claude and connect again."})
    return parsed


def _refused(exc: svc.OAuthError) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, {"code": "CONSENT_INVALID", "message": exc.description})


@consent_router.get("/consent", response_model=ConsentRead)
async def consent_details(req: str = Query(), user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    """Who is asking, for the signed-in user, and why it would be refused, if it would."""
    parsed = _read(req)
    try:
        client, redirect_uri = await svc.client_for(db, parsed.client_id, parsed.redirect_uri)
    except svc.OAuthError as exc:
        raise _refused(exc) from exc
    code, message = await svc.blocked(db, user) or (None, None)
    return ConsentRead(client_name=client.client_name, redirect_host=urlsplit(redirect_uri).hostname or "",
                       local=svc.is_loopback(redirect_uri), user_name=user.full_name,
                       environment_label=settings.mcp_environment_label, blocked_code=code, blocked_message=message)


@consent_router.post("/consent", response_model=ConsentResult)
async def consent(body: ConsentIn, user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    """The decision of the person who signed in. Work as is ignored: a connector always acts as that person."""
    parsed = _read(body.req)
    if body.approve and (refused := await svc.blocked(db, user)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, {"code": refused[0], "message": refused[1]})
    try:
        return ConsentResult(redirect=await svc.decide(db, user, parsed, body.approve))
    except svc.OAuthError as exc:
        raise _refused(exc) from exc
