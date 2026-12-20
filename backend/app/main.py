import logging
from contextlib import asynccontextmanager, nullcontext

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware
from starlette.routing import Route

from app.api.deps import get_current_user
from app.api.v1.endpoints.auth import redirect_router as auth_redirect_router
from app.api.v1.endpoints.auth import router as auth_router
from app.api.v1.router import api_router
from app.core.config import settings
from app.core.security import verify_api_key

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Shows which database this instance is bound to (easy to start against the wrong
    # one with several .env files around). Password is masked; print() because the
    # app logger has no handler under uvicorn's default logging config.
    from sqlalchemy.engine import make_url

    print(f"Database: {make_url(settings.database_url).render_as_string(hide_password=True)}", flush=True)

    # The daily notification scans run from an in-process APScheduler. Tests use
    # httpx.ASGITransport, which never fires the lifespan, so this stays off
    # under pytest regardless of settings.enable_scheduler.
    scheduler = None
    if settings.enable_scheduler:
        from app.core.scheduler import build_scheduler

        scheduler = build_scheduler()
        scheduler.start()
        logger.info("notification scheduler started")
    sessions = getattr(_app.state, "mcp_sessions", None)
    try:
        async with sessions.run() if sessions is not None else nullcontext():
            yield
    finally:
        if scheduler is not None:
            scheduler.shutdown(wait=False)


def _mount_mcp(app: FastAPI) -> None:
    """The Claude connector (docs/MCP_SERVER.md): /mcp and its OAuth endpoints exist only when MCP_ENABLED. Imported
    here so that a server without it never loads the MCP SDK."""
    from app.api.oauth import consent_router, router
    from app.mcp_server.app import build

    gate, app.state.mcp_sessions = build()
    # An exact route, not a mount: a mount would answer POST /mcp with a redirect to /mcp/.
    app.router.routes.append(Route("/mcp", endpoint=gate))
    app.include_router(router)
    app.include_router(consent_router, prefix="/api/v1", dependencies=[Depends(verify_api_key)])


def create_app() -> FastAPI:
    app = FastAPI(title=f"{settings.app_name} API", version="1.0.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Only used transiently by Authlib to hold OIDC state/nonce/PKCE during the
    # Entra redirect round-trip, separate from our own long-lived session cookie
    # (core/session.py).
    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.session_secret,
        same_site="lax",
        https_only=settings.session_cookie_secure,
    )

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    # /auth/* must stay reachable without an existing session (login/callback/config).
    app.include_router(auth_router, prefix="/api/v1", dependencies=[Depends(verify_api_key)])
    # Entra login/callback are browser navigations (no way to send X-API-Key), so they
    # are mounted without the API-key dependency.
    app.include_router(auth_redirect_router, prefix="/api/v1")
    # Everything else requires both the shared API key and a valid session. Add a
    # global write-hook dependency here (e.g. activity tracking) if the domain needs one.
    app.include_router(
        api_router,
        prefix="/api/v1",
        dependencies=[Depends(verify_api_key), Depends(get_current_user)],
    )

    if settings.mcp_enabled:
        _mount_mcp(app)
    return app


app = create_app()
