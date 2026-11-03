"""Dashboard / pipeline figures and standard reports, over the caller's scope."""

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, get_scope
from app.core.db import get_db
from app.schemas.analytics import PipelineAnalytics, ReportResult
from app.services import analytics as svc
from app.services import reports as report_svc
from app.services.opportunities import OppFilters, opp_filter_params
from app.services.reference import load_config

router = APIRouter(tags=["Analytics"])


@router.get("/analytics/pipeline", response_model=PipelineAnalytics)
async def pipeline(
    f: OppFilters = Depends(opp_filter_params),
    by: str = Query(default="owner", description="Breakdown: a dimension id, 'owner' or 'unit'."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await svc.pipeline(db, await load_config(db), scope, f, by)


@router.get("/reports", response_model=list[dict])
async def list_reports():
    return [{"id": key, "title": title} for key, title in report_svc.REPORTS.items()]


@router.get("/reports/{report_id}", response_model=ReportResult)
async def run_report(
    report_id: str,
    fy_id: UUID | None = Query(default=None, description="Defaults to the current financial year."),
    by: str | None = Query(default=None, description="Grouping for reports that offer options."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await report_svc.run_report(db, await load_config(db), scope, report_id, fy_id, by)
