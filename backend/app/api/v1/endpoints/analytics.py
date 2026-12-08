"""Sales Pipeline & Forecast Dashboard, Sales Performance Dashboard and the
predefined report catalogue (viewer + Excel export). All figures in USD, computed
over the caller's scope by services/analytics.py."""

from dataclasses import replace
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope, get_scope, pagination_params, require_permission
from app.core.db import get_db
from app.schemas.analytics import (
    ClosedRow,
    DealRow,
    FunnelMatrix,
    LeadFunnel,
    OpportunityFunnel,
    PerformanceDashboard,
    PipelineDashboard,
    ReportInfo,
    ReportResult,
)
from app.schemas.common import Page
from app.schemas.enums import (
    AgeingBucket,
    ClosedOutcome,
    ClosedSort,
    ForecastCategory,
    FunnelCode,
    LeadStatus,
    OpportunityState,
    PipelineSort,
)
from app.services import analytics as svc
from app.services import funnel_matrix as matrix_svc
from app.services import leads as lead_svc
from app.services import opportunities as opp_svc
from app.services import reports as report_svc
from app.services.excel import csv_response, multi_sheet_response, workbook_response
from app.services.reference import REPORTING_CURRENCY, load_config

router = APIRouter(tags=["Dashboards & Reports"])


