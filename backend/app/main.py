import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware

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
    try:
        yield
    finally:
        if scheduler is not None:
            scheduler.shutdown(wait=False)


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
