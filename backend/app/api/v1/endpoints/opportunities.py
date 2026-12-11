"""Opportunities: scoped list, Kanban data and Excel export, create / edit, transitions, hold, split, line items
(what is sold), revenue projection and sale items, contributors, contacts with roles and history. Rules live in services/opportunities.py and services/sales_common.py."""

from datetime import UTC, date, datetime
from uuid import UUID, uuid4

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
from app.crud.audit import diff, record_audit
from app.models.config import SubStage
from app.models.engagement import Activity, Task
from app.models.opportunity import Opportunity, OpportunityLineItem
from app.models.order import CustomerOrder
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import LineStatus, LookupCategory, MainStatus, OriginType, OwnedEntity, StageType
from app.schemas.opportunity import (
    CarriedOverRead,
    DropLineRequest,
    HoldRequest,
    OpportunityCreate,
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
    RevenueIn,
    RevenueSummary,
    SaleItemIn,
    SaleItemsSummary,
    SalesContactIn,
    SalesContactRead,
    StageTotals,
)
from app.services import usd
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import notifications as notify_svc
from app.services import opportunities as svc
from app.services import opportunity_delivery as delivery
from app.services import opportunity_lines as lines
from app.services import opportunity_split as splitting
from app.services import orders as order_svc
from app.services import ownership
from app.services import sales_common as common
from app.services.code_generator import generate_code
from app.services.excel import workbook_response
from app.services.access import managers_above
from app.services.reference import (
    REPORTING_CURRENCY,
    check_classifications,
    check_currency,
    check_geo,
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


async def _audit(db: AsyncSession, scope: Scope, opp: Opportunity, action: str, **details) -> None:
    await record_audit(db, user_id=scope.user_id, action=f"opportunity.{action}", entity_type="opportunity",
                       entity_id=opp.id, details=details or None)


async def notify_assigned(db: AsyncSession, scope: Scope, opp: Opportunity) -> None:
    await notify_svc.notify(
        db, recipient_id=opp.owner_id, actor_id=scope.user_id, type="opportunity_assigned",
        title=f"{opp.code} was assigned to you", body=opp.name, link=f"/opportunities/{opp.id}",
        entity_type="opportunity", entity_id=opp.id,
    )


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
    cfg = await load_config(db)
    account = await common.require_approved_account(db, payload.account_id)
    owner_id = payload.owner_id or scope.user_id
    await common.check_owner(db, scope, "opportunity", owner_id)
    stage = svc.check_stage_choice(cfg, payload.sub_stage_id, open_only=True)
    flow = common.resolve_flow(cfg, MainStatus.OPPORTUNITY, payload.flow_id)
    common.require_in_flow(cfg, stage, flow)
    data = payload.model_dump()
    common.check_refs(cfg, data)
    check_geo(cfg, payload.geography_id, payload.region_id)
    await check_currency(db, payload.currency)
    classes = check_classifications(cfg, common.default_classifications(cfg, payload.classifications, account), skip_codes=cfg.line_codes())
    await svc.check_contributors(cfg, db, payload.contributors, owner_id)
    origin = None
    if payload.follow_on_of_id:
        origin = await svc.get_scoped(db, scope, payload.follow_on_of_id)
        if origin.account_id != payload.account_id or svc.is_open(cfg, origin):
            raise unprocessable("A follow-on opportunity links to a closed opportunity of the same account.")
    probability = stage.probability if payload.probability is None else payload.probability
    overridden = svc.check_probability(cfg, scope, stage.id, probability, payload.probability_justification)
    rate = usd.current_rate(cfg, payload.currency)
    items = [lines.build_line_item(cfg, uuid4(), i, item, currency=payload.currency, rate=rate)
             for i, item in enumerate(payload.line_items, start=1)]
    estimated = sum(i.line_value for i in items)
    svc.check_stage_requirements(cfg, stage.id, values={**data, "estimated_value": estimated}, line_item_count=len(items),
                                 flow_id=flow)

    now = datetime.now(UTC)
    fields = {k: data[k] for k in (
        "geography_id", "region_id", "lead_type_id", "lead_source_id", "business_category_id",
        "expected_close_date", "next_step", "next_follow_up_date", "description", "bant_budget", "bant_authority",
        "bant_need", "bant_timeline", "qualification_remarks",
    )}
    opp = Opportunity(
        id=uuid4(), code=await generate_code(db, "OPPORTUNITY"), name=payload.name.strip(), account_id=account.id,
        sub_stage_id=stage.id, flow_id=flow, stage_effective_date=now.date(), owner_id=owner_id,
        currency=payload.currency, provisional_value=None, estimated_value=estimated, exchange_rate=rate,
        estimated_value_usd=round(sum(i.line_value_usd for i in items), 2), probability=probability,
        probability_overridden=overridden,
        probability_justification=payload.probability_justification if overridden else None,
        actual_close_date=None, loss_reason_id=None, closure_remarks=None, on_hold=False, hold_reason_id=None,
        hold_remarks=None, hold_resume_date=None,
        origin_opportunity_id=origin.id if origin else None, origin_type=OriginType.FOLLOW_ON.value if origin else None,
        origin_at=now if origin else None, created_by=scope.user_id, updated_by=scope.user_id, created_at=now,
        updated_at=now, **fields,
    )
    db.add(opp)
    await db.flush()
    for item in items:
        item.opportunity_id = opp.id
        db.add(item)
    await db.flush()
    await lines.store_extra(db, items)
    # The system revenue row: the open pipeline is counted from revenue rows (decision 2026-12-02).
    await delivery.add_system_revenue(db, cfg, opp)
    await common.replace_classifications(db, M, opp.id, classes)
    await svc.replace_contributors(db, opp.id, payload.contributors)
    if payload.contacts:
        await common.replace_contacts(db, cfg, M, opp, payload.contacts)
    db.add(svc.history_row(opp, None, now.date(), "Opportunity created", scope.user_id))
    await db.flush()
    await account_svc.recalc_lifecycle(db, account.id)
    await _audit(db, scope, opp, "create", code=opp.code, follow_on_of=str(origin.id) if origin else None)
    await notify_assigned(db, scope, opp)
    return await _read(db, scope, opp)


@router.patch("/{opp_id}", response_model=OpportunityRead)
async def update_opportunity(
    opp_id: UUID, payload: OpportunityUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "account_id", "owner_id", "currency", "classifications", "contributors", "line_items"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    # An owner change goes through the shared transfer (same as Bulk Ownership Transfer): its checks come first, so
    # a role without the right gets 403, not a 422; it records the ownership period, audit and notifications.
    owner_id = changes.pop("owner_id", opp.owner_id)
    owner_reason = changes.pop("owner_change_reason", None)
    owner_effective = changes.pop("owner_effective_date", None)
    if owner_id != opp.owner_id:
        await ownership.transfer(db, cfg, scope, OwnedEntity.OPPORTUNITY, opp, owner_id, effective=owner_effective,
                                 reason=owner_reason)
    line_item_count = await lines.line_item_count(db, opp.id)
    svc.check_edit_locks(cfg, opp, changes, line_item_count)
    lock = await svc.lock_reason(db, cfg, opp)
    if lock and set(changes) - svc.LOCKED_EDITABLE_FIELDS:
        raise unprocessable(lock[1] + " Only description, remarks and contributors can be edited.", lock[0])
    changes.pop("account_id", None)  # unchanged (check_edit_locks refuses a change)
    if "expected_close_date" in changes and changes["expected_close_date"] is None and svc.is_open(cfg, opp):
        # Required on every open opportunity: it dates the system revenue row (decision 2026-12-02).
        raise unprocessable("An open opportunity needs an expected close date.", "EXPECTED_CLOSE_REQUIRED")

    common.check_refs(cfg, changes, opp)
    if "geography_id" in changes or "region_id" in changes:
        check_geo(cfg, changes.get("geography_id", opp.geography_id), changes.get("region_id", opp.region_id),
                  existing=(opp.geography_id, opp.region_id))
    if changes.get("currency"):
        await check_currency(db, changes["currency"], existing=opp.currency)

    audit_extra: dict = {}
    if not lock and ("probability" in changes or "probability_justification" in changes):
        probability = changes.get("probability", opp.probability)
        if probability is None:
            probability = cfg.stage(opp.sub_stage_id).probability
        changes["probability"] = probability
        justification = changes.get("probability_justification", opp.probability_justification)
        overridden = svc.check_probability(cfg, scope, opp.sub_stage_id, probability, justification)
        changes["probability_overridden"] = overridden
        changes["probability_justification"] = justification if overridden else None
    if "classifications" in changes:
        existing = (await common.classification_map(db, M, [opp.id]))[opp.id]
        chosen = check_classifications(cfg, payload.classifications or {}, existing, skip_codes=cfg.line_codes())
        if chosen != existing:
            audit_extra["classifications"] = [{str(k): str(v) for k, v in existing.items()}, {str(k): str(v) for k, v in chosen.items()}]
        await common.replace_classifications(db, M, opp.id, chosen)
        changes.pop("classifications")
    if "contributors" in changes:
        before = await svc.contributor_ids(db, opp.id)
        await svc.check_contributors(cfg, db, payload.contributors or [], owner_id, before)
        await svc.replace_contributors(db, opp.id, payload.contributors or [])
        after = {c.user_id for c in payload.contributors or []}
        if before != after:
            audit_extra["contributors"] = [sorted(map(str, before)), sorted(map(str, after))]
        changes.pop("contributors")
    # A new currency takes today's rate and restates the lines (the form keeps it fixed after creation).
    recurrency = bool(changes.get("currency")) and changes["currency"] != opp.currency
    if recurrency:
        audit_extra["currency"] = [opp.currency, changes["currency"]]
        opp.currency = changes.pop("currency")
        opp.exchange_rate = usd.current_rate(cfg, opp.currency)
        await lines.restate_usd(db, opp)
    replaced = None
    if "line_items" in changes:
        # Locked records never get here (the lock check above refuses line_items), same as PUT /line-items.
        changes.pop("line_items")
        items = payload.line_items or []
        replaced = await lines.replace_lines(db, cfg, opp, items)
        previous_value, previous_usd = opp.estimated_value, opp.estimated_value_usd
        if replaced.values_changed or recurrency:  # else a migrated header that differs from its lines stays
            await svc.recompute_value(db, opp)
        line_item_count = len(items)
        if replaced.before != replaced.after:
            audit_extra["line_items"] = [replaced.before, replaced.after]
        if replaced.usd_before != replaced.usd_after and replaced.usd_after != replaced.after:
            audit_extra["line_items_usd"] = [replaced.usd_before, replaced.usd_after]
        if previous_value != opp.estimated_value:
            audit_extra["estimated_value"] = [previous_value, opp.estimated_value]
        if previous_usd != opp.estimated_value_usd and opp.currency != REPORTING_CURRENCY:
            audit_extra["estimated_value_usd"] = [previous_usd, opp.estimated_value_usd]
    elif recurrency:
        await svc.recompute_value(db, opp)

    delta = diff(opp, changes)
    for name, value in changes.items():
        setattr(opp, name, value.strip() if name == "name" else value)
    if not lock:
        svc.check_stage_requirements(cfg, opp.sub_stage_id, values={
            "bant_need": opp.bant_need, "estimated_value": opp.estimated_value,
            "expected_close_date": opp.expected_close_date, "business_category_id": opp.business_category_id,
        }, line_item_count=line_item_count, flow_id=opp.flow_id)
    opp.updated_by = scope.user_id
    opp.updated_at = datetime.now(UTC)
    await db.flush()
    await delivery.reconcile_revenue(db, cfg, opp)
    if delta or audit_extra:
        await _audit(db, scope, opp, "update", changes={**delta, **audit_extra})
    return await _read(db, scope, opp)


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
    await delivery.reconcile_revenue(db, cfg, opp)
    await _audit(db, scope, opp, "line_items", changes={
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
    await _audit(db, scope, opp, "line_drop", line=line.line_number, description=line.description, value=line.line_value,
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
    await _audit(db, scope, opp, "line_restore", line=line.line_number, description=line.description,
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
    await _audit(db, scope, opp, "revenue.add", revenue=row.description, amount=row.amount,
                 period=row.revenue_date.isoformat())
    return await delivery.revenue_summary(db, cfg, opp)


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
        await _audit(db, scope, opp, "revenue.update", revenue=row.description, changes=changes)
    return await delivery.revenue_summary(db, cfg, opp)


@router.delete("/{opp_id}/revenue/{row_id}", response_model=RevenueSummary)
async def delete_revenue(opp_id: UUID, row_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg, opp = await _delivery_target(db, scope, opp_id)
    row = await delivery.get_revenue(db, opp, row_id)
    delivery.require_user_row(row)
    await _audit(db, scope, opp, "revenue.delete", revenue=row.description, amount=row.amount,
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
    await _audit(db, scope, opp, "sale_item.add", item_type=cfg.lookup_label(row.item_type_id), value=row.value)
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
        await _audit(db, scope, opp, "sale_item.update", sr_no=row.sr_no, changes=changes)
    return await delivery.sale_items_summary(db, cfg, opp)


@router.delete("/{opp_id}/sale-items/{row_id}", response_model=SaleItemsSummary)
async def delete_sale_item(opp_id: UUID, row_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg, opp = await _delivery_target(db, scope, opp_id)
    delivery.require_sale_items_editable(cfg, opp)
    row = await delivery.get_sale_item(db, opp, row_id)
    await _audit(db, scope, opp, "sale_item.delete", item_type=cfg.lookup_label(row.item_type_id), value=row.value)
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
        await _audit(db, scope, opp, "contacts", changes={"contact_roles": [before, after]})
    return await common.contact_reads(db, cfg, M, opp.id)


# --- Lifecycle ----------------------------------------------------------------------------


@router.post("/{opp_id}/transition", response_model=OpportunityRead)
async def transition(
    opp_id: UUID, payload: TransitionRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    svc.require_editable(scope, opp)
    won_target = svc.check_stage_choice(cfg, payload.sub_stage_id, open_only=False).stage_type == StageType.WON.value
    carried, settled = None, {}
    if won_target:
        await svc.require_workable(db, cfg, opp)
        carried, settled = await splitting.settle_lines_on_won(db, cfg, scope, opp, payload)
    elif payload.line_dispositions or payload.carry_over:
        raise unprocessable("Line dispositions apply only to Closed Won.", "LINE_DISPOSITION_INVALID")
    outcome = await svc.apply_transition(db, cfg, scope, opp, payload)
    # Closed Won may have dropped or moved lines; a new expected close moves the untouched system rows.
    await delivery.reconcile_revenue(db, cfg, opp)
    await account_svc.recalc_lifecycle(db, opp.account_id)
    await _audit(db, scope, opp, "transition", changes={
        "sub_stage_id": [str(outcome.from_stage), str(opp.sub_stage_id)], "probability": opp.probability,
    }, effective_date=payload.effective_date.isoformat(), backward=outcome.backward, remarks=payload.remarks,
        **({"po_number": opp.po_number, "po_attachment_id": str(opp.po_attachment_id)} if outcome.won else {}),
        **({"line_dispositions": settled} if settled.get("dropped") or carried else {}))
    if carried:
        await _audit(db, scope, carried, "create", code=carried.code, split_from=opp.code, carried_over_on_won=True)
    if outcome.won:
        order = await order_svc.create_draft_for_won(db, opp, scope.user_id)
        await record_audit(db, user_id=scope.user_id, action="order.create", entity_type="order", entity_id=order.id,
                           details={"code": order.code, "auto_draft_for": opp.code})
        await _notify_won(db, cfg, scope, opp)
    read = await _read(db, scope, opp)
    if carried:
        read.carried_over = CarriedOverRead(id=carried.id, code=carried.code, name=carried.name)
    return read


async def _notify_won(db: AsyncSession, cfg, scope: Scope, opp: Opportunity) -> None:
    """Closed Won updates bookings: tell the owner and every reporting manager above them (up to the Sales Head)."""
    recipients = [opp.owner_id, *await managers_above(db, opp.owner_id)]
    value = opp.estimated_value_usd
    await notify_svc.notify_many(
        db, recipients, actor_id=scope.user_id, type="opportunity_won",
        title=f"{opp.code} Closed Won", body=f"{opp.name} (USD {value:,.0f}). A Draft order was created.",
        link=f"/opportunities/{opp.id}", entity_type="opportunity", entity_id=opp.id,
    )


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
    await _audit(db, scope, opp, "hold", changes={"on_hold": [False, True]}, reason=cfg.lookup_label(payload.reason_id),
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
    await _audit(db, scope, opp, "resume", changes={"on_hold": [True, False]}, remarks=payload.remarks)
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
    await _audit(db, scope, source, "split", new_opportunity=new.code, moved_line_items=len(move), remarks=payload.remarks)
    await _audit(db, scope, new, "create", code=new.code, split_from=source.code, remarks=payload.remarks)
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
    await _audit(db, scope, opp, "delete", code=opp.code, name=opp.name)
    await attachment_svc.delete_for_entity(db, "opportunity", opp.id)
    await ownership.delete_history(db, OwnedEntity.OPPORTUNITY, opp.id)
    account_id = opp.account_id
    await db.delete(opp)
    await db.flush()
    await account_svc.recalc_lifecycle(db, account_id)
