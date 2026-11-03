"""Opportunity business rules: filtering, validation, stage transitions and the
enriched read model. Endpoints stay thin; every rule lives here once."""

from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException, Query, status
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ASSIGNING_ROLES,
    Scope,
    descendant_ids,
    interest_scope_conditions,
    lead_scope_conditions,
    opportunity_scope_conditions,
)
from app.models.config import Currency
from app.models.customers import Account, Lead, SalesInterest, SalesInterestHistory
from app.models.opportunity import (
    Opportunity,
    OpportunityContributor,
    OpportunityDimensionValue,
    OpportunityStageHistory,
)
from app.models.org import OrgUnit
from app.models.users import User
from app.schemas.enums import InterestStatus, LookupCategory, OppStatusFilter, StageType
from app.schemas.opportunity import ContributorIn, ContributorRead, OpportunityRead
from app.services.reference import ConfigSnapshot, all_units, require_active_user, require_lookup, user_names


def _unprocessable(message: str, code: str | None = None) -> HTTPException:
    detail: str | dict = {"code": code, "message": message} if code else message
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail)


# --- Filters ------------------------------------------------------------


@dataclass
class OppFilters:
    search: str | None = None
    owner_id: UUID | None = None
    org_unit_id: UUID | None = None
    stage_id: UUID | None = None
    status: OppStatusFilter | None = None
    period: str | None = None
    quarter: str | None = None
    account_id: UUID | None = None
    sales_interest_id: UUID | None = None
    dims: dict[UUID, UUID] = field(default_factory=dict)


def opp_filter_params(
    search: str | None = Query(default=None, description="Matches code, name, account or owner name."),
    owner_id: UUID | None = Query(default=None),
    org_unit_id: UUID | None = Query(default=None, description="Includes sub-units."),
    stage_id: UUID | None = Query(default=None),
    status_: OppStatusFilter | None = Query(default=None, alias="status"),
    period: str | None = Query(default=None, description="'<fy id>' or '<fy id>|Q1'..'|Q4'."),
    quarter: str | None = Query(default=None, description="A quarter key from /analytics/pipeline by_quarter."),
    account_id: UUID | None = Query(default=None),
    sales_interest_id: UUID | None = Query(default=None),
    dim: list[str] | None = Query(default=None, description="Repeatable '<dimension id>:<value id>'."),
) -> OppFilters:
    dims: dict[UUID, UUID] = {}
    for item in dim or []:
        try:
            dim_id, _, value_id = item.partition(":")
            dims[UUID(dim_id)] = UUID(value_id)
        except ValueError as exc:
            raise _unprocessable("dim must be '<dimension id>:<value id>'") from exc
    return OppFilters(
        search=search, owner_id=owner_id, org_unit_id=org_unit_id, stage_id=stage_id, status=status_,
        period=period, quarter=quarter, account_id=account_id, sales_interest_id=sales_interest_id, dims=dims,
    )


# Open deals are bucketed by expected close date, closed ones by their closure
# date. closed_date is only ever set on closed deals, so coalesce picks the right one.
_period_date = func.coalesce(Opportunity.closed_date, Opportunity.expected_close_date)


