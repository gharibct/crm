"""Lead Insights (decision 2026-12-11): summary with facets, the leads behind it, and the user's saved views. Figures
are over the caller's visibility scope (services/lead_analysis.py)."""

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
from app.schemas.analysis import Facet, SavedViewIn, SavedViewRead, SavedViewUpdate
from app.schemas.common import Page
from app.schemas.lead_analysis import LeadRecord, LeadSummary
from app.services import analysis as base
from app.services import lead_analysis as svc
from app.services.reference import load_config

router = APIRouter(prefix="/lead-analysis", tags=["Lead Insights"], dependencies=[Depends(require_permission("lead_analysis.view"))])


@router.get("/summary", response_model=LeadSummary)
async def summary(q: base.AnalysisQuery = Depends(svc.query_params), scope: Scope = Depends(get_scope),
                  db: AsyncSession = Depends(get_db)):
    """KPIs, the summary grouped by `group_by` and every filter's values."""
    return await svc.summary(db, await load_config(db), scope, q)


@router.get("/facet", response_model=Facet)
async def facet(key: str = Query(...), search: str = Query(default="", max_length=100),
                q: base.AnalysisQuery = Depends(svc.query_params), scope: Scope = Depends(get_scope),
                db: AsyncSession = Depends(get_db)):
    """One filter's values narrowed by name, for long lists."""
    return await svc.facet_search(db, await load_config(db), scope, q, key, search)


@router.get("/records", response_model=Page[LeadRecord])
async def records(q: base.AnalysisQuery = Depends(svc.query_params), search: str | None = Query(default=None, max_length=100),
                  sort: str = Query(default="-created"), page: PaginationParams = Depends(pagination_params),
                  scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """The leads behind the figures."""
    return await svc.records(db, await load_config(db), scope, q, search, sort, page)


# Saved views belong to the signed-in person, not to whoever they are working as; apart from Sales Insights' views.
@router.get("/views", response_model=list[SavedViewRead])
async def list_views(user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    return await base.list_views(db, user.id, svc.LEADS_PAGE)


@router.post("/views", response_model=SavedViewRead, status_code=201)
async def create_view(payload: SavedViewIn, user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    return await base.create_view(db, user.id, payload, svc.LEADS_PAGE)


@router.patch("/views/{view_id}", response_model=SavedViewRead)
async def update_view(view_id: UUID, payload: SavedViewUpdate, user: User = Depends(get_signed_in_user),
                      db: AsyncSession = Depends(get_db)):
    return await base.update_view(db, user.id, view_id, payload, svc.LEADS_PAGE)


@router.delete("/views/{view_id}", status_code=204)
async def delete_view(view_id: UUID, user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    await base.delete_view(db, user.id, view_id, svc.LEADS_PAGE)
