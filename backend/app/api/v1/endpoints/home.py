"""Home page: one hierarchy-aware summary call (services/home.py)."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, get_scope, require_permission
from app.core.db import get_db
from app.schemas.home import HomeSummary
from app.services import home as svc
from app.services.reference import load_config

router = APIRouter(tags=["Home"])


@router.get("/home", response_model=HomeSummary, dependencies=[Depends(require_permission("home.view"))])
async def home_summary(scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Everything the Home page shows, calculated on the server over the caller's scope.

    The layout follows the caller's place in the reporting hierarchy (services/home.view_of); an administrator
    working as another user (Work as) gets that user's Home. Read-only like every Home call."""
    return await svc.home_summary(db, await load_config(db), scope)