async def filter_conditions(db: AsyncSession, cfg: ConfigSnapshot, f: OppFilters) -> list[ColumnElement]:
    conditions: list[ColumnElement] = []
    if f.search and f.search.strip():
        pattern = f"%{f.search.strip()}%"
        conditions.append(
            or_(
                Opportunity.code.ilike(pattern),
                Opportunity.name.ilike(pattern),
                Opportunity.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
                Opportunity.owner_id.in_(select(User.id).where(User.full_name.ilike(pattern))),
            )
        )
    if f.owner_id:
        conditions.append(Opportunity.owner_id == f.owner_id)
    if f.org_unit_id:
        conditions.append(Opportunity.org_unit_id.in_(descendant_ids(await all_units(db), {f.org_unit_id})))
    if f.stage_id:
        conditions.append(Opportunity.stage_id == f.stage_id)
    if f.account_id:
        conditions.append(Opportunity.account_id == f.account_id)
    if f.sales_interest_id:
        conditions.append(Opportunity.sales_interest_id == f.sales_interest_id)
    if f.status:
        if f.status == OppStatusFilter.CLOSED:
            ids = cfg.stage_ids(StageType.WON) + cfg.stage_ids(StageType.LOST)
        else:
            ids = cfg.stage_ids(StageType(f.status.value))
        conditions.append(Opportunity.stage_id.in_(ids))
    period = cfg.resolve_period(f.period)
    if period:
        conditions.append(_period_date.between(period.start, period.end))
    if f.quarter:
        bounds = cfg.resolve_quarter(f.quarter)
        conditions.append(_period_date.is_(None) if bounds is None else _period_date.between(*bounds))
    for dim_id, value_id in f.dims.items():
        conditions.append(
            Opportunity.id.in_(
                select(OpportunityDimensionValue.opportunity_id).where(
                    OpportunityDimensionValue.dimension_id == dim_id, OpportunityDimensionValue.value_id == value_id
                )
            )
        )
    return conditions


async def scoped_conditions(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: OppFilters):
    return opportunity_scope_conditions(scope) + await filter_conditions(db, cfg, f)


# --- Read model ---------------------------------------------------------


async def get_scoped(db: AsyncSession, scope: Scope, opp_id: UUID) -> Opportunity:
    stmt = select(Opportunity).where(Opportunity.id == opp_id, *opportunity_scope_conditions(scope))
    obj = (await db.execute(stmt)).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Opportunity not found")
    return obj


def can_edit(scope: Scope, opp: Opportunity) -> bool:
    """Oversight, the owner, or a manager whose team or units the deal belongs to.
    Contributors can see a deal but not change it."""
    if scope.can_manage_owner(opp.owner_id):
        return True
    return scope.is_manager and opp.org_unit_id in scope.managed_unit_ids


async def dimension_map(db: AsyncSession, opp_ids: list[UUID]) -> dict[UUID, dict[UUID, UUID]]:
    out: dict[UUID, dict[UUID, UUID]] = {i: {} for i in opp_ids}
    if not opp_ids:
        return out
    rows = await db.execute(
        select(
            OpportunityDimensionValue.opportunity_id,
            OpportunityDimensionValue.dimension_id,
            OpportunityDimensionValue.value_id,
        ).where(OpportunityDimensionValue.opportunity_id.in_(opp_ids))
    )
    for opp_id, dim_id, value_id in rows:
        out[opp_id][dim_id] = value_id
    return out


