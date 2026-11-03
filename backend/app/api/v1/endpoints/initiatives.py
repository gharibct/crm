"""Unified Sales Initiatives (Prospect / Lead / Opportunity): scoped list, Kanban
data and Excel export, create / edit, transitions, hold, disposition, split, line
items, contacts with roles and history. Rules live in services/initiatives.py."""

from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ASSIGNING_ROLES,
    SELLING_ROLES,
    PaginationParams,
    Scope,
    build_scope,
    get_scope,
    pagination_params,
    require_role,
)
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.config import SubStage
from app.models.engagement import Activity, Task
from app.models.initiative import InitiativeContact, InitiativeContactRole, InitiativeContributor, InitiativeLineItem, SalesInitiative
from app.models.order import CustomerOrder
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import LookupCategory, MainStatus, OriginType, RoleCode, StageType
from app.schemas.initiative import (
    DispositionRequest,
    HoldRequest,
    InitiativeContactIn,
    InitiativeContactRead,
    InitiativeCreate,
    InitiativeHistoryRead,
    InitiativeJourneyRead,
    InitiativeListSummary,
    InitiativeRead,
    InitiativeUpdate,
    StageTotals,
    LineItemIn,
    LineItemRead,
    ResumeRequest,
    SplitRequest,
    TransitionRequest,
)
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import initiatives as svc
from app.services import notifications as notify_svc
from app.services import orders as order_svc
from app.services.code_generator import generate_code
from app.services.excel import workbook_response
from app.services.notifications import users_in_role
from app.services.reference import (
    REPORTING_CURRENCY,
    check_classifications,
    check_currency,
    check_geo,
    load_config,
    require_lookup,
    unprocessable,
)

router = APIRouter(prefix="/initiatives", tags=["Sales Initiatives"])

_can_create = [Depends(require_role(*SELLING_ROLES))]
_admin_only = [Depends(require_role(RoleCode.ADMIN))]

_SORTS = {
    "created": SalesInitiative.created_at,
    "updated": SalesInitiative.updated_at,
    "name": SalesInitiative.name,
    "code": SalesInitiative.code,
    "probability": SalesInitiative.probability,
    "expected_close": SalesInitiative.expected_close_date,
    "actual_close": SalesInitiative.actual_close_date,
    "stage_since": SalesInitiative.stage_effective_date,
    "stage": select(SubStage.sort_order).where(SubStage.id == SalesInitiative.sub_stage_id).scalar_subquery(),
}


async def _load(db: AsyncSession, user: User, si_id: UUID) -> SalesInitiative:
    return await svc.get_scoped(db, await build_scope(db, user), si_id)


attachment_svc.register_target("initiative", attachment_svc.AttachmentTarget(load=_load))


def _order(sort: str):
    descending = sort.startswith("-")
    key = sort.lstrip("-")
    column = svc.value_usd_expr() if key == "value" else _SORTS.get(key)
    if column is None:
        raise unprocessable(f"Unknown sort '{key}'.")
    return [column.desc() if descending else column.asc(), SalesInitiative.code]


async def _read(db: AsyncSession, scope: Scope, si: SalesInitiative) -> InitiativeRead:
    return (await svc.serialize(db, await load_config(db), scope, [si]))[0]


async def _audit(db: AsyncSession, scope: Scope, si: SalesInitiative, action: str, **details) -> None:
    await record_audit(db, user_id=scope.user_id, action=f"initiative.{action}", entity_type="initiative",
                       entity_id=si.id, details=details or None)


async def _notify_assigned(db: AsyncSession, scope: Scope, si: SalesInitiative) -> None:
    await notify_svc.notify(
        db, recipient_id=si.owner_id, actor_id=scope.user_id, type="initiative_assigned",
        title=f"{si.code} was assigned to you", body=si.name, link=f"/initiatives/{si.id}",
        entity_type="initiative", entity_id=si.id,
    )


# --- Reads ---------------------------------------------------------------------------


