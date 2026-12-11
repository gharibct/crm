"""Lead business rules: filters, scoped reads, the read model, edit locks, stage moves, disqualify and Convert to
Opportunity (docs/REQUIREMENTS.md, Leads). A lead's value is indicative only: it never counts in pipeline, forecast
or bookings. Shared lead / opportunity rules are in services/sales_common.py."""

from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Query, status
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, get_scope, lead_scope_conditions
from app.models.accounts import Account
from app.models.config import SubStage
from app.models.lead import Lead, LeadClassificationValue, LeadContact, LeadContactRole, LeadHistory
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.enums import AgeingBucket, LeadStatus, MainStatus
from app.schemas.lead import LeadHistoryRead, LeadRead
from app.services import usd
from app.services import sales_common as common
from app.services.opportunities import LONG_OPEN_DAYS, STALE_STAGE_DAYS, parse_classification_filters
from app.services.access import manager_names
from app.services.reference import ConfigSnapshot, unprocessable, user_names

MODELS = common.SalesModels(
    label="lead", parent=Lead, fk="lead_id", classification=LeadClassificationValue, contact=LeadContact,
    contact_role=LeadContactRole, contact_fk="lead_contact_id",
)


# --- Filters --------------------------------------------------------------------


@dataclass
class LeadFilters:
    search: str | None = None
    sub_stage_id: UUID | None = None
    status: LeadStatus | None = None
    owner_id: UUID | None = None
    manager_id: UUID | None = None  # owner in this user's reporting branch
    account_id: UUID | None = None
    geography_id: UUID | None = None
    region_id: UUID | None = None
    lead_type_id: UUID | None = None
    lead_source_id: UUID | None = None
    business_category_id: UUID | None = None
    team_of: UUID | None = None
    ageing: AgeingBucket | None = None
    attention: bool = False
    created_from: date | None = None
    created_to: date | None = None
    classifications: dict[UUID, UUID] = field(default_factory=dict)


def filter_params(
    search: str | None = Query(default=None, description="Matches code, legacy SI code, name, account or owner name."),
    sub_stage_id: UUID | None = Query(default=None),
    status: LeadStatus | None = Query(default=None),
    owner_id: UUID | None = Query(default=None),
    manager_id: UUID | None = Query(default=None, description="Owned by this user or any of their reportees."),
    account_id: UUID | None = Query(default=None),
    geography_id: UUID | None = Query(default=None),
    region_id: UUID | None = Query(default=None),
    lead_type_id: UUID | None = Query(default=None),
    lead_source_id: UUID | None = Query(default=None),
    business_category_id: UUID | None = Query(default=None),
    team: str | None = Query(default=None, pattern="^mine$", description="'mine': owned by the caller or any of their reportees."),
    scope: Scope = Depends(get_scope),
    ageing: AgeingBucket | None = Query(default=None, description="Days in the current stage."),
    attention: bool = Query(default=False, description="Only open leads needing attention (no next step, stale, long open)."),
    created_from: date | None = Query(default=None),
    created_to: date | None = Query(default=None),
    cls: list[str] | None = Query(default=None, description="Repeatable '<classification id>:<value id>'."),
) -> LeadFilters:
    return LeadFilters(
        search=search, sub_stage_id=sub_stage_id, status=status, owner_id=owner_id, manager_id=manager_id,
        account_id=account_id, geography_id=geography_id, region_id=region_id, lead_type_id=lead_type_id,
        lead_source_id=lead_source_id, business_category_id=business_category_id,
        team_of=scope.user_id if team == "mine" else None, ageing=ageing, attention=attention,
        created_from=created_from, created_to=created_to, classifications=parse_classification_filters(cls),
    )