async def serialize(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, opps: list[Opportunity]) -> list[OpportunityRead]:
    ids = [o.id for o in opps]
    dims = await dimension_map(db, ids)
    contributors: dict[UUID, list[OpportunityContributor]] = {i: [] for i in ids}
    if ids:
        for c in (
            await db.execute(select(OpportunityContributor).where(OpportunityContributor.opportunity_id.in_(ids)))
        ).scalars():
            contributors[c.opportunity_id].append(c)
    names = await user_names(
        db, [o.owner_id for o in opps] + [c.user_id for cs in contributors.values() for c in cs]
    )
    accounts = dict(
        (await db.execute(select(Account.id, Account.name).where(Account.id.in_({o.account_id for o in opps}))))
        .tuples()
        .all()
    ) if opps else {}
    units = dict(
        (await db.execute(select(OrgUnit.id, OrgUnit.name).where(OrgUnit.id.in_({o.org_unit_id for o in opps}))))
        .tuples()
        .all()
    ) if opps else {}

    out = []
    for o in opps:
        stage = cfg.stage(o.stage_id)
        value_base = cfg.to_base(o.value, o.currency)
        out.append(
            OpportunityRead(
                id=o.id, code=o.code, name=o.name,
                account_id=o.account_id, account_name=accounts.get(o.account_id, ""),
                owner_id=o.owner_id, owner_name=names.get(o.owner_id, ""),
                org_unit_id=o.org_unit_id, org_unit_name=units.get(o.org_unit_id, ""),
                value=o.value, currency=o.currency, value_base=value_base,
                weighted_base=value_base * o.probability / 100 if stage.stage_type == StageType.OPEN.value else 0,
                expected_close_date=o.expected_close_date,
                stage_id=o.stage_id, stage_name=stage.name, stage_type=StageType(stage.stage_type),
                stage_color=stage.color,
                probability=o.probability, probability_overridden=o.probability_overridden,
                probability_justification=o.probability_justification,
                dimensions=dims.get(o.id, {}),
                contributors=[
                    ContributorRead(user_id=c.user_id, role=c.contributor_role, user_name=names.get(c.user_id, ""))
                    for c in contributors.get(o.id, [])
                ],
                description=o.description, remarks=o.remarks,
                loss_reason_id=o.loss_reason_id, loss_notes=o.loss_notes, closed_date=o.closed_date,
                lead_id=o.lead_id, sales_interest_id=o.sales_interest_id,
                created_by=o.created_by, created_at=o.created_at, updated_at=o.updated_at,
                can_edit=can_edit(scope, o),
            )
        )
    return out


# --- Validation ---------------------------------------------------------


def close_date_required(cfg: ConfigSnapshot, stage_id: UUID) -> bool:
    """Expected close date is mandatory from the configured stage onwards (open stages only)."""
    from_stage = cfg.stages.get(cfg.settings.close_date_required_from_stage_id) if cfg.settings.close_date_required_from_stage_id else None
    stage = cfg.stage(stage_id)
    return (
        from_stage is not None
        and stage.stage_type == StageType.OPEN.value
        and stage.sort_order >= from_stage.sort_order
    )


def check_probability(cfg: ConfigSnapshot, scope: Scope, stage_id: UUID, probability: int, justification: str | None) -> bool:
    """Returns whether the probability overrides the stage default; raises when the
    caller's role may not override or no justification was given."""
    overridden = probability != cfg.stage(stage_id).probability
    if overridden:
        if scope.role is None or scope.role.value not in cfg.settings.probability_override_roles:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "Your role cannot override the stage default probability."
            )
        if not (justification or "").strip():
            raise _unprocessable("A justification is required when overriding the probability.")
    return overridden


def check_dimensions(
    cfg: ConfigSnapshot,
    chosen: dict[UUID, UUID | None],
    existing: dict[UUID, UUID] | None = None,
    *,
    enforce_mandatory: bool = True,
) -> dict[UUID, UUID]:
    """Validates {dimension: value} choices; returns the cleaned map (no nulls).
    A value may be inactive only if the record already had it. Targets pass
    enforce_mandatory=False: they may use any subset of dimensions."""
    existing = existing or {}
    cleaned = {d: v for d, v in chosen.items() if v is not None}
    dims = {d.id: d for d in cfg.dimensions}
    for dim_id, value_id in cleaned.items():
        dim = dims.get(dim_id)
        value = cfg.values.get(value_id)
        if dim is None or value is None or value.dimension_id != dim_id:
            raise _unprocessable("Unknown dimension or dimension value.")
        if not value.is_active and existing.get(dim_id) != value_id:
            raise _unprocessable(f"'{value.label}' is no longer an active {dim.name} value.")
    for dim in cfg.dimensions:
        if enforce_mandatory and dim.is_active and dim.is_mandatory and dim.id not in cleaned:
            raise _unprocessable(f"{dim.name} is required.")
    return cleaned


