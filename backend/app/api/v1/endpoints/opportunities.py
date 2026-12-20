"""Opportunities: scoped list, Kanban data and Excel export, create / edit, transitions, hold, split, line items
(what is sold), revenue projection and sale items, contributors, contacts with roles and history. Rules live in services/opportunities.py and services/sales_common.py."""

from datetime import UTC, date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    build_scope,
    get_scope,
    pagination_params,
    require_permission,
)
from app.core.db import get_db
from app.models.config import SubStage
from app.models.engagement import Activity, Task
from app.models.opportunity import Opportunity, OpportunityLineItem
from app.models.order import CustomerOrder
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import LineStatus, LookupCategory, OwnedEntity, StageType
from app.schemas.opportunity import (
    CarriedOverRead,
    DropLineRequest,
    HoldRequest,
    OpportunityCreate,
    OpportunityChangeRead,
    OpportunityHistoryRead,
    OpportunityJourneyRead,
    OpportunityRead,
    OpportunityUpdate,
    ResumeRequest,
    SplitRequest,
    TransitionRequest,
)
from app.schemas.sales import (
    LineItemIn,
    LineItemRead,
    ListSummary,
    RevenueImpactRead,
    RevenueImpactRequest,
    RevenueIn,
    RevenuePlanIn,
    RevenueSummary,
    SaleItemIn,
    SaleItemsSummary,
    SalesContactIn,
    SalesContactRead,
    StageTotals,
)
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import opportunities as svc
from app.services import opportunity_changes as change_log
from app.services import opportunity_delivery as delivery
from app.services import opportunity_lines as lines
from app.services import opportunity_split as splitting
from app.services import ownership
from app.services import revenue_planning as planning
from app.services import sales_common as common
from app.services.excel import workbook_response
from app.services.reference import (
    REPORTING_CURRENCY,
    load_config,
    require_lookup,
    unprocessable,
)

router = APIRouter(
    prefix="/opportunities", tags=["Opportunities"], dependencies=[Depends(require_permission("opportunity.view"))]
)

_can_create = [Depends(require_permission("opportunity.create"))]
_can_delete = [Depends(require_permission("opportunity.delete"))]
M = svc.MODELS

_SORTS = {
    "created": Opportunity.created_at,
    "updated": Opportunity.updated_at,
    "name": Opportunity.name,
    "code": Opportunity.code,
    "probability": Opportunity.probability,
    "expected_close": Opportunity.expected_close_date,
    "actual_close": Opportunity.actual_close_date,
    "stage_since": Opportunity.stage_effective_date,
    "follow_up": Opportunity.next_follow_up_date,
    "stage": select(SubStage.sort_order).where(SubStage.id == Opportunity.sub_stage_id).scalar_subquery(),
}


async def _load(db: AsyncSession, user: User, opp_id: UUID) -> Opportunity:
    return await svc.get_scoped(db, await build_scope(db, user), opp_id)


attachment_svc.register_target(
    "opportunity", attachment_svc.AttachmentTarget(load=_load, guard_delete=svc.guard_attachment_delete)
)


def _order(sort: str):
    descending = sort.startswith("-")
    key = sort.lstrip("-")
    column = svc.value_usd_expr() if key == "value" else _SORTS.get(key)
    if column is None:
        raise unprocessable(f"Unknown sort '{key}'.")
    if key == "follow_up":  # no follow-up date sorts last either way (portable: SQLite and Postgres)
        return [column.is_(None), column.desc() if descending else column.asc(), Opportunity.code]
    return [column.desc() if descending else column.asc(), Opportunity.code]


async def _read(db: AsyncSession, scope: Scope, opp: Opportunity) -> OpportunityRead:
    return (await svc.serialize(db, await load_config(db), scope, [opp]))[0]


# --- Reads ---------------------------------------------------------------------------