def filter_conditions(f: LeadFilters, today: date | None = None) -> list[ColumnElement]:
    today = today or date.today()
    conditions: list[ColumnElement] = []
    if f.search and f.search.strip():
        pattern = f"%{f.search.strip()}%"
        conditions.append(or_(
            Lead.code.ilike(pattern),
            Lead.legacy_code.ilike(pattern),
            Lead.name.ilike(pattern),
            Lead.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
            Lead.owner_id.in_(select(User.id).where(User.full_name.ilike(pattern))),
        ))
    for column, value in (
        (Lead.sub_stage_id, f.sub_stage_id), (Lead.status, f.status.value if f.status else None),
        (Lead.owner_id, f.owner_id), (Lead.account_id, f.account_id),
        (Lead.geography_id, f.geography_id), (Lead.region_id, f.region_id), (Lead.lead_type_id, f.lead_type_id),
        (Lead.lead_source_id, f.lead_source_id), (Lead.business_category_id, f.business_category_id),
    ):
        if value is not None:
            conditions.append(column == value)
    if f.team_of:
        conditions.append(Lead.owner_id.in_(common.team_people(f.team_of)))
    if f.manager_id:
        conditions.append(Lead.owner_id.in_(common.team_people(f.manager_id)))
    if f.attention:
        conditions.extend(attention_conditions(today))
    if f.ageing:
        low, high = common.AGEING_DAYS[f.ageing]
        conditions.append(Lead.stage_effective_date <= today - timedelta(days=low))
        if high is not None:
            conditions.append(Lead.stage_effective_date >= today - timedelta(days=high))
    if f.created_from:
        conditions.append(Lead.created_at >= datetime.combine(f.created_from, datetime.min.time(), UTC))
    if f.created_to:
        conditions.append(Lead.created_at < datetime.combine(f.created_to + timedelta(days=1), datetime.min.time(), UTC))
    for cls_id, value_id in f.classifications.items():
        conditions.append(Lead.id.in_(
            select(LeadClassificationValue.lead_id).where(
                LeadClassificationValue.classification_id == cls_id, LeadClassificationValue.value_id == value_id
            )
        ))
    return conditions


def attention_conditions(today: date) -> list[ColumnElement]:
    """An open lead needs attention with no next step, more than STALE_STAGE_DAYS in its stage or open more than
    LONG_OPEN_DAYS (the opportunity rule without the close date, which leads don't have)."""
    cutoff = datetime.combine(today - timedelta(days=LONG_OPEN_DAYS), datetime.min.time(), UTC)
    return [
        Lead.status == LeadStatus.OPEN.value,
        or_(
            Lead.next_step.is_(None),
            func.trim(Lead.next_step) == "",
            Lead.stage_effective_date < today - timedelta(days=STALE_STAGE_DAYS),
            Lead.created_at < cutoff,
        ),
    ]


def needs_attention(lead: Lead, today: date) -> bool:
    if lead.status != LeadStatus.OPEN.value:
        return False
    return (
        not (lead.next_step or "").strip()
        or (today - lead.stage_effective_date).days > STALE_STAGE_DAYS
        or max((today - lead.created_at.date()).days, 0) > LONG_OPEN_DAYS
    )


def scoped_conditions(scope: Scope, f: LeadFilters) -> list[ColumnElement]:
    return lead_scope_conditions(scope) + filter_conditions(f)


LIFECYCLE_CARDS: dict[str, LeadStatus | None] = {
    "open": LeadStatus.OPEN,
    "converted": LeadStatus.CONVERTED,
    "disqualified": LeadStatus.DISQUALIFIED,
    "all": None,
}


def value_usd_expr():
    """Indicative value in USD (stored), for ORDER BY and SQL aggregates."""
    return Lead.indicative_value_usd


async def stage_totals(db: AsyncSession, scope: Scope, f: LeadFilters) -> list[dict]:
    usd = value_usd_expr()
    rows = await db.execute(
        select(Lead.sub_stage_id, func.count(), func.coalesce(func.sum(usd), 0))
        .where(*scoped_conditions(scope, f)).group_by(Lead.sub_stage_id)
    )
    return [{"sub_stage_id": s, "count": int(c), "value_usd": float(v), "weighted_usd": 0.0} for s, c, v in rows.tuples()]


async def list_summary(db: AsyncSession, scope: Scope, f: LeadFilters) -> dict:
    usd = value_usd_expr()

    async def figures(filters: LeadFilters) -> dict:
        row = (await db.execute(
            select(func.count(), func.coalesce(func.sum(usd), 0)).select_from(Lead).where(*scoped_conditions(scope, filters))
        )).one()
        return {"count": int(row[0]), "value_usd": float(row[1]), "weighted_usd": 0.0}

    base = replace(f, status=None, attention=False)
    cards = {key: await figures(replace(base, status=st)) for key, st in LIFECYCLE_CARDS.items()}
    return {"cards": cards, "total": await figures(f), "attention_count": (await figures(replace(f, attention=True)))["count"]}