async def check_contributors(cfg: ConfigSnapshot, db: AsyncSession, contributors: list[ContributorIn], owner_id: UUID) -> None:
    seen: set[UUID] = set()
    allowed_roles = {
        lv.label for lv in cfg.lookups.values() if lv.category == LookupCategory.CONTRIBUTOR_ROLE.value
    }
    for c in contributors:
        if c.user_id == owner_id:
            raise _unprocessable("The primary owner cannot also be a contributor.")
        if c.user_id in seen:
            raise _unprocessable("A contributor is listed twice.")
        seen.add(c.user_id)
        if allowed_roles and c.role not in allowed_roles:
            raise _unprocessable(f"Unknown contributor role '{c.role}'.")
        await require_active_user(db, c.user_id, "Contributor")


async def check_refs(db: AsyncSession, cfg: ConfigSnapshot, *, account_id=None, org_unit_id=None, currency=None, existing: Opportunity | None = None):
    if account_id is not None and await db.get(Account, account_id) is None:
        raise _unprocessable("Unknown account.")
    if org_unit_id is not None:
        unit = await db.get(OrgUnit, org_unit_id)
        if unit is None or (not unit.is_active and (existing is None or existing.org_unit_id != org_unit_id)):
            raise _unprocessable("Organizational unit must be an active unit.")
    if currency is not None:
        active = (await db.execute(select(Currency.code).where(Currency.is_active.is_(True)))).scalars().all()
        if currency not in set(active) | {cfg.settings.base_currency} and (existing is None or existing.currency != currency):
            raise _unprocessable(f"Unknown currency '{currency}'.")


async def check_owner(db: AsyncSession, scope: Scope, owner_id: UUID, current_owner: UUID | None = None) -> None:
    """Salespeople own what they create; assigning to someone else needs a manager role."""
    if owner_id != scope.user_id and owner_id != current_owner and scope.role not in ASSIGNING_ROLES:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a Sales Manager, Sales Head or Administrator can assign deals to others.")
    await require_active_user(db, owner_id)


# --- Writes -------------------------------------------------------------


async def replace_dimensions(db: AsyncSession, opp_id: UUID, dims: dict[UUID, UUID]) -> None:
    current = {
        row.dimension_id: row
        for row in (
            await db.execute(select(OpportunityDimensionValue).where(OpportunityDimensionValue.opportunity_id == opp_id))
        ).scalars()
    }
    for dim_id, row in current.items():
        if dim_id not in dims:
            await db.delete(row)
        elif row.value_id != dims[dim_id]:
            row.value_id = dims[dim_id]
    for dim_id, value_id in dims.items():
        if dim_id not in current:
            db.add(OpportunityDimensionValue(id=uuid4(), opportunity_id=opp_id, dimension_id=dim_id, value_id=value_id))
    await db.flush()


async def replace_contributors(db: AsyncSession, opp_id: UUID, contributors: list[ContributorIn]) -> None:
    for row in (
        await db.execute(select(OpportunityContributor).where(OpportunityContributor.opportunity_id == opp_id))
    ).scalars():
        await db.delete(row)
    await db.flush()
    for c in contributors:
        db.add(OpportunityContributor(id=uuid4(), opportunity_id=opp_id, user_id=c.user_id, contributor_role=c.role))
    await db.flush()


async def add_interest_history(db: AsyncSession, interest_id: UUID, text: str, user_id: UUID | None) -> None:
    db.add(
        SalesInterestHistory(
            id=uuid4(), interest_id=interest_id, text=text, created_by=user_id, created_at=datetime.now(UTC)
        )
    )
    await db.flush()


async def link_interest(db: AsyncSession, interest: SalesInterest, opp: Opportunity, user_id: UUID, text: str) -> None:
    """Link keeps the interest's history; a first link moves Exploring -> Active."""
    opp.sales_interest_id = interest.id
    if interest.status == InterestStatus.EXPLORING.value:
        interest.status = InterestStatus.ACTIVE.value
    interest.updated_at = datetime.now(UTC)
    await add_interest_history(db, interest.id, text, user_id)