@router.get("", response_model=Page[OpportunityRead])
async def list_opportunities(
    f: svc.OpportunityFilters = Depends(svc.filter_params),
    sort: str = Query(default="-updated", description="created|updated|name|code|value|probability|expected_close|actual_close|stage_since|stage|follow_up; '-' = desc."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    cfg = await load_config(db)
    conditions = svc.scoped_conditions(cfg, scope, f)
    total = (await db.execute(select(func.count()).select_from(Opportunity).where(*conditions))).scalar_one()
    rows = list((await db.execute(
        select(Opportunity).where(*conditions).order_by(*_order(sort)).offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    return Page(items=await svc.serialize(db, cfg, scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/by-stage", response_model=list[StageTotals])
async def opportunities_by_stage(
    f: svc.OpportunityFilters = Depends(svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db),
):
    """Count and USD value per sub-stage of the filtered list (Kanban column headers)."""
    return await svc.stage_totals(db, await load_config(db), scope, f)


@router.get("/summary", response_model=ListSummary)
async def opportunities_summary(
    f: svc.OpportunityFilters = Depends(svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db),
):
    """Lifecycle card counts (open, on hold, won, lost, all), list totals and the needs-attention count, over the
    caller's scope with the same filters as the list. Declared before /{opp_id}."""
    return await svc.list_summary(db, await load_config(db), scope, f)


@router.get("/export")
async def export_opportunities(
    f: svc.OpportunityFilters = Depends(svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db),
):
    """Excel of every opportunity matching the filters (values in transaction currency and USD)."""
    cfg = await load_config(db)
    rows = list((await db.execute(
        select(Opportunity).where(*svc.scoped_conditions(cfg, scope, f)).order_by(*_order("-value"))
    )).scalars())
    reads = await svc.serialize(db, cfg, scope, rows)
    # Header classifications only; what is sold (SBU, offering / product) comes from the lines as roll-ups.
    classes = [c for c in cfg.classifications if c.is_active and not cfg.is_line_level(c)]
    headers = ["ID", "Legacy ID", "Name", "Account", "Owner", "Reporting Manager", "Sub-Stage", "Funnel", "Currency",
               "Estimated Value", f"Estimated Value ({REPORTING_CURRENCY})", "Probability %", f"Weighted ({REPORTING_CURRENCY})",
               "Expected Close", "Actual Close", "Days in Stage", "On Hold", "Loss Reason", "Lead", "Geography", "Region",
               "SBU", "Selling", *[c.name for c in classes]]
    data = [
        [r.code, r.legacy_code or "", r.name, r.account_name, r.owner_name, r.manager_name, r.sub_stage_name,
         str(r.funnel_code or ""), r.currency, r.estimated_value, round(r.estimated_value_usd, 2),
         r.probability, round(r.weighted_value_usd, 2), r.expected_close_date, r.actual_close_date, r.days_in_stage,
         "Yes" if r.on_hold else "", r.loss_reason, r.lead_code, r.geography_name, r.region_name,
         ", ".join(r.sbus), ", ".join(r.sells), *[(cfg.values[r.classifications[c.id]].name if c.id in r.classifications else "") for c in classes]]
        for r in reads
    ]
    return workbook_response("Opportunities", headers, data, money_columns={9, 10, 12})


@router.get("/{opp_id}", response_model=OpportunityRead)
async def get_opportunity(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return await _read(db, scope, await svc.get_scoped(db, scope, opp_id))


@router.get("/{opp_id}/history", response_model=list[OpportunityHistoryRead])
async def opportunity_history(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    opp = await svc.get_scoped(db, scope, opp_id)
    return await svc.history(db, await load_config(db), opp)


@router.get("/{opp_id}/changes", response_model=list[OpportunityChangeRead])
async def opportunity_changes(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Changes of the expected close date and line values: what, when, by whom and why (Timeline tab)."""
    await svc.get_scoped(db, scope, opp_id)
    return await change_log.history(db, opp_id)


@router.get("/{opp_id}/history/summary", response_model=OpportunityJourneyRead)
async def opportunity_history_summary(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Totals for the Stage history tab (total journey, time per funnel level, longest stage)."""
    opp = await svc.get_scoped(db, scope, opp_id)
    today = date.today()
    return svc.journey_summary(opp, await svc.history(db, await load_config(db), opp, today), today)


@router.get("/{opp_id}/line-items", response_model=list[LineItemRead])
async def get_line_items(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await svc.get_scoped(db, scope, opp_id)
    return await lines.line_item_reads(db, await load_config(db), await lines.line_items(db, opp_id))


@router.get("/{opp_id}/contacts", response_model=list[SalesContactRead])
async def get_contacts(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await svc.get_scoped(db, scope, opp_id)
    return await common.contact_reads(db, await load_config(db), M, opp_id)


# --- Create / edit ------------------------------------------------------------------------


@router.post("", response_model=OpportunityRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_opportunity(payload: OpportunityCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return await _read(db, scope, await svc.create(db, await load_config(db), scope, payload))


@router.patch("/{opp_id}", response_model=OpportunityRead)
async def update_opportunity(
    opp_id: UUID, payload: OpportunityUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    # A screen: a change that moves revenue rows needs the rows the user confirmed (decision 2026-12-17).
    return await _read(db, scope, await svc.update(db, await load_config(db), scope, opp_id, payload, confirm_revenue=True))


@router.put("/{opp_id}/line-items", response_model=list[LineItemRead])
async def replace_line_items(
    opp_id: UUID, items: list[LineItemIn], scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Replaces the lines (numbered 1..n; at least one). A line sent with its id keeps its revenue schedule; the
    Estimated Value becomes the sum of the lines."""
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    await svc.require_workable(db, cfg, opp)
    # No screen uses this route: the revenue of a line whose value changes follows it as proposed (decision 2026-12-17).
    impact = await planning.compute_impact(db, cfg, opp, new_close=None, line_values=planning.new_line_values(items))
    replaced = await lines.replace_lines(db, cfg, opp, items)
    previous_value = opp.estimated_value
    if replaced.values_changed:
        await svc.recompute_value(db, opp)
    svc.check_stage_requirements(cfg, opp.sub_stage_id, values={
        "bant_need": opp.bant_need, "estimated_value": opp.estimated_value,
        "expected_close_date": opp.expected_close_date, "business_category_id": opp.business_category_id,
    }, line_item_count=len(items), flow_id=opp.flow_id)
    opp.updated_by = scope.user_id
    opp.updated_at = datetime.now(UTC)
    await db.flush()
    moved = planning.apply_impact(impact, None, None, require=False)
    await db.flush()
    if replaced.value_changes:
        await change_log.record(db, opp, scope.user_id, None, line_values=list(replaced.value_changes))
    await delivery.reconcile_revenue(db, cfg, opp)
    await svc.audit(db, scope, opp, "line_items", changes={
        **({"revenue": moved} if moved else {}),
        "line_items": [replaced.before, replaced.after],
        **({"line_items_usd": [replaced.usd_before, replaced.usd_after]}
           if replaced.usd_before != replaced.usd_after and replaced.usd_after != replaced.after else {}),
        **({"estimated_value": [previous_value, opp.estimated_value]} if previous_value != opp.estimated_value else {}),
    })
    return await lines.line_item_reads(db, cfg, await lines.line_items(db, opp.id))


async def _line_target(db: AsyncSession, scope: Scope, opp_id: UUID, line_id: UUID):
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    await svc.require_workable(db, cfg, opp)
    line = await db.get(OpportunityLineItem, line_id)
    if line is None or line.opportunity_id != opp.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Line not found.")
    return cfg, opp, line


@router.post("/{opp_id}/line-items/{line_id}/drop", response_model=list[LineItemRead])
async def drop_line(
    opp_id: UUID, line_id: UUID, payload: DropLineRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Marks a line that did not materialise as Dropped (open opportunities only). It stays visible but stops counting
    in the value, roll-ups and reports. At least one line must stay active: drop everything by closing as Lost."""
    cfg, opp, line = await _line_target(db, scope, opp_id, line_id)
    if line.status == LineStatus.DROPPED.value:
        raise unprocessable("This line is already dropped.")
    if await lines.line_item_count(db, opp.id) <= 1:
        raise unprocessable("An opportunity needs at least one active line. To drop everything, close it as Closed Lost.",
                            "LINE_LAST_ACTIVE")
    require_lookup(cfg, payload.reason_id, LookupCategory.LOSS_REASON, "drop reason")
    await lines.set_line_status(db, line, LineStatus.DROPPED, reason_id=payload.reason_id, remarks=payload.remarks)
    previous = opp.estimated_value
    await svc.recompute_value(db, opp)
    await delivery.reconcile_revenue(db, cfg, opp)
    _touch(scope, opp)
    await svc.audit(db, scope, opp, "line_drop", line=line.line_number, description=line.description, value=line.line_value,
                 reason=cfg.lookup_label(payload.reason_id), remarks=payload.remarks, changes={"estimated_value": [previous, opp.estimated_value]})
    return await lines.line_item_reads(db, cfg, await lines.line_items(db, opp.id))


@router.post("/{opp_id}/line-items/{line_id}/restore", response_model=list[LineItemRead])
async def restore_line(opp_id: UUID, line_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Brings a dropped line back while the opportunity is still open."""
    cfg, opp, line = await _line_target(db, scope, opp_id, line_id)
    if line.status != LineStatus.DROPPED.value:
        raise unprocessable("This line is not dropped.")
    await lines.set_line_status(db, line, LineStatus.ACTIVE)
    previous = opp.estimated_value
    await svc.recompute_value(db, opp)
    await delivery.reconcile_revenue(db, cfg, opp)
    _touch(scope, opp)
    await svc.audit(db, scope, opp, "line_restore", line=line.line_number, description=line.description,
                 changes={"estimated_value": [previous, opp.estimated_value]})
    return await lines.line_item_reads(db, cfg, await lines.line_items(db, opp.id))


# --- Revenue projection and Sale Items (services/opportunity_delivery.py) -------------------------------------------


async def _delivery_target(db: AsyncSession, scope: Scope, opp_id: UUID):
    """The opportunity, once the caller may edit it and its revenue / sale items aren't locked (lost, Inactive)."""
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    await delivery.require_delivery_editable(db, cfg, opp)
    return cfg, opp


def _touch(scope: Scope, opp: Opportunity) -> None:
    opp.updated_by, opp.updated_at = scope.user_id, datetime.now(UTC)


@router.get("/{opp_id}/revenue", response_model=RevenueSummary)
async def get_revenue(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    opp = await svc.get_scoped(db, scope, opp_id)
    return await delivery.revenue_summary(db, await load_config(db), opp)


@router.post("/{opp_id}/revenue", response_model=RevenueSummary, status_code=status.HTTP_201_CREATED)
async def add_revenue(opp_id: UUID, payload: RevenueIn, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Adds a revenue projection row; the system row gives way so the total stays the value (decision 2026-12-03)."""
    cfg, opp = await _delivery_target(db, scope, opp_id)
    row = await delivery.add_revenue(db, cfg, opp, payload)
    await delivery.balance_revenue(db, cfg, opp, row)
    _touch(scope, opp)
    await svc.audit(db, scope, opp, "revenue.add", revenue=row.description, amount=row.amount,
                 period=row.revenue_date.isoformat())
    return await delivery.revenue_summary(db, cfg, opp)


@router.post("/{opp_id}/revenue/plan", response_model=RevenueSummary)
async def plan_revenue(opp_id: UUID, payload: RevenuePlanIn, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Split revenue (decision 2026-12-17; the screen sends one line): replaces the chosen lines' projected rows with the planned ones in one go
    (Recognized rows stay); the hidden rows take up the rest."""
    cfg, opp = await _delivery_target(db, scope, opp_id)
    details = await planning.replace_schedule(db, cfg, opp, payload)
    await delivery.balance_revenue(db, cfg, opp, None)
    _touch(scope, opp)
    await svc.audit(db, scope, opp, "revenue.plan", **details)
    return await delivery.revenue_summary(db, cfg, opp)


@router.post("/{opp_id}/revenue/impact", response_model=RevenueImpactRead)
async def revenue_impact(
    opp_id: UUID, payload: RevenueImpactRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """What a new expected close date and / or new line values would do to the revenue rows (nothing is saved). The
    Edit page and the Change stage dialog show it for confirmation; empty `rows`: nothing to confirm."""
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    impact = await planning.compute_impact(
        db, cfg, opp, new_close=payload.expected_close_date, line_values=planning.new_line_values(payload.line_items))
    return await planning.impact_read(db, cfg, impact, opp)


@router.put("/{opp_id}/revenue/{row_id}", response_model=RevenueSummary)
async def update_revenue(
    opp_id: UUID, row_id: UUID, payload: RevenueIn, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg, opp = await _delivery_target(db, scope, opp_id)
    row = await delivery.get_revenue(db, opp, row_id)
    delivery.require_user_row(row)
    changes = await delivery.update_revenue(db, cfg, opp, row, payload)
    await delivery.balance_revenue(db, cfg, opp, row)
    if changes:
        _touch(scope, opp)
        await svc.audit(db, scope, opp, "revenue.update", revenue=row.description, changes=changes)
    return await delivery.revenue_summary(db, cfg, opp)


@router.delete("/{opp_id}/revenue/{row_id}", response_model=RevenueSummary)
async def delete_revenue(opp_id: UUID, row_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg, opp = await _delivery_target(db, scope, opp_id)
    row = await delivery.get_revenue(db, opp, row_id)
    delivery.require_user_row(row)
    await svc.audit(db, scope, opp, "revenue.delete", revenue=row.description, amount=row.amount,
                 period=row.revenue_date.isoformat())
    await db.delete(row)
    _touch(scope, opp)
    await db.flush()
    await delivery.balance_revenue(db, cfg, opp, None)  # the amount goes back on the system row
    return await delivery.revenue_summary(db, cfg, opp)


@router.get("/{opp_id}/sale-items", response_model=SaleItemsSummary)
async def get_sale_items(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    opp = await svc.get_scoped(db, scope, opp_id)
    return await delivery.sale_items_summary(db, await load_config(db), opp)


@router.post("/{opp_id}/sale-items", response_model=SaleItemsSummary, status_code=status.HTTP_201_CREATED)
async def add_sale_item(opp_id: UUID, payload: SaleItemIn, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Adds a Sale Item: what is actually delivered as per the order. From L1 (Commit) onwards."""
    cfg, opp = await _delivery_target(db, scope, opp_id)
    delivery.require_sale_items_editable(cfg, opp)
    row = await delivery.add_sale_item(db, cfg, opp, payload)
    _touch(scope, opp)
    await svc.audit(db, scope, opp, "sale_item.add", item_type=cfg.lookup_label(row.item_type_id), value=row.value)
    return await delivery.sale_items_summary(db, cfg, opp)


@router.put("/{opp_id}/sale-items/{row_id}", response_model=SaleItemsSummary)
async def update_sale_item(
    opp_id: UUID, row_id: UUID, payload: SaleItemIn, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg, opp = await _delivery_target(db, scope, opp_id)
    delivery.require_sale_items_editable(cfg, opp)
    row = await delivery.get_sale_item(db, opp, row_id)
    changes = await delivery.update_sale_item(db, cfg, opp, row, payload)
    if changes:
        _touch(scope, opp)
        await svc.audit(db, scope, opp, "sale_item.update", sr_no=row.sr_no, changes=changes)
    return await delivery.sale_items_summary(db, cfg, opp)


@router.delete("/{opp_id}/sale-items/{row_id}", response_model=SaleItemsSummary)
async def delete_sale_item(opp_id: UUID, row_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg, opp = await _delivery_target(db, scope, opp_id)
    delivery.require_sale_items_editable(cfg, opp)
    row = await delivery.get_sale_item(db, opp, row_id)
    await svc.audit(db, scope, opp, "sale_item.delete", item_type=cfg.lookup_label(row.item_type_id), value=row.value)
    await db.delete(row)
    _touch(scope, opp)
    await db.flush()
    return await delivery.sale_items_summary(db, cfg, opp)


@router.put("/{opp_id}/contacts", response_model=list[SalesContactRead])
async def replace_contacts(
    opp_id: UUID, contacts: list[SalesContactIn], scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    await svc.require_workable(db, cfg, opp)
    before = await common.contact_snapshot(db, M, opp.id)
    await common.replace_contacts(db, cfg, M, opp, contacts)
    after = await common.contact_snapshot(db, M, opp.id)
    if before != after:
        await svc.audit(db, scope, opp, "contacts", changes={"contact_roles": [before, after]})
    return await common.contact_reads(db, cfg, M, opp.id)


# --- Lifecycle ----------------------------------------------------------------------------


@router.post("/{opp_id}/transition", response_model=OpportunityRead)
async def transition(
    opp_id: UUID, payload: TransitionRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    opp, carried = await svc.transition(db, await load_config(db), scope, opp_id, payload, confirm_revenue=True)
    read = await _read(db, scope, opp)
    if carried:
        read.carried_over = CarriedOverRead(id=carried.id, code=carried.code, name=carried.name)
    return read


@router.post("/{opp_id}/hold", response_model=OpportunityRead)
async def hold(opp_id: UUID, payload: HoldRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Hold is treated like a loss that can be undone (decision 2026-11-27): the opportunity leaves open counts,
    pipeline, forecast and the account's lifecycle status until resumed."""
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    await svc.require_workable(db, cfg, opp)
    if opp.on_hold:
        raise unprocessable("The opportunity is already on hold.")
    require_lookup(cfg, payload.reason_id, LookupCategory.HOLD_REASON, "hold reason")
    opp.on_hold, opp.hold_reason_id, opp.hold_remarks, opp.hold_resume_date = True, payload.reason_id, payload.remarks.strip(), payload.resume_date
    opp.updated_by, opp.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    await svc.audit(db, scope, opp, "hold", changes={"on_hold": [False, True]}, reason=cfg.lookup_label(payload.reason_id),
                 remarks=payload.remarks, resume_date=payload.resume_date.isoformat() if payload.resume_date else None)
    await account_svc.recalc_lifecycle(db, opp.account_id)
    return await _read(db, scope, opp)


@router.post("/{opp_id}/resume", response_model=OpportunityRead)
async def resume(opp_id: UUID, payload: ResumeRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    await svc.require_workable(db, cfg, opp)
    if not opp.on_hold:
        raise unprocessable("The opportunity is not on hold.")
    opp.on_hold, opp.hold_reason_id, opp.hold_remarks, opp.hold_resume_date = False, None, None, None
    opp.updated_by, opp.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    await svc.audit(db, scope, opp, "resume", changes={"on_hold": [True, False]}, remarks=payload.remarks)
    await account_svc.recalc_lifecycle(db, opp.account_id)
    return await _read(db, scope, opp)


@router.post("/{opp_id}/split", response_model=OpportunityRead, status_code=status.HTTP_201_CREATED)
async def split(opp_id: UUID, payload: SplitRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Duplicates an open opportunity into an independently trackable one. The selected lines move to the new
    record with their revenue rows and sale items (at least one moves and one stays: both need a line); both keep the history
    recorded before the split."""
    cfg = await load_config(db)
    source = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, source)
    await svc.require_workable(db, cfg, source)
    source_items = await lines.line_items(db, source.id)
    move = {i.id: i for i in source_items if i.id in set(payload.move_line_item_ids)}
    if len(move) != len(set(payload.move_line_item_ids)):
        raise unprocessable("Only this opportunity's line items can be moved.")
    active = {i.id for i in source_items if i.status == LineStatus.ACTIVE.value}
    if not active & set(move) or active <= set(move):
        raise unprocessable("Leave at least one active line on this opportunity and move at least one: both need a line.")
    new = await splitting.spawn_from(db, cfg, source, name=payload.name, move=list(move.values()), user_id=scope.user_id)
    await svc.audit(db, scope, source, "split", new_opportunity=new.code, moved_line_items=len(move), remarks=payload.remarks)
    await svc.audit(db, scope, new, "create", code=new.code, split_from=source.code, remarks=payload.remarks)
    return await _read(db, scope, new)


@router.delete("/{opp_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_can_delete)
async def delete_opportunity(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    """Only for records created by mistake: refused once anything else refers to it."""
    opp = await svc.get_scoped(db, scope, opp_id)
    cfg = await load_config(db)
    if cfg.stage(opp.sub_stage_id).stage_type != StageType.OPEN.value:
        raise unprocessable("Closed opportunities are kept for booking history and cannot be deleted.", "OPPORTUNITY_CLOSED")
    for column in (CustomerOrder.opportunity_id, Activity.opportunity_id, Task.opportunity_id, Opportunity.origin_opportunity_id):
        if await db.scalar(select(exists().where(column == opp.id))):
            raise HTTPException(status.HTTP_409_CONFLICT, {"code": "OPPORTUNITY_IN_USE", "message": "This opportunity has related records and cannot be deleted."})
    if opp.lead_id:
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "OPPORTUNITY_IN_USE", "message": "This opportunity was converted from a lead and cannot be deleted."})
    await svc.audit(db, scope, opp, "delete", code=opp.code, name=opp.name)
    await attachment_svc.delete_for_entity(db, "opportunity", opp.id)
    await ownership.delete_history(db, OwnedEntity.OPPORTUNITY, opp.id)
    account_id = opp.account_id
    await db.delete(opp)
    await db.flush()
    await account_svc.recalc_lifecycle(db, account_id)
