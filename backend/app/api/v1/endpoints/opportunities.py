"""Opportunities: scoped list/board/export, create/edit with configurable rules,
and stage changes that always write history."""

import csv
import io
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, func, select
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
from app.crud.audit import record_audit
from app.models.config import Stage
from app.models.engagement import Activity, Task
from app.models.opportunity import Opportunity, OpportunityStageHistory
from app.models.org import OrgUnitMember
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import ContextType, OrgMemberRole, RoleCode, StageType
from app.schemas.opportunity import (
    CLOSED_EDITABLE_FIELDS,
    OpportunityCreate,
    OpportunityRead,
    OpportunityUpdate,
    StageChange,
    StageHistoryRead,
)
from app.services import attachments as attachment_svc
from app.services import notifications as notify_svc
from app.services import opportunities as svc
from app.services.code_generator import generate_code
from app.services.notifications import users_in_role
from app.services.reference import load_config, user_names

router = APIRouter(prefix="/opportunities", tags=["Opportunities"])

_can_create = [Depends(require_role(*SELLING_ROLES))]
_admin_only = [Depends(require_role(RoleCode.ADMIN))]

_SORTS = {
    "created": Opportunity.created_at,
    "name": Opportunity.name,
    "code": Opportunity.code,
    "probability": Opportunity.probability,
    "close": func.coalesce(Opportunity.closed_date, Opportunity.expected_close_date),
    "stage": select(Stage.sort_order).where(Stage.id == Opportunity.stage_id).scalar_subquery(),
}


async def _load(db: AsyncSession, user: User, opp_id: UUID) -> Opportunity:
    return await svc.get_scoped(db, await build_scope(db, user), opp_id)


attachment_svc.register_target("opportunity", attachment_svc.AttachmentTarget(load=_load))


def _order(sort: str):
    descending = sort.startswith("-")
    key = sort.lstrip("-")
    column = svc.value_base_expr() if key == "value" else _SORTS.get(key)
    if column is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown sort '{key}'.")
    return [column.desc() if descending else column.asc(), Opportunity.code]