@router.get("/dashboards/opportunity-funnel", response_model=OpportunityFunnel, dependencies=[Depends(require_permission("opportunity.view"))])
async def opportunity_funnel(
    f: opp_svc.OpportunityFilters = Depends(opp_svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Opportunity funnel (list Funnel view): reached per band and conversion from stage history, with the list's
    filters except stage / state."""
    return await svc.opportunity_funnel(db, await load_config(db), scope, f)


@router.get("/dashboards/lead-funnel", response_model=LeadFunnel, dependencies=[Depends(require_permission("lead.view"))])
async def lead_funnel(
    f: lead_svc.LeadFilters = Depends(lead_svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Lead funnel (list Funnel view): reached per Lead sub-stage and Converted, with the list's filters except
    stage / status."""
    return await svc.lead_funnel(db, await load_config(db), scope, f)


def _with_categories(f: svc.DashFilters, category: list[ForecastCategory] | None) -> svc.DashFilters:
    return replace(f, categories=frozenset(category or ()))


@router.get("/dashboards/pipeline", response_model=PipelineDashboard, dependencies=[Depends(require_permission("pipeline.view"))])
async def pipeline_dashboard(
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    category: list[ForecastCategory] | None = Query(default=None, description="Repeatable: narrows the open pipeline."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await svc.pipeline_dashboard(db, await load_config(db), scope, _with_categories(f, category))


@router.get("/dashboards/pipeline/opportunities", response_model=Page[DealRow], dependencies=[Depends(require_permission("pipeline.view"))])
async def pipeline_opportunities(
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    category: list[ForecastCategory] | None = Query(default=None, description="Repeatable: narrows the open pipeline."),
    funnel_code: FunnelCode | None = Query(default=None, description="Only this forecast category (L1 / L2 / L3)."),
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
        db, await load_config(db), scope, _with_categories(f, category), sub_stage_id=sub_stage_id, ageing=ageing,
        attention=attention, sort=sort, page=pagination, long_open=long_open, funnel_code=funnel_code,
    )


@router.get("/dashboards/performance", response_model=PerformanceDashboard, dependencies=[Depends(require_permission("performance.view"))])
async def performance_dashboard(
    f: svc.DashFilters = Depends(svc.dash_filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    return await svc.performance_dashboard(db, await load_config(db), scope, f)


@router.get("/dashboards/performance/closed", response_model=Page[ClosedRow], dependencies=[Depends(require_permission("performance.view"))])
async def performance_closed(
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    outcome: ClosedOutcome | None = Query(default=None),
    loss_reason_id: UUID | None = Query(default=None),
    sort: ClosedSort = Query(default=ClosedSort.CLOSED),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await svc.performance_closed(
        db, await load_config(db), scope, f, outcome=outcome, loss_reason_id=loss_reason_id, page=pagination, sort=sort
    )


def _matrix_params(
    outcome: matrix_svc.Outcome = Query(default=matrix_svc.Outcome.FUNNEL, description="Funnel-wise, or only won / lost / hold."),
    period_by: matrix_svc.Grain = Query(default=matrix_svc.Grain.YEAR, description="Columns: year, quarter, month or one total."),
    all_years: bool = Query(default=False, description="Every financial year instead of fy_id (default: the current one)."),
    team: matrix_svc.TeamView | None = Query(default=None, description="me / team / all (default: the widest the caller has)."),
    by_person: bool = Query(default=True, description="One block per salesperson, or combined."),
) -> matrix_svc.MatrixParams:
    return matrix_svc.MatrixParams(outcome=outcome, grain=period_by, all_years=all_years, team=team, by_person=by_person)


@router.get("/dashboards/funnel-matrix", response_model=FunnelMatrix, dependencies=[Depends(require_permission("performance.view"))])
async def funnel_matrix(
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    p: matrix_svc.MatrixParams = Depends(_matrix_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Funnel & Performance Matrix: count and value by salesperson, funnel bucket and period, with the deals behind it."""
    return await matrix_svc.build(db, await load_config(db), scope, f, p)


def _with_legacy_id(columns, rows) -> list[tuple[str, str, str]]:
    """Opportunity rows carry the Legacy ID in downloads only, beside the Opportunity ID; screens don't show it."""
    out = list(columns)
    if rows and "legacy_code" in rows[0]:
        out.insert(1, ("legacy_code", "Legacy ID", "text"))
    return out


@router.get("/dashboards/funnel-matrix/export", dependencies=[Depends(require_permission("performance.view", "report.export"))])
async def export_funnel_matrix(
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    p: matrix_svc.MatrixParams = Depends(_matrix_params),
    format_: str = Query(default="xlsx", alias="format", pattern="^(xlsx|csv)$", description="xlsx (Summary + Detail) or csv (Detail only)."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    m = await matrix_svc.build(db, await load_config(db), scope, f, p)
    title = "Funnel & Performance Matrix"
    columns = _with_legacy_id(matrix_svc.DETAIL_COLUMNS, m.detail)
    detail_headers = [f"{label} ({REPORTING_CURRENCY})" if kind == "money" else label for _, label, kind in columns]
    detail_rows = [[row.get(key) for key, _, _ in columns] for row in m.detail]
    if format_ == "csv":
        return csv_response(title, detail_headers, detail_rows)
    headers = ["Salesperson", "Funnel"]
    for c in m.periods:
        headers += [f"{c.label} · Count", f"{c.label} · Value ({REPORTING_CURRENCY})"]
    headers += ["Total · Count", f"Total · Value ({REPORTING_CURRENCY})"]
    money = {i for i, h in enumerate(headers) if "Value" in h}
    summary = []
    for r in m.pivot:
        line: list = [r.owner, r.bucket]
        for c in m.periods:
            cell = r.cells.get(c.key)
            line += [cell.count if cell else 0, cell.value if cell else 0]
        summary.append(line + [r.total.count, r.total.value])
    scope_note = f"{m.fy_label} · period by {m.grain} · {m.outcome} · {m.team} · {m.deal_count} deals"
    detail_money = {i for i, (_, _, kind) in enumerate(columns) if kind in ("money", "number")}
    return multi_sheet_response(title, [
        ("Summary", headers, summary, money, scope_note),
        ("Detail", detail_headers, detail_rows, detail_money, scope_note + (" (truncated)" if m.truncated else "")),
    ])


@router.get("/reports", response_model=list[ReportInfo], dependencies=[Depends(require_permission("report.view"))])
async def report_catalogue():
    return report_svc.CATALOGUE


async def _run(db, scope, report_id, f, state, lead_status, classification_id) -> ReportResult:
    return await report_svc.run(
        db, await load_config(db), scope, report_id, f, state=state, lead_status=lead_status, classification_id=classification_id
    )


@router.get("/reports/{report_id}", response_model=ReportResult, dependencies=[Depends(require_permission("report.view"))])
async def run_report(
    report_id: str,
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    state: OpportunityState | None = Query(default=None, description="Opportunity Register."),
    lead_status: LeadStatus | None = Query(default=None, description="Lead Register."),
    classification_id: UUID | None = Query(default=None),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    return await _run(db, scope, report_id, f, state, lead_status, classification_id)


@router.get("/reports/{report_id}/export", dependencies=[Depends(require_permission("report.view", "report.export"))])
async def export_report(
    report_id: str,
    f: svc.DashFilters = Depends(svc.dash_filter_params),
    state: OpportunityState | None = Query(default=None, description="Opportunity Register."),
    lead_status: LeadStatus | None = Query(default=None, description="Lead Register."),
    classification_id: UUID | None = Query(default=None),
    format_: str = Query(default="xlsx", alias="format", pattern="^(xlsx|csv)$", description="xlsx (formatted) or csv (plain, for loading elsewhere)."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    result = await _run(db, scope, report_id, f, state, lead_status, classification_id)
    columns = _with_legacy_id([(c.key, c.label, c.kind) for c in result.columns], result.rows)
    headers = [f"{label} ({REPORTING_CURRENCY})" if kind == "money" else label for _, label, kind in columns]
    rows = [[row.get(key) for key, _, _ in columns] for row in result.rows]
    if format_ == "csv":
        return csv_response(result.title, headers, rows)
    money = {i for i, (_, _, kind) in enumerate(columns) if kind in ("money", "number")}
    subtitle = f"{result.period_label} · {result.description}" + (" (truncated)" if result.truncated else "")
    return workbook_response(result.title, headers, rows, subtitle=subtitle, money_columns=money)