# --- Read model -------------------------------------------------------------------


async def get_scoped(db: AsyncSession, scope: Scope, lead_id: UUID) -> Lead:
    stmt = select(Lead).where(Lead.id == lead_id, *lead_scope_conditions(scope))
    obj = (await db.execute(stmt)).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lead not found")
    return obj


async def serialize(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, items: list[Lead], today: date | None = None) -> list[LeadRead]:
    today = today or date.today()
    ids = [x.id for x in items]
    classes = await common.classification_map(db, MODELS, ids)
    names = await user_names(db, [u for x in items for u in (x.owner_id, x.created_by, x.updated_by)])
    managers = await manager_names(db, {x.owner_id for x in items})
    accounts = {a.id: a for a in (await db.execute(
        select(Account).where(Account.id.in_({x.account_id for x in items}))
    )).scalars()} if items else {}
    opps = {x.converted_opportunity_id for x in items if x.converted_opportunity_id}
    opp_codes = dict((await db.execute(select(Opportunity.id, Opportunity.code).where(Opportunity.id.in_(opps)))).tuples().all()) if opps else {}
    out = []
    for x in items:
        stage = cfg.stage(x.sub_stage_id)
        open_ = x.status == LeadStatus.OPEN.value
        days = common.days_since(x.stage_effective_date, today)
        account = accounts.get(x.account_id)
        out.append(LeadRead.model_validate(x).model_copy(update={
            "flow_id": cfg.flow_of(MainStatus.LEAD, x.flow_id),
            "account_name": account.name if account else "",
            "account_status": account.account_status if account else "",
            "sub_stage_name": stage.name, "stage_color": stage.color,
            "days_in_stage": days, "ageing_bucket": common.ageing_bucket(days) if open_ else None,
            "owner_name": names.get(x.owner_id, ""),
            "manager_name": managers.get(x.owner_id, ""),
            "geography_name": cfg.geographies[x.geography_id].name if x.geography_id in cfg.geographies else "",
            "region_name": cfg.regions[x.region_id].name if x.region_id in cfg.regions else "",
            "lead_type": cfg.lookup_label(x.lead_type_id), "lead_source": cfg.lookup_label(x.lead_source_id),
            "business_category": cfg.lookup_label(x.business_category_id),
            "converted_opportunity_code": opp_codes.get(x.converted_opportunity_id, ""),
            "classifications": classes.get(x.id, {}),
            "is_open": open_, "can_edit": common.can_edit(scope, x, "lead"), "needs_attention": needs_attention(x, today),
            "created_by_name": names.get(x.created_by, ""), "updated_by_name": names.get(x.updated_by, ""),
        }))
    return out


# --- Guards ---------------------------------------------------------------------------


def require_editable(scope: Scope, lead: Lead) -> None:
    common.require_editable(scope, lead, "lead")


async def lock_reason(db: AsyncSession, lead: Lead) -> tuple[str, str] | None:
    """(code, message) when the lead may not change; None when it is workable. Converted and Disqualified leads
    are read-only; an Inactive account freezes its leads."""
    if lead.status == LeadStatus.CONVERTED.value:
        return "LEAD_CONVERTED", "This lead was converted to an opportunity and is read-only."
    if lead.status == LeadStatus.DISQUALIFIED.value:
        return "LEAD_DISQUALIFIED", f"This lead was disqualified ({lead.disposition}) and is read-only."
    if await common.account_inactive(db, lead.account_id):
        return "ACCOUNT_INACTIVE", "The account is Inactive: reactivate it before progressing this lead."
    return None


async def require_workable(db: AsyncSession, lead: Lead) -> None:
    if reason := await lock_reason(db, lead):
        raise unprocessable(reason[1], reason[0])


def check_stage_choice(cfg: ConfigSnapshot, stage_id: UUID) -> SubStage:
    stage = cfg.sub_stages.get(stage_id)
    if stage is None or not stage.is_active:
        raise unprocessable("Select an active sub-stage.")
    if stage.main_status != MainStatus.LEAD.value:
        raise unprocessable(f"{stage.name} is not a Lead sub-stage.")
    return stage


