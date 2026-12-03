"""Home page: one hierarchy-aware summary call (services/home.py)."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, get_scope, require_permission
from app.core.db import get_db
from app.schemas.home import HomeSummary
from app.services import home as svc
from app.services.reference import load_config

router = APIRouter(tags=["Home"])


@router.get("/home", response_model=HomeSummary, dependencies=[Depends(require_permission("home.view"))])
async def home_summary(
    as_view: Literal["head", "manager", "salesperson"] | None = Query(
        default=None, description="Role administrators only: preview this Home layout (top-bar Work as)."
    ),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Everything the Home page shows, calculated on the server over the caller's scope.

    The layout follows the caller's place in the reporting hierarchy (services/home.view_of). A role administrator
    previewing another layout ("Work as", for testing and support) keeps their own identity and data visibility:
    only the layout changes. Read-only like every Home call."""
    if as_view is not None and as_view != svc.view_of(scope) and not scope.can("admin.roles"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a role administrator can preview another Home layout.")
    return await svc.home_summary(db, await load_config(db), scope, view=as_view)