@router.get("", response_model=Page[OpportunityRead])
async def list_opportunities(
    f: svc.OppFilters = Depends(svc.opp_filter_params),
    sort: str = Query(default="-value", description="created|name|code|value|probability|close|stage; '-' = desc."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    cfg = await load_config(db)
    conditions = await svc.scoped_conditions(db, cfg, scope, f)
    total = (await db.execute(select(func.count()).select_from(Opportunity).where(*conditions))).scalar_one()
    rows = (
        await db.execute(
            select(Opportunity).where(*conditions).order_by(*_order(sort)).offset(pagination.skip).limit(pagination.limit)
        )
    ).scalars().all()
    return Page(items=await svc.serialize(db, cfg, scope, list(rows)), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/export")
async def export_opportunities(
    f: svc.OppFilters = Depends(svc.opp_filter_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """CSV of every opportunity matching the filters (base-currency figures)."""
    cfg = await load_config(db)
    conditions = await svc.scoped_conditions(db, cfg, scope, f)
    rows = list(
        (await db.execute(select(Opportunity).where(*conditions).order_by(*_order("-value")))).scalars()
    )
    reads = await svc.serialize(db, cfg, scope, rows)
    dims = [d for d in cfg.dimensions if d.is_active]
    out = io.StringIO()
    writer = csv.writer(out)
    base = cfg.settings.base_currency
    writer.writerow(
        ["ID", "Name", "Account", "Owner", "Org unit", "Stage", "Currency", "Value", f"Value ({base})",
         "Probability", f"Weighted ({base})", "Expected close", "Closed", *[d.name for d in dims]]
    )
    for r in reads:
        writer.writerow(
            [r.code, r.name, r.account_name, r.owner_name, r.org_unit_name, r.stage_name, r.currency, r.value,
             round(r.value_base, 2), r.probability, round(r.weighted_base, 2), r.expected_close_date or "",
             r.closed_date or "",
             *[(cfg.values[r.dimensions[d.id]].label if d.id in r.dimensions else "") for d in dims]]
        )
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="opportunities.csv"'},
    )


@router.get("/{opp_id}", response_model=OpportunityRead)
async def get_opportunity(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    return (await svc.serialize(db, cfg, scope, [await svc.get_scoped(db, scope, opp_id)]))[0]


@router.get("/{opp_id}/history", response_model=list[StageHistoryRead])
async def stage_history(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await svc.get_scoped(db, scope, opp_id)
    rows = list(
        (
            await db.execute(
                select(OpportunityStageHistory)
                .where(OpportunityStageHistory.opportunity_id == opp_id)
                .order_by(OpportunityStageHistory.recorded_at)
            )
        ).scalars()
    )
    names = await user_names(db, [r.changed_by for r in rows])
    return [
        StageHistoryRead(
            id=r.id, from_stage_id=r.from_stage_id, to_stage_id=r.to_stage_id, effective_date=r.effective_date,
            probability=r.probability, note=r.note, changed_by=r.changed_by,
            changed_by_name=names.get(r.changed_by, "") if r.changed_by else "", recorded_at=r.recorded_at,
        )
        for r in rows
    ]


@router.post("", response_model=OpportunityRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_opportunity(
    payload: OpportunityCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    owner_id = payload.owner_id or scope.user_id
    await svc.check_owner(db, scope, owner_id)
    await svc.check_refs(db, cfg, account_id=payload.account_id, org_unit_id=payload.org_unit_id, currency=payload.currency)
    stage = cfg.stages.get(payload.stage_id)
    if stage is None or not stage.is_active or stage.stage_type != StageType.OPEN.value:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "New opportunities start in an active open stage.")
    probability = stage.probability if payload.probability is None else payload.probability
    overridden = svc.check_probability(cfg, scope, stage.id, probability, payload.probability_justification)
    if svc.close_date_required(cfg, stage.id) and payload.expected_close_date is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"The expected close date is mandatory from {stage.name} onwards.")
    dims = svc.check_dimensions(cfg, payload.dimensions)
    await svc.check_contributors(cfg, db, payload.contributors, owner_id)
    lead, interest = await svc.check_origin(db, scope, payload.account_id, payload.lead_id, payload.sales_interest_id)

    now = datetime.now(UTC)
    opp = Opportunity(
        id=uuid4(), code=await generate_code(db, "OPPORTUNITY"), name=payload.name.strip(),
        account_id=payload.account_id, owner_id=owner_id, org_unit_id=payload.org_unit_id, value=payload.value,
        currency=payload.currency, expected_close_date=payload.expected_close_date, stage_id=stage.id,
        probability=probability, probability_overridden=overridden,
        probability_justification=payload.probability_justification if overridden else None,
        description=payload.description, remarks=payload.remarks, loss_reason_id=None, loss_notes=None,
        closed_date=None, lead_id=lead.id if lead else None, sales_interest_id=None, created_by=scope.user_id,
        created_at=now, updated_at=now,
    )
    db.add(opp)
    await db.flush()
    await svc.replace_dimensions(db, opp.id, dims)
    await svc.replace_contributors(db, opp.id, payload.contributors)
    db.add(svc.record_history(opp, None, stage.id, now.date(), probability, "Opportunity created", scope.user_id))
    if interest is not None:
        await svc.link_interest(db, interest, opp, scope.user_id, f"Opportunity {opp.code} created from this interest")
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="opportunity.create", entity_type="opportunity", entity_id=opp.id)
    await notify_svc.notify(
        db, recipient_id=owner_id, actor_id=scope.user_id, type="opportunity_assigned",
        title=f"{opp.code} was assigned to you", body=opp.name, link=f"/opportunities/{opp.id}",
        entity_type="opportunity", entity_id=opp.id,
    )
    return (await svc.serialize(db, cfg, scope, [opp]))[0]


@router.patch("/{opp_id}", response_model=OpportunityRead)
async def update_opportunity(
    opp_id: UUID, payload: OpportunityUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    if not svc.can_edit(scope, opp):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner, their manager or sales leadership can edit this opportunity.")
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "account_id", "owner_id", "org_unit_id", "value", "currency", "probability", "dimensions", "contributors"):
        if required in changes and changes[required] is None:
            changes.pop(required)

    closed = cfg.stage(opp.stage_id).stage_type != StageType.OPEN.value
    if closed and set(changes) - CLOSED_EDITABLE_FIELDS:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            {
                "code": "OPPORTUNITY_CLOSED",
                "message": "This opportunity is closed: only description, remarks and contributors can be edited.",
            },
        )

    owner_id = changes.get("owner_id", opp.owner_id)
    reassigned = owner_id != opp.owner_id
    if reassigned:
        if scope.role not in ASSIGNING_ROLES:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a Sales Manager, Sales Head or Administrator can reassign deals.")
        await svc.check_owner(db, scope, owner_id, opp.owner_id)
    await svc.check_refs(
        db, cfg, account_id=changes.get("account_id"), org_unit_id=changes.get("org_unit_id"),
        currency=changes.get("currency"), existing=opp,
    )
    if "account_id" in changes and changes["account_id"] != opp.account_id and opp.sales_interest_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unlink the sales interest before changing the account.")

    if not closed:
        probability = changes.get("probability", opp.probability)
        justification = changes.get("probability_justification", opp.probability_justification)
        overridden = svc.check_probability(cfg, scope, opp.stage_id, probability, justification) if (
            "probability" in changes or "probability_justification" in changes
        ) else opp.probability_overridden
        changes["probability_overridden"] = overridden
        if not overridden:
            changes["probability_justification"] = None
        close_date = changes["expected_close_date"] if "expected_close_date" in changes else opp.expected_close_date
        if svc.close_date_required(cfg, opp.stage_id) and close_date is None:
            stage = cfg.stage(opp.stage_id)
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"The expected close date is mandatory from {stage.name} onwards.")

    if "dimensions" in changes:
        existing = (await svc.dimension_map(db, [opp.id]))[opp.id]
        await svc.replace_dimensions(db, opp.id, svc.check_dimensions(cfg, payload.dimensions or {}, existing))
        changes.pop("dimensions")
    if "contributors" in changes:
        await svc.check_contributors(cfg, db, payload.contributors or [], owner_id)
        await svc.replace_contributors(db, opp.id, payload.contributors or [])
        changes.pop("contributors")
    elif reassigned:
        await svc.check_contributors(cfg, db, [], owner_id)

    for name, value in changes.items():
        setattr(opp, name, value.strip() if name == "name" else value)
    opp.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="opportunity.update", entity_type="opportunity", entity_id=opp.id,
        details={"fields": sorted(payload.model_dump(exclude_unset=True))},
    )
    if reassigned:
        await notify_svc.notify(
            db, recipient_id=opp.owner_id, actor_id=scope.user_id, type="opportunity_assigned",
            title=f"{opp.code} was assigned to you", body=opp.name, link=f"/opportunities/{opp.id}",
            entity_type="opportunity", entity_id=opp.id,
        )
    return (await svc.serialize(db, cfg, scope, [opp]))[0]


@router.post("/{opp_id}/stage", response_model=OpportunityRead)
async def change_stage(
    opp_id: UUID, payload: StageChange, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    opp = await svc.get_scoped(db, scope, opp_id)
    if not svc.can_edit(scope, opp):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner, their manager or sales leadership can move this opportunity.")
    svc.validate_stage_change(cfg, opp, payload, await svc.last_effective_date(db, opp), date.today())
    from_stage = opp.stage_id
    svc.apply_stage_change(cfg, opp, payload)
    target = cfg.stage(payload.stage_id)
    db.add(svc.record_history(opp, from_stage, target.id, payload.effective_date, target.probability, payload.note, scope.user_id))
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="opportunity.stage", entity_type="opportunity", entity_id=opp.id,
        details={"from": str(from_stage), "to": str(target.id), "effective_date": payload.effective_date.isoformat()},
    )
    if target.stage_type == StageType.WON.value:
        await _notify_won(db, cfg, scope, opp)
    return (await svc.serialize(db, cfg, scope, [opp]))[0]


async def _notify_won(db: AsyncSession, cfg, scope: Scope, opp: Opportunity) -> None:
    """Closed Won updates bookings: tell the owner, the unit's managers and sales leadership."""
    managers = list(
        (
            await db.execute(
                select(OrgUnitMember.user_id).where(
                    OrgUnitMember.org_unit_id == opp.org_unit_id, OrgUnitMember.member_role == OrgMemberRole.MANAGER.value
                )
            )
        ).scalars()
    )
    recipients = [opp.owner_id, *managers, *await users_in_role(db, RoleCode.SALES_HEAD)]
    value = cfg.to_base(opp.value, opp.currency)
    await notify_svc.notify_many(
        db, recipients, actor_id=scope.user_id, type="opportunity_won",
        title=f"{opp.code} marked Closed Won", body=f"{opp.name} ({cfg.settings.base_currency} {value:,.0f})",
        link=f"/opportunities/{opp.id}", entity_type="opportunity", entity_id=opp.id,
    )


@router.delete("/{opp_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_opportunity(opp_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    opp = await svc.get_scoped(db, scope, opp_id)
    await record_audit(
        db, user_id=scope.user_id, action="opportunity.delete", entity_type="opportunity", entity_id=opp.id,
        details={"code": opp.code},
    )
    await attachment_svc.delete_for_entity(db, "opportunity", opp.id)
    # Activities and tasks hang off the deal by (context_type, context_id), with no FK to cascade.
    for model in (Activity, Task):
        await db.execute(
            delete(model).where(model.context_type == ContextType.OPPORTUNITY.value, model.context_id == opp.id)
        )
    await db.delete(opp)
    await db.flush()