async def recompute_value(db: AsyncSession, lead: Lead, in_usd: float | None = None, *, recurrency: bool = False) -> None:
    """Indicative Value = the provisional value (a lead has no line items, decision 2026-11-27); its USD as entered,
    else calculated at the lead's rate when the value or currency changed (services/usd.entered)."""
    value = lead.provisional_value or 0
    lead.indicative_value_usd = usd.entered(
        lead.currency, value, lead.exchange_rate, in_usd,
        None if recurrency else lead.indicative_value, None if recurrency else lead.indicative_value_usd)
    lead.indicative_value = value
    await db.flush()


# --- History ------------------------------------------------------------------------------


def history_row(lead: Lead, from_stage: UUID | None, effective: date, remarks: str | None, user_id: UUID, *, backward: bool = False) -> LeadHistory:
    return LeadHistory(
        id=uuid4(), lead_id=lead.id, from_sub_stage_id=from_stage, to_sub_stage_id=lead.sub_stage_id,
        effective_date=effective, is_backward=backward, remarks=remarks, changed_by=user_id, recorded_at=datetime.now(UTC),
    )


async def history(db: AsyncSession, cfg: ConfigSnapshot, lead: Lead, today: date | None = None) -> list[LeadHistoryRead]:
    today = today or date.today()
    rows = list((await db.execute(
        select(LeadHistory).where(LeadHistory.lead_id == lead.id).order_by(LeadHistory.recorded_at, LeadHistory.effective_date)
    )).scalars())
    names = await user_names(db, [r.changed_by for r in rows])

    def stage_name(stage_id: UUID | None) -> str:
        return cfg.sub_stages[stage_id].name if stage_id in cfg.sub_stages else ""

    end = (lead.converted_at.date() if lead.converted_at else None) or lead.disposition_date
    reads = []
    for i, r in enumerate(rows):
        last = i + 1 == len(rows)
        to = rows[i + 1].effective_date if not last else (end or today)
        reads.append(LeadHistoryRead(
            id=r.id, lead_id=r.lead_id, from_sub_stage=stage_name(r.from_sub_stage_id), to_sub_stage=stage_name(r.to_sub_stage_id),
            effective_date=r.effective_date, is_backward=r.is_backward, remarks=r.remarks,
            changed_by_name=names.get(r.changed_by, "") if r.changed_by else "", recorded_at=r.recorded_at,
            days_in_stage=max((to - r.effective_date).days, 0), is_current=last and lead.status == LeadStatus.OPEN.value,
        ))
    return reads


async def last_effective_date(db: AsyncSession, lead: Lead) -> date:
    latest = await db.scalar(select(func.max(LeadHistory.effective_date)).where(LeadHistory.lead_id == lead.id))
    return max(latest, lead.stage_effective_date) if latest else lead.stage_effective_date


async def apply_transition(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, lead: Lead, payload, today: date | None = None) -> UUID:
    """Moves between Lead sub-stages (forward or back, skipping allowed). Returns the previous sub-stage. With
    `flow_id` the lead switches to that stage flow at the same time (decision 2026-12-11); the target must be a stage
    of the lead's (new) flow, and a flow change is never "backward"."""
    today = today or date.today()
    await require_workable(db, lead)
    target = check_stage_choice(cfg, payload.sub_stage_id)
    current_flow = cfg.flow_of(MainStatus.LEAD, lead.flow_id)
    flow = common.resolve_flow(cfg, MainStatus.LEAD, getattr(payload, "flow_id", None), current_flow)
    common.require_in_flow(cfg, target, flow)
    if target.id == lead.sub_stage_id and flow == current_flow:
        raise unprocessable("The lead is already in that sub-stage.")
    if payload.effective_date > today:
        raise unprocessable("The effective date cannot be in the future.")
    last = await last_effective_date(db, lead)
    if payload.effective_date < last:
        raise unprocessable(f"The effective date cannot be earlier than the previous stage change ({last.isoformat()}).")
    previous = lead.sub_stage_id
    backward = flow == current_flow and target.sort_order < cfg.stage(previous).sort_order
    remarks = common.flow_change_remarks(cfg, current_flow, flow, payload.remarks)
    lead.sub_stage_id, lead.stage_effective_date, lead.flow_id = target.id, payload.effective_date, flow
    lead.updated_by, lead.updated_at = scope.user_id, datetime.now(UTC)
    db.add(history_row(lead, previous, payload.effective_date, remarks, scope.user_id, backward=backward))
    await db.flush()
    return previous