async def check_origin(db: AsyncSession, scope: Scope, account_id: UUID, lead_id: UUID | None, interest_id: UUID | None):
    """A new opportunity may record the converted lead / sales interest it came from."""
    lead = interest = None
    if lead_id is not None:
        lead = (
            await db.execute(select(Lead).where(Lead.id == lead_id, *lead_scope_conditions(scope)))
        ).scalar_one_or_none()
        if lead is None:
            raise _unprocessable("Unknown lead.")
    if interest_id is not None:
        interest = (
            await db.execute(select(SalesInterest).where(SalesInterest.id == interest_id, *interest_scope_conditions(scope)))
        ).scalar_one_or_none()
        if interest is None or interest.account_id != account_id:
            raise _unprocessable("The sales interest must belong to the same account.")
    return lead, interest


def record_history(opp: Opportunity, from_stage: UUID | None, to_stage: UUID, effective: date, probability: int, note: str | None, user_id: UUID) -> OpportunityStageHistory:
    return OpportunityStageHistory(
        id=uuid4(), opportunity_id=opp.id, from_stage_id=from_stage, to_stage_id=to_stage, effective_date=effective,
        probability=probability, note=note, changed_by=user_id, recorded_at=datetime.now(UTC),
    )


async def last_effective_date(db: AsyncSession, opp: Opportunity) -> date:
    latest = (
        await db.execute(
            select(func.max(OpportunityStageHistory.effective_date)).where(OpportunityStageHistory.opportunity_id == opp.id)
        )
    ).scalar_one_or_none()
    created = opp.created_at.date()
    return max(latest, created) if latest else created


def validate_stage_change(cfg: ConfigSnapshot, opp: Opportunity, payload, last_effective: date, today: date) -> None:
    current = cfg.stage(opp.stage_id)
    if current.stage_type != StageType.OPEN.value:
        raise _unprocessable("Closed Won and Closed Lost opportunities cannot be reopened.", "OPPORTUNITY_CLOSED")
    target = cfg.stages.get(payload.stage_id)
    if target is None or not target.is_active:
        raise _unprocessable("Select an active stage.")
    if target.id == opp.stage_id:
        raise _unprocessable("The opportunity is already in that stage.")
    if payload.effective_date > today:
        raise _unprocessable("The effective date cannot be in the future.")
    if payload.effective_date < last_effective:
        raise _unprocessable(
            f"The effective date cannot be earlier than the previous stage change ({last_effective.isoformat()})."
        )
    if target.stage_type == StageType.LOST.value:
        require_lookup(cfg, payload.loss_reason_id, LookupCategory.LOSS_REASON, "loss reason")
        if payload.loss_reason_id is None:
            raise _unprocessable("A loss reason is mandatory for Closed Lost.")
    if close_date_required(cfg, target.id) and not (payload.expected_close_date or opp.expected_close_date):
        raise _unprocessable(f"The expected close date is mandatory from {target.name} onwards.")


def apply_stage_change(cfg: ConfigSnapshot, opp: Opportunity, payload) -> None:
    """A stage change resets probability to the stage default; closing stamps the
    business-effective date as the closure (booking) date."""
    target = cfg.stage(payload.stage_id)
    closed = target.stage_type != StageType.OPEN.value
    opp.stage_id = target.id
    opp.probability = target.probability
    opp.probability_overridden = False
    opp.probability_justification = None
    if closed:
        opp.closed_date = payload.effective_date
        opp.expected_close_date = opp.expected_close_date or payload.effective_date
    elif payload.expected_close_date:
        opp.expected_close_date = payload.expected_close_date
    if target.stage_type == StageType.LOST.value:
        opp.loss_reason_id = payload.loss_reason_id
        opp.loss_notes = payload.loss_notes
    opp.updated_at = datetime.now(UTC)


def value_base_expr():
    """Opportunity value in base currency, for ORDER BY (rate from currencies)."""
    rate = select(Currency.rate_to_base).where(Currency.code == Opportunity.currency).scalar_subquery()
    return Opportunity.value * func.coalesce(rate, 1)

