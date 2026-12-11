"""Analysis Explorer (decision 2026-12-11): summary with facets, the records behind it, and the user's saved views.
Figures are over the caller's visibility scope (services/analysis.py)."""

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    get_scope,
    get_signed_in_user,
    pagination_params,
    require_permission,
)
from app.core.db import get_db
from app.models.users import User
from app.schemas.analysis import AnalysisRecord, AnalysisSummary, Facet, SavedViewIn, SavedViewRead, SavedViewUpdate
from app.schemas.common import Page
from app.services import analysis as svc
from app.services.reference import load_config

router = APIRouter(prefix="/analysis", tags=["Analysis Explorer"], dependencies=[Depends(require_permission("analysis.view"))])


@router.get("/summary", response_model=AnalysisSummary)
async def summary(q: svc.AnalysisQuery = Depends(svc.query_params), scope: Scope = Depends(get_scope),
                  db: AsyncSession = Depends(get_db)):
    """KPIs, the summary grouped by `group_by` (with the target overlay where it applies) and every filter's values
    with their totals under the other filters."""
    return await svc.summary(db, await load_config(db), scope, q)


@router.get("/facet", response_model=Facet)
async def facet(key: str = Query(...), search: str = Query(default="", max_length=100),
                q: svc.AnalysisQuery = Depends(svc.query_params), scope: Scope = Depends(get_scope),
                db: AsyncSession = Depends(get_db)):
    """One filter's values narrowed by name, for long lists."""
    return await svc.facet_search(db, await load_config(db), scope, q, key, search)


@router.get("/records", response_model=Page[AnalysisRecord])
async def records(q: svc.AnalysisQuery = Depends(svc.query_params), search: str | None = Query(default=None, max_length=100),
                  sort: str = Query(default="-amount"), page: PaginationParams = Depends(pagination_params),
                  scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """The opportunities (leads for Lead Count) behind the figures, with what each adds under the filters."""
    return await svc.records(db, await load_config(db), scope, q, search, sort, page)


# Saved views belong to the signed-in person, not to whoever they are working as.
@router.get("/views", response_model=list[SavedViewRead])
async def list_views(user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    return await svc.list_views(db, user.id)


@router.post("/views", response_model=SavedViewRead, status_code=201)
async def create_view(payload: SavedViewIn, user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    return await svc.create_view(db, user.id, payload)


@router.patch("/views/{view_id}", response_model=SavedViewRead)
async def update_view(view_id: UUID, payload: SavedViewUpdate, user: User = Depends(get_signed_in_user),
                      db: AsyncSession = Depends(get_db)):
    return await svc.update_view(db, user.id, view_id, payload)


@router.delete("/views/{view_id}", status_code=204)
async def delete_view(view_id: UUID, user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    await svc.delete_view(db, user.id, view_id)