@router.get("", response_model=Page[InitiativeRead])
async def list_initiatives(
    f: svc.InitiativeFilters = Depends(svc.filter_params),
    sort: str = Query(default="-updated", description="created|updated|name|code|value|probability|expected_close|actual_close|stage_since|stage; '-' = desc."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    cfg = await load_config(db)
    conditions = svc.scoped_conditions(cfg, scope, f)
    total = (await db.execute(select(func.count()).select_from(SalesInitiative).where(*conditions))).scalar_one()
    rows = list((await db.execute(
        select(SalesInitiative).where(*conditions).order_by(*_order(sort)).offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    return Page(items=await svc.serialize(db, cfg, scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/by-stage", response_model=list[StageTotals])
async def initiatives_by_stage(
    f: svc.InitiativeFilters = Depends(svc.filter_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Count and USD value per sub-stage of the filtered list (Kanban column headers)."""
    return await svc.stage_totals(db, await load_config(db), scope, f)


@router.get("/summary", response_model=InitiativeListSummary)
async def initiatives_summary(
    f: svc.InitiativeFilters = Depends(svc.filter_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Lifecycle card counts, list totals and the needs-attention count, over the caller's
    scope with the same filters as the list. Declared before /{si_id}."""
    return await svc.list_summary(db, await load_config(db), scope, f)


@router.get("/export")
async def export_initiatives(
    f: svc.InitiativeFilters = Depends(svc.filter_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Excel of every initiative matching the filters (values in transaction currency and USD)."""
    cfg = await load_config(db)
    rows = list((await db.execute(
        select(SalesInitiative).where(*svc.scoped_conditions(cfg, scope, f)).order_by(*_order("-value"))
    )).scalars())
    reads = await svc.serialize(db, cfg, scope, rows)
    classes = [c for c in cfg.classifications if c.is_active]
    headers = ["ID", "Name", "Account", "Owner", "Sales Team", "Main Status", "Sub-Stage", "Funnel", "Currency",
               "Estimated Value", f"Estimated Value ({REPORTING_CURRENCY})", "Probability %", f"Weighted ({REPORTING_CURRENCY})",
               "Expected Close", "Actual Close", "Days in Stage", "On Hold", "Disposition", "Geography", "Region",
               *[c.name for c in classes]]
    data = [
        [r.code, r.name, r.account_name, r.owner_name, r.sales_team_name, r.main_status.value, r.sub_stage_name,
         r.funnel_code.value if r.funnel_code else "", r.currency, r.estimated_value, round(r.estimated_value_usd, 2),
         r.probability, round(r.weighted_value_usd, 2), r.expected_close_date, r.actual_close_date, r.days_in_stage,
         "Yes" if r.on_hold else "", r.disposition.value if r.disposition else "", r.geography_name, r.region_name,
         *[(cfg.values[r.classifications[c.id]].name if c.id in r.classifications else "") for c in classes]]
        for r in reads
    ]
    return workbook_response("Sales Initiatives", headers, data, money_columns={9, 10, 12})


@router.get("/{si_id}", response_model=InitiativeRead)
async def get_initiative(si_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return await _read(db, scope, await svc.get_scoped(db, scope, si_id))


@router.get("/{si_id}/history", response_model=list[InitiativeHistoryRead])
async def initiative_history(si_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    si = await svc.get_scoped(db, scope, si_id)
    return await svc.history(db, await load_config(db), si)


@router.get("/{si_id}/history/summary", response_model=InitiativeJourneyRead)
async def initiative_history_summary(si_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Totals for the Stage history tab (total journey, time per Main Status, longest stage)."""
    si = await svc.get_scoped(db, scope, si_id)
    today = date.today()
    return svc.journey_summary(si, await svc.history(db, await load_config(db), si, today), today)


@router.get("/{si_id}/line-items", response_model=list[LineItemRead])
async def get_line_items(si_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await svc.get_scoped(db, scope, si_id)
    return svc.line_item_reads(await load_config(db), await svc.line_items(db, si_id))


@router.get("/{si_id}/contacts", response_model=list[InitiativeContactRead])
async def get_contacts(si_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await svc.get_scoped(db, scope, si_id)
    return await svc.contact_reads(db, await load_config(db), si_id)


# --- Create / edit ------------------------------------------------------------------------


@router.post("", response_model=InitiativeRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_initiative(payload: InitiativeCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    account = await svc.require_approved_account(db, payload.account_id)
    owner_id = payload.owner_id or scope.user_id
    await svc.check_owner(db, scope, owner_id)
    team_id = await svc.resolve_team(db, cfg, owner_id, payload.sales_team_id)
    stage = svc.check_stage_choice(cfg, payload.main_status, payload.sub_stage_id, open_only=True)
    data = payload.model_dump()
    svc.check_refs(cfg, data)
    check_geo(cfg, payload.geography_id, payload.region_id)
    await check_currency(db, payload.currency)
    classes = check_classifications(cfg, svc.default_classifications(cfg, payload.classifications, account))
    await svc.check_contributors(cfg, db, payload.contributors, owner_id)
    origin = None
    if payload.follow_on_of_id:
        origin = await svc.get_scoped(db, scope, payload.follow_on_of_id)
        if origin.account_id != payload.account_id or svc.is_open(cfg, origin):
            raise unprocessable("A follow-on initiative links to a closed or discontinued initiative of the same account.")
    probability = stage.probability if payload.probability is None else payload.probability
    overridden = svc.check_probability(cfg, scope, stage.id, probability, payload.probability_justification)
    items = [svc.build_line_item(cfg, uuid4(), i, item) for i, item in enumerate(payload.line_items, start=1)]
    estimated = sum(i.line_value for i in items) if items else (payload.provisional_value or 0)
    svc.check_stage_requirements(cfg, stage.id, values={**data, "estimated_value": estimated}, line_item_count=len(items))

    now = datetime.now(UTC)
    fields = {k: data[k] for k in (
        "geography_id", "region_id", "lead_type_id", "lead_source_id", "business_category_id", "provisional_value",
        "expected_close_date", "next_step", "next_follow_up_date", "description", "bant_budget", "bant_authority",
        "bant_need", "bant_timeline", "qualification_remarks",
    )}
    si = SalesInitiative(
        id=uuid4(), code=await generate_code(db, "INITIATIVE"), name=payload.name.strip(), account_id=account.id,
        main_status=payload.main_status.value, sub_stage_id=stage.id, stage_effective_date=now.date(),
        owner_id=owner_id, sales_team_id=team_id, currency=payload.currency, estimated_value=estimated,
        probability=probability, probability_overridden=overridden,
        probability_justification=payload.probability_justification if overridden else None,
        actual_close_date=None, loss_reason_id=None, closure_remarks=None, on_hold=False, hold_reason_id=None,
        hold_remarks=None, hold_resume_date=None, disposition=None, disposition_remarks=None, disposition_date=None,
        origin_initiative_id=origin.id if origin else None, origin_type=OriginType.FOLLOW_ON.value if origin else None,
        origin_at=now if origin else None, created_by=scope.user_id, updated_by=scope.user_id, created_at=now,
        updated_at=now, **fields,
    )
    db.add(si)
    await db.flush()
    for item in items:
        item.initiative_id = si.id
        db.add(item)
    await svc.replace_classifications(db, si.id, classes)
    await svc.replace_contributors(db, si.id, payload.contributors)
    if payload.contacts:
        await svc.replace_contacts(db, cfg, si, payload.contacts)
    db.add(svc.history_row(si, None, None, now.date(), "Sales Initiative created", scope.user_id))
    await db.flush()
    await account_svc.recalc_lifecycle(db, account.id)
    await _audit(db, scope, si, "create", code=si.code, main_status=si.main_status, follow_on_of=str(origin.id) if origin else None)
    await _notify_assigned(db, scope, si)
    return await _read(db, scope, si)


@router.patch("/{si_id}", response_model=InitiativeRead)
async def update_initiative(
    si_id: UUID, payload: InitiativeUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    si = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, si)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "account_id", "owner_id", "currency", "classifications", "contributors"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    # Authorization before the edit locks, so a role without the right gets 403, not a 422.
    owner_id = changes.get("owner_id", si.owner_id)
    reassigned = owner_id != si.owner_id
    if reassigned and scope.role not in ASSIGNING_ROLES:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a Sales Manager, Sales Head or Administrator can reassign initiatives.")
    line_item_count = await db.scalar(
        select(func.count()).select_from(InitiativeLineItem).where(InitiativeLineItem.initiative_id == si.id)
    ) or 0
    svc.check_edit_locks(cfg, si, changes, line_item_count)
    owner_reason = (changes.pop("owner_change_reason", None) or "").strip()
    if reassigned:
        await svc.check_owner(db, scope, owner_id, si.owner_id)
    lock = await svc.lock_reason(db, cfg, si)
    if lock and set(changes) - svc.LOCKED_EDITABLE_FIELDS:
        raise unprocessable(lock[1] + " Only description, remarks and contributors can be edited.", lock[0])

    if "account_id" in changes and changes["account_id"] != si.account_id:
        if await db.scalar(select(exists().where(InitiativeContact.initiative_id == si.id))):
            raise unprocessable("Remove the initiative's contacts before moving it to another account.")
        await svc.require_approved_account(db, changes["account_id"])
    if reassigned or "sales_team_id" in changes:
        changes["sales_team_id"] = await svc.resolve_team(
            db, cfg, owner_id, changes.get("sales_team_id", si.sales_team_id if not reassigned else None), existing=si.sales_team_id
        )
    svc.check_refs(cfg, changes, si)
    if "geography_id" in changes or "region_id" in changes:
        check_geo(cfg, changes.get("geography_id", si.geography_id), changes.get("region_id", si.region_id),
                  existing=(si.geography_id, si.region_id))
    if changes.get("currency"):
        await check_currency(db, changes["currency"], existing=si.currency)

    audit_extra: dict = {}
    if not lock:
        if "probability" in changes or "probability_justification" in changes:
            probability = changes.get("probability", si.probability)
            if probability is None:
                probability = cfg.stage(si.sub_stage_id).probability
            changes["probability"] = probability
            justification = changes.get("probability_justification", si.probability_justification)
            overridden = svc.check_probability(cfg, scope, si.sub_stage_id, probability, justification)
            changes["probability_overridden"] = overridden
            changes["probability_justification"] = justification if overridden else None
    if "classifications" in changes:
        existing = (await svc.classification_map(db, [si.id]))[si.id]
        chosen = check_classifications(cfg, payload.classifications or {}, existing)
        if chosen != existing:
            audit_extra["classifications"] = [{str(k): str(v) for k, v in existing.items()}, {str(k): str(v) for k, v in chosen.items()}]
        await svc.replace_classifications(db, si.id, chosen)
        changes.pop("classifications")
    if "contributors" in changes:
        before = await svc.contributor_ids(db, si.id)
        await svc.check_contributors(cfg, db, payload.contributors or [], owner_id, before)
        await svc.replace_contributors(db, si.id, payload.contributors or [])
        after = {c.user_id for c in payload.contributors or []}
        if before != after:
            audit_extra["contributors"] = [sorted(map(str, before)), sorted(map(str, after))]
        changes.pop("contributors")
    elif reassigned and owner_id in await svc.contributor_ids(db, si.id):
        raise unprocessable("The new owner is a contributor: remove them from contributors first.")

    old_account = si.account_id
    previous_owner = si.owner_id
    delta = diff(si, changes)
    for name, value in changes.items():
        setattr(si, name, value.strip() if name == "name" else value)
    if "provisional_value" in changes:
        await svc.recompute_value(db, si)
    if not lock:
        svc.check_stage_requirements(cfg, si.sub_stage_id, values={
            "bant_need": si.bant_need, "estimated_value": si.estimated_value,
            "expected_close_date": si.expected_close_date, "business_category_id": si.business_category_id,
        }, line_item_count=line_item_count)
    si.updated_by = scope.user_id
    si.updated_at = datetime.now(UTC)
    await db.flush()
    if si.account_id != old_account:
        await account_svc.recalc_lifecycle(db, old_account)
        await account_svc.recalc_lifecycle(db, si.account_id)
    if delta or audit_extra:
        extra = {"owner_change_reason": owner_reason} if reassigned else {}
        await _audit(db, scope, si, "update", changes={**delta, **audit_extra}, **extra)
    if reassigned:
        await _notify_assigned(db, scope, si)
        # Rule 9: the previous owner hears about it too, with the reason.
        await notify_svc.notify(
            db, recipient_id=previous_owner, actor_id=scope.user_id, type="initiative_reassigned",
            title=f"{si.code} was reassigned", body=f"{si.name}: {owner_reason}", link=f"/initiatives/{si.id}",
            entity_type="initiative", entity_id=si.id,
        )
    return await _read(db, scope, si)


@router.put("/{si_id}/line-items", response_model=list[LineItemRead])
async def replace_line_items(
    si_id: UUID, items: list[LineItemIn], scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Replaces every line item (numbered 1..n); Estimated Value becomes their sum, or
    the provisional value when the list is empty."""
    cfg = await load_config(db)
    si = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, si)
    await svc.require_workable(db, cfg, si)
    existing = await svc.line_items(db, si.id)
    before = [[i.description, i.line_value] for i in existing]
    by_category = {i.category_id: i for i in existing}
    new_rows = [svc.build_line_item(cfg, si.id, n, item, by_category.get(item.category_id)) for n, item in enumerate(items, start=1)]
    for row in existing:
        await db.delete(row)
    await db.flush()
    for row in new_rows:
        db.add(row)
    await db.flush()
    previous_value = si.estimated_value
    await svc.recompute_value(db, si)
    svc.check_stage_requirements(cfg, si.sub_stage_id, values={
        "bant_need": si.bant_need, "estimated_value": si.estimated_value,
        "expected_close_date": si.expected_close_date, "business_category_id": si.business_category_id,
    }, line_item_count=len(new_rows))
    si.updated_by = scope.user_id
    si.updated_at = datetime.now(UTC)
    await db.flush()
    await _audit(db, scope, si, "line_items", changes={
        "line_items": [before, [[i.description, i.line_value] for i in new_rows]],
        **({"estimated_value": [previous_value, si.estimated_value]} if previous_value != si.estimated_value else {}),
    })
    return svc.line_item_reads(cfg, await svc.line_items(db, si.id))


@router.put("/{si_id}/contacts", response_model=list[InitiativeContactRead])
async def replace_contacts(
    si_id: UUID, contacts: list[InitiativeContactIn], scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    si = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, si)
    await svc.require_workable(db, cfg, si)
    before = await svc.contact_snapshot(db, si.id)
    await svc.replace_contacts(db, cfg, si, contacts)
    after = await svc.contact_snapshot(db, si.id)
    if before != after:
        await _audit(db, scope, si, "contacts", changes={"contact_roles": [before, after]})
    return await svc.contact_reads(db, cfg, si.id)


# --- Lifecycle ----------------------------------------------------------------------------


@router.post("/{si_id}/transition", response_model=InitiativeRead)
async def transition(
    si_id: UUID, payload: TransitionRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    si = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, si)
    outcome = await svc.apply_transition(db, cfg, scope, si, payload)
    await account_svc.recalc_lifecycle(db, si.account_id)
    await _audit(db, scope, si, "transition", changes={
        "main_status": [outcome.from_status, si.main_status],
        "sub_stage_id": [str(outcome.from_stage), str(si.sub_stage_id)],
        "probability": si.probability,
    }, effective_date=payload.effective_date.isoformat(), backward=outcome.backward, remarks=payload.remarks)
    if outcome.won:
        order = await order_svc.create_draft_for_won(db, si, scope.user_id)
        await record_audit(db, user_id=scope.user_id, action="order.create", entity_type="order", entity_id=order.id,
                           details={"code": order.code, "auto_draft_for": si.code})
        await _notify_won(db, cfg, scope, si)
    return await _read(db, scope, si)


async def _notify_won(db: AsyncSession, cfg, scope: Scope, si: SalesInitiative) -> None:
    """Closed Won updates bookings: tell the owner, the team's manager and sales leadership."""
    team = cfg.teams.get(si.sales_team_id)
    recipients = [si.owner_id, team.manager_id if team else None, *await users_in_role(db, RoleCode.SALES_HEAD)]
    value = cfg.to_usd(si.estimated_value, si.currency)
    await notify_svc.notify_many(
        db, recipients, actor_id=scope.user_id, type="initiative_won",
        title=f"{si.code} Closed Won", body=f"{si.name} (USD {value:,.0f}). A Draft order was created.",
        link=f"/initiatives/{si.id}", entity_type="initiative", entity_id=si.id,
    )


@router.post("/{si_id}/hold", response_model=InitiativeRead)
async def hold(si_id: UUID, payload: HoldRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Hold is an operational disposition, not a Main Status: the initiative leaves the
    active pipeline and forecast until resumed."""
    cfg = await load_config(db)
    si = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, si)
    await svc.require_workable(db, cfg, si)
    if si.on_hold:
        raise unprocessable("The initiative is already on hold.")
    require_lookup(cfg, payload.reason_id, LookupCategory.HOLD_REASON, "hold reason")
    si.on_hold, si.hold_reason_id, si.hold_remarks, si.hold_resume_date = True, payload.reason_id, payload.remarks.strip(), payload.resume_date
    si.updated_by, si.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    await _audit(db, scope, si, "hold", changes={"on_hold": [False, True]}, reason=cfg.lookup_label(payload.reason_id),
                 remarks=payload.remarks, resume_date=payload.resume_date.isoformat() if payload.resume_date else None)
    return await _read(db, scope, si)


@router.post("/{si_id}/resume", response_model=InitiativeRead)
async def resume(si_id: UUID, payload: ResumeRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    si = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, si)
    await svc.require_workable(db, cfg, si)
    if not si.on_hold:
        raise unprocessable("The initiative is not on hold.")
    si.on_hold, si.hold_reason_id, si.hold_resume_date = False, None, None
    si.hold_remarks = None
    si.updated_by, si.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    await _audit(db, scope, si, "resume", changes={"on_hold": [True, False]}, remarks=payload.remarks)
    return await _read(db, scope, si)


@router.post("/{si_id}/disposition", response_model=InitiativeRead)
async def dispose(si_id: UUID, payload: DispositionRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Unqualified / Not Interested close an early-stage (Prospect / Lead) initiative.
    It keeps its history and stays available for review, read-only."""
    cfg = await load_config(db)
    si = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, si)
    await svc.require_workable(db, cfg, si)
    if si.main_status == MainStatus.OPPORTUNITY.value:
        raise unprocessable("Opportunities are closed as Closed Won or Closed Lost, not disposed.", "DISPOSITION_NOT_ALLOWED")
    si.disposition, si.disposition_remarks, si.disposition_date = payload.disposition.value, payload.remarks.strip(), date.today()
    si.on_hold, si.hold_reason_id, si.hold_remarks, si.hold_resume_date = False, None, None, None
    si.updated_by, si.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    await account_svc.recalc_lifecycle(db, si.account_id)
    await _audit(db, scope, si, "disposition", changes={"disposition": [None, si.disposition]}, remarks=payload.remarks)
    return await _read(db, scope, si)


@router.post("/{si_id}/split", response_model=InitiativeRead, status_code=status.HTTP_201_CREATED)
async def split(si_id: UUID, payload: SplitRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Duplicates an open initiative into an independently trackable one. Selected line
    items move to the new record; both keep the history recorded before the split."""
    cfg = await load_config(db)
    source = await svc.get_scoped(db, scope, si_id)
    svc.require_editable(scope, source)
    await svc.require_workable(db, cfg, source)
    source_items = await svc.line_items(db, source.id)
    move = {i.id: i for i in source_items if i.id in set(payload.move_line_item_ids)}
    if len(move) != len(set(payload.move_line_item_ids)):
        raise unprocessable("Only this initiative's line items can be moved.")
    now = datetime.now(UTC)
    copied = {c.name: getattr(source, c.name) for c in SalesInitiative.__table__.columns if c.name not in {
        "id", "code", "name", "provisional_value", "estimated_value", "origin_initiative_id", "origin_type", "origin_at",
        "created_by", "updated_by", "created_at", "updated_at",
    }}
    new = SalesInitiative(
        id=uuid4(), code=await generate_code(db, "INITIATIVE"), name=payload.name.strip(), **copied,
        provisional_value=payload.provisional_value, estimated_value=0, origin_initiative_id=source.id,
        origin_type=OriginType.SPLIT.value, origin_at=now, created_by=scope.user_id, updated_by=scope.user_id,
        created_at=now, updated_at=now,
    )
    db.add(new)
    await db.flush()
    await svc.replace_classifications(db, new.id, (await svc.classification_map(db, [source.id]))[source.id])
    for c in (await db.execute(select(InitiativeContributor).where(InitiativeContributor.initiative_id == source.id))).scalars():
        db.add(InitiativeContributor(id=uuid4(), initiative_id=new.id, user_id=c.user_id, role_id=c.role_id))
    for link in (await db.execute(select(InitiativeContact).where(InitiativeContact.initiative_id == source.id))).scalars():
        copy = InitiativeContact(id=uuid4(), initiative_id=new.id, contact_id=link.contact_id)
        db.add(copy)
        await db.flush()
        for role in (await db.execute(select(InitiativeContactRole).where(InitiativeContactRole.initiative_contact_id == link.id))).scalars():
            db.add(InitiativeContactRole(id=uuid4(), initiative_contact_id=copy.id, role_id=role.role_id))
    for n, item in enumerate(move.values(), start=1):
        item.initiative_id = new.id
        item.line_number = 10_000 + n  # renumbered below
    await db.flush()
    await svc.renumber(db, new.id)
    await svc.renumber(db, source.id)
    await svc.recompute_value(db, new)
    await svc.recompute_value(db, source)
    source.updated_by, source.updated_at = scope.user_id, now
    await db.flush()
    await _audit(db, scope, source, "split", new_initiative=new.code, moved_line_items=len(move), remarks=payload.remarks)
    await _audit(db, scope, new, "create", code=new.code, split_from=source.code, remarks=payload.remarks)
    return await _read(db, scope, new)


@router.delete("/{si_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_initiative(si_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    """Only for records created by mistake: refused once anything else refers to it."""
    si = await svc.get_scoped(db, scope, si_id)
    cfg = await load_config(db)
    if cfg.stage(si.sub_stage_id).stage_type != StageType.OPEN.value:
        raise unprocessable("Closed initiatives are kept for booking history and cannot be deleted.", "INITIATIVE_CLOSED")
    for column in (CustomerOrder.initiative_id, Activity.initiative_id, Task.initiative_id, SalesInitiative.origin_initiative_id):
        if await db.scalar(select(exists().where(column == si.id))):
            raise HTTPException(status.HTTP_409_CONFLICT, {"code": "INITIATIVE_IN_USE", "message": "This initiative has related records and cannot be deleted."})
    await _audit(db, scope, si, "delete", code=si.code, name=si.name)
    await attachment_svc.delete_for_entity(db, "initiative", si.id)
    account_id = si.account_id
    await db.delete(si)
    await db.flush()
    await account_svc.recalc_lifecycle(db, account_id)
