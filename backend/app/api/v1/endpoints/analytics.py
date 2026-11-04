"""Sales Pipeline & Forecast Dashboard, Sales Performance Dashboard and the
predefined report catalogue (viewer + Excel export). All figures in USD, computed
over the caller's scope by services/analytics.py."""

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope, get_scope, pagination_params
from app.core.db import get_db
from app.schemas.analytics import ClosedRow, DealRow, InitiativeFunnel, PerformanceDashboard, PipelineDashboard, ReportInfo, ReportResult
from app.schemas.common import Page
from app.schemas.enums import AgeingBucket, ClosedOutcome, InitiativeState, MainStatus, PipelineSort
from app.services import analytics as svc
from app.services import initiatives as si_svc
from app.services import reports as report_svc
from app.services.excel import csv_response, workbook_response
from app.services.reference import REPORTING_CURRENCY, load_config

router = APIRouter(tags=["Dashboards & Reports"])


@router.get("/dashboards/initiative-funnel", response_model=InitiativeFunnel)
async def initiative_funnel(
    f: si_svc.InitiativeFilters = Depends(si_svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Sales Initiative funnel (list Funnel view): reached per band and conversion from stage
    history, with the list's filters except stage / state."""
    return await svc.initiative_funnel(db, await load_config(db), scope, f)


@router.get("/dashboards/pipeline", response_model=PipelineDashboard)
async def pipeline_dashboard(
    f: svc.DashFilters = Depends(svc.dash_filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    return await svc.pipeline_dashboard(db, await load_config(db), scope, f)


@router.get("/dashboards/pipeline/opportunities", response_model=Page[DealRow])
async def pipeline_opportunities(
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    sub_stage_id: UUID | None = Query(default=None),
    ageing: AgeingBucket | None = Query(default=None, description="Days in the current stage."),
    attention: bool = Query(default=False, description="Only records needing attention (no next step, past close, stale, long open)."),
    long_open: bool = Query(default=False, description="Only records open more than 90 days."),
    sort: PipelineSort = Query(default=PipelineSort.VALUE),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await svc.pipeline_opportunities(
        db, await load_config(db), scope, f, sub_stage_id=sub_stage_id, ageing=ageing, attention=attention,
        sort=sort, page=pagination, long_open=long_open,
    )


@router.get("/dashboards/performance", response_model=PerformanceDashboard)
async def performance_dashboard(
    f: svc.DashFilters = Depends(svc.dash_filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    return await svc.performance_dashboard(db, await load_config(db), scope, f)


@router.get("/dashboards/performance/closed", response_model=Page[ClosedRow])
async def performance_closed(
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    outcome: ClosedOutcome | None = Query(default=None),
    loss_reason_id: UUID | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await svc.performance_closed(
        db, await load_config(db), scope, f, outcome=outcome, loss_reason_id=loss_reason_id, page=pagination
    )


@router.get("/reports", response_model=list[ReportInfo])
async def report_catalogue():
    return report_svc.CATALOGUE


async def _run(db, scope, report_id, f, main_status, state, classification_id) -> ReportResult:
    return await report_svc.run(
        db, await load_config(db), scope, report_id, f, main_status=main_status, state=state, classification_id=classification_id
    )


@router.get("/reports/{report_id}", response_model=ReportResult)
async def run_report(
    report_id: str,
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    main_status: MainStatus | None = Query(default=None),
    state: InitiativeState | None = Query(default=None),
    classification_id: UUID | None = Query(default=None),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await _run(db, scope, report_id, f, main_status, state, classification_id)


@router.get("/reports/{report_id}/export")
async def export_report(
    report_id: str,
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    main_status: MainStatus | None = Query(default=None),
    state: InitiativeState | None = Query(default=None),
    classification_id: UUID | None = Query(default=None),
    format_: str = Query(default="xlsx", alias="format", pattern="^(xlsx|csv)$", description="xlsx (formatted) or csv (plain, for loading elsewhere)."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    result = await _run(db, scope, report_id, f, main_status, state, classification_id)
    headers = [f"{c.label} ({REPORTING_CURRENCY})" if c.kind == "money" else c.label for c in result.columns]
    rows = [[row.get(c.key) for c in result.columns] for row in result.rows]
    if format_ == "csv":
        return csv_response(result.title, headers, rows)
    money = {i for i, c in enumerate(result.columns) if c.kind in ("money", "number")}
    subtitle = f"{result.period_label} · {result.description}" + (" (truncated)" if result.truncated else "")
    return workbook_response(result.title, headers, rows, subtitle=subtitle, money_columns=money)
