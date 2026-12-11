"""Opportunity business rules: filters, scoped reads, the enriched read model, qualification, probability, edit
locks, contributors, transitions, closure, history and the stage journey. Endpoints stay thin; every rule lives here
once (docs/REQUIREMENTS.md, Opportunities). Shared lead / opportunity rules are in services/sales_common.py."""

from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Query, status
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, get_scope, opportunity_scope_conditions
from app.models.accounts import Account
from app.models.attachment import Attachment
from app.models.config import LookupValue, SubStage
from app.models.lead import Lead
from app.models.opportunity import (
    Opportunity,
    OpportunityClassificationValue,
    OpportunityContact,
    OpportunityContactRole,
    OpportunityContributor,
    OpportunityHistory,
    OpportunityLineItem,
    OpportunityRevenueTerm,
)
from app.models.users import User
from app.schemas.enums import (
    AgeingBucket,
    FunnelCode,
    LineStatus,
    LookupCategory,
    MainStatus,
    Measure,
    OpportunityState,
    StageType,
)
from app.schemas.opportunity import FunnelDuration, OpportunityHistoryRead, OpportunityJourneyRead, OpportunityRead
from app.schemas.sales import ContributorIn, ContributorRead
from app.services import bookings
from app.services import opportunity_lines as lines
from app.services import sales_common as common
from app.crud.audit import record_audit
from app.services.accounts import on_hold_conditions, open_opportunity_conditions, recalc_lifecycle
from app.services.access import manager_names
from app.services.reference import (
    ConfigSnapshot, load_config, require_active_user, require_lookup, unprocessable, user_names,
)

MODELS = common.SalesModels(
    label="opportunity", parent=Opportunity, fk="opportunity_id", classification=OpportunityClassificationValue,
    contact=OpportunityContact, contact_role=OpportunityContactRole, contact_fk="opportunity_contact_id",
)

# Editable once an opportunity is closed or its account is Inactive.
LOCKED_EDITABLE_FIELDS = {"description", "closure_remarks", "qualification_remarks", "contributors"}

# More days than this in one stage flags an open opportunity as needing attention (the Pipeline dashboard and the
# list share this rule; REQUIREMENTS "Needs attention").
STALE_STAGE_DAYS = 30
# Open for more than this many days since it was created also flags it (decision 2026-11-04).
LONG_OPEN_DAYS = 90


# --- Filters --------------------------------------------------------------------


@dataclass
class OpportunityFilters:
    search: str | None = None
    sub_stage_id: UUID | None = None
    state: OpportunityState | None = None
    funnel_code: FunnelCode | None = None
    owner_id: UUID | None = None
    manager_id: UUID | None = None  # owner in this user's reporting branch
    account_id: UUID | None = None
    lead_id: UUID | None = None
    geography_id: UUID | None = None
    region_id: UUID | None = None
    lead_type_id: UUID | None = None
    lead_source_id: UUID | None = None
    business_category_id: UUID | None = None
    loss_reason_id: UUID | None = None
    expected_period: str | None = None
    closed_period: str | None = None
    # Dashboard drills on won value under `measure` (services/bookings.booked_condition): sales = closed in it;
    # revenue = won with revenue dated in it (or closed in it without revenue rows), lost closed in it.
    booked_period: str | None = None
    measure: Measure = Measure.REVENUE
    # "My team": records owned by this user or any of their direct / indirect reportees.
    team_of: UUID | None = None
    ageing: AgeingBucket | None = None
    no_close_date: bool = False
    # Dashboard drills (decision 2026-12-02: the pipeline counts revenue rows): a revenue row dated in the period, or
    # no revenue rows at all ("Not scheduled").
    revenue_period: str | None = None
    not_scheduled: bool = False
    # attention_conditions: open, not on hold, and no next step / past close / stale in stage / long open.
    attention: bool = False
    long_open: bool = False  # created more than LONG_OPEN_DAYS ago
    classifications: dict[UUID, UUID] = field(default_factory=dict)


def revenue_conditions(cfg: ConfigSnapshot, revenue_period: str | None, not_scheduled: bool) -> list[ColumnElement[bool]]:
    """The same deals the revenue-based dashboards count in a period: a revenue row (not on a dropped line) dated in
    it; `not_scheduled`: no revenue row at all. 'before:<fy id>' = dated before that year starts."""
    term = OpportunityRevenueTerm
    live = or_(term.line_item_id.is_(None), ~select(OpportunityLineItem.id).where(
        OpportunityLineItem.id == term.line_item_id, OpportunityLineItem.status == LineStatus.DROPPED.value).exists())
    out: list[ColumnElement[bool]] = []
    if not_scheduled:
        out.append(~select(term.id).where(term.opportunity_id == Opportunity.id).exists())
    if revenue_period and revenue_period.startswith("before:"):
        period = cfg.resolve_period(revenue_period.removeprefix("before:"))
        if period:
            out.append(select(term.id).where(term.opportunity_id == Opportunity.id, live,
                                             term.revenue_date < period.start).exists())
    elif period := cfg.resolve_period(revenue_period):
        out.append(select(term.id).where(term.opportunity_id == Opportunity.id, live,
                                         term.revenue_date.between(period.start, period.end)).exists())
    return out


def parse_classification_filters(cls: list[str] | None) -> dict[UUID, UUID]:
    chosen: dict[UUID, UUID] = {}
    for item in cls or []:
        try:
            cls_id, _, value_id = item.partition(":")
            chosen[UUID(cls_id)] = UUID(value_id)
        except ValueError as exc:
            raise unprocessable("cls must be '<classification id>:<value id>'") from exc
    return chosen


def filter_params(
    search: str | None = Query(default=None, description="Matches code, legacy SI code, name, account or owner name."),
    sub_stage_id: UUID | None = Query(default=None),
    state: OpportunityState | None = Query(default=None),
    funnel_code: FunnelCode | None = Query(default=None),
    owner_id: UUID | None = Query(default=None),
    manager_id: UUID | None = Query(default=None, description="Owned by this user or any of their reportees."),
    account_id: UUID | None = Query(default=None),
    lead_id: UUID | None = Query(default=None),
    geography_id: UUID | None = Query(default=None),
    region_id: UUID | None = Query(default=None),
    lead_type_id: UUID | None = Query(default=None),
    lead_source_id: UUID | None = Query(default=None),
    business_category_id: UUID | None = Query(default=None),
    loss_reason_id: UUID | None = Query(default=None),
    expected_period: str | None = Query(
        default=None, description="'<fy id>', '<fy id>|Q1'.. or 'before:<fy id>' (older: before that year): expected close date."
    ),
    team: str | None = Query(default=None, pattern="^mine$", description="'mine': owned by the caller or any of their reportees."),
    scope: Scope = Depends(get_scope),
    closed_period: str | None = Query(default=None, description="'<fy id>' or '<fy id>|Q1'..: actual close date."),
    booked_period: str | None = Query(
        default=None, description="'<fy id>' or '<fy id>|Q1'..: closed deals counting in it under `measure`."
    ),
    measure: Measure = Query(default=Measure.REVENUE, description="How booked_period counts: sales or revenue."),
    ageing: AgeingBucket | None = Query(default=None, description="Days in the current stage."),
    no_close_date: bool = Query(default=False, description="Only records without an expected close date."),
    revenue_period: str | None = Query(
        default=None, description="'<fy id>', '<fy id>|Q1'.. or 'before:<fy id>': a revenue row dated in it (dashboard drills)."
    ),
    not_scheduled: bool = Query(default=False, description="Only records without revenue rows (dashboard drills)."),
    attention: bool = Query(default=False, description="Only open records needing attention (no next step, past close, stale, long open)."),
    long_open: bool = Query(default=False, description=f"Only records created more than {LONG_OPEN_DAYS} days ago."),
    cls: list[str] | None = Query(default=None, description="Repeatable '<classification id>:<value id>'."),
) -> OpportunityFilters:
    return OpportunityFilters(
        search=search, sub_stage_id=sub_stage_id, state=state, funnel_code=funnel_code, owner_id=owner_id,
        manager_id=manager_id, account_id=account_id, lead_id=lead_id, geography_id=geography_id,
        region_id=region_id, lead_type_id=lead_type_id, lead_source_id=lead_source_id,
        business_category_id=business_category_id, loss_reason_id=loss_reason_id, expected_period=expected_period,
        closed_period=closed_period, booked_period=booked_period, measure=measure, ageing=ageing, no_close_date=no_close_date, attention=attention,
        revenue_period=revenue_period, not_scheduled=not_scheduled,
        long_open=long_open, classifications=parse_classification_filters(cls),
        team_of=scope.user_id if team == "mine" else None,
    )


def state_conditions(cfg: ConfigSnapshot, state: OpportunityState) -> list[ColumnElement]:
    won, lost = cfg.stage_ids(StageType.WON), cfg.stage_ids(StageType.LOST)
    match state:
        case OpportunityState.OPEN | OpportunityState.ACTIVE:
            return open_opportunity_conditions()
        case OpportunityState.ON_HOLD:
            return on_hold_conditions()
        case OpportunityState.WON:
            return [Opportunity.sub_stage_id.in_(won)]
        case OpportunityState.LOST:
            return [Opportunity.sub_stage_id.in_(lost)]
        case OpportunityState.CLOSED:
            return [Opportunity.sub_stage_id.in_(won + lost)]
    return []


def filter_conditions(cfg: ConfigSnapshot, f: OpportunityFilters, today: date | None = None) -> list[ColumnElement]:
    today = today or date.today()
    conditions: list[ColumnElement] = []
    if f.search and f.search.strip():
        pattern = f"%{f.search.strip()}%"
        conditions.append(or_(
            Opportunity.code.ilike(pattern),
            Opportunity.legacy_code.ilike(pattern),
            Opportunity.name.ilike(pattern),
            Opportunity.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
            Opportunity.owner_id.in_(select(User.id).where(User.full_name.ilike(pattern))),
        ))
    for column, value in (
        (Opportunity.sub_stage_id, f.sub_stage_id), (Opportunity.owner_id, f.owner_id),
        (Opportunity.account_id, f.account_id),
        (Opportunity.lead_id, f.lead_id),
        (Opportunity.geography_id, f.geography_id), (Opportunity.region_id, f.region_id),
        (Opportunity.lead_type_id, f.lead_type_id), (Opportunity.lead_source_id, f.lead_source_id),
        (Opportunity.business_category_id, f.business_category_id),
        (Opportunity.loss_reason_id, f.loss_reason_id),
    ):
        if value is not None:
            conditions.append(column == value)
    if f.state:
        conditions.extend(state_conditions(cfg, f.state))
    if f.funnel_code:
        ids = [s.id for s in cfg.sub_stages.values() if s.funnel_code == f.funnel_code.value]
        # Held deals are "Hold", so they are under no funnel code.
        conditions.extend([Opportunity.sub_stage_id.in_(ids), Opportunity.on_hold.is_(False)])
    if f.expected_period and f.expected_period.startswith("before:"):
        # "Older" in the Expected close list: closing before the given financial year starts.
        period = cfg.resolve_period(f.expected_period.removeprefix("before:"))
        if period:
            conditions.append(Opportunity.expected_close_date < period.start)
    elif period := cfg.resolve_period(f.expected_period):
        conditions.append(Opportunity.expected_close_date.between(period.start, period.end))
    if f.team_of:
        conditions.append(Opportunity.owner_id.in_(common.team_people(f.team_of)))
    if f.manager_id:
        conditions.append(Opportunity.owner_id.in_(common.team_people(f.manager_id)))
    if period := cfg.resolve_period(f.closed_period):
        conditions.append(Opportunity.actual_close_date.between(period.start, period.end))
    if period := cfg.resolve_period(f.booked_period):
        conditions.append(bookings.booked_condition(cfg, period, f.measure))
    if f.no_close_date:
        conditions.append(Opportunity.expected_close_date.is_(None))
    if f.revenue_period or f.not_scheduled:
        conditions.extend(revenue_conditions(cfg, f.revenue_period, f.not_scheduled))
    if f.attention:
        conditions.extend(attention_conditions(today))
    if f.long_open:
        conditions.append(Opportunity.created_at < _long_open_cutoff(today))
    if f.ageing:
        low, high = common.AGEING_DAYS[f.ageing]
        conditions.append(Opportunity.stage_effective_date <= today - timedelta(days=low))
        if high is not None:
            conditions.append(Opportunity.stage_effective_date >= today - timedelta(days=high))
    for cls_id, value_id in f.classifications.items():
        cls = cfg.classification(cls_id)
        if cls is not None and cfg.is_line_level(cls):  # what is sold lives on the lines (2026-11-27)
            conditions.append(lines.line_filter_condition(cls, value_id))
            continue
        conditions.append(Opportunity.id.in_(
            select(OpportunityClassificationValue.opportunity_id).where(
                OpportunityClassificationValue.classification_id == cls_id, OpportunityClassificationValue.value_id == value_id
            )
        ))
    return conditions


def attention_conditions(today: date) -> list[ColumnElement]:
    """Needs attention (decision 2026-11-04): open and not on hold, and no next step, the expected close date has
    passed, more than STALE_STAGE_DAYS in the current stage or more than LONG_OPEN_DAYS open (same rule as
    analytics)."""
    return [
        *open_opportunity_conditions(),
        or_(
            Opportunity.next_step.is_(None),
            func.trim(Opportunity.next_step) == "",
            Opportunity.expected_close_date < today,
            Opportunity.stage_effective_date < today - timedelta(days=STALE_STAGE_DAYS),
            Opportunity.created_at < _long_open_cutoff(today),
        ),
    ]


def _long_open_cutoff(today: date) -> datetime:
    """Created before this instant = open more than LONG_OPEN_DAYS (matches days_open on loaded records)."""
    return datetime.combine(today - timedelta(days=LONG_OPEN_DAYS), datetime.min.time(), UTC)


def attention_flags(opp: Opportunity, today: date) -> list[str]:
    """Why an open record needs attention, in display order (empty = fine)."""
    flags = []
    if not (opp.next_step or "").strip():
        flags.append("no_next_step")
    if opp.expected_close_date is not None and opp.expected_close_date < today:
        flags.append("past_close")
    if (today - opp.stage_effective_date).days > STALE_STAGE_DAYS:
        flags.append("stale_stage")
    if days_open(opp, today) > LONG_OPEN_DAYS:
        flags.append("long_open")
    return flags


def days_open(record, today: date) -> int:
    return max((today - record.created_at.date()).days, 0)


def needs_attention(cfg: ConfigSnapshot, opp: Opportunity, today: date) -> bool:
    """Python twin of attention_conditions, for a loaded record."""
    if not is_open(cfg, opp) or opp.on_hold:
        return False
    return bool(attention_flags(opp, today))


def scoped_conditions(cfg: ConfigSnapshot, scope: Scope, f: OpportunityFilters) -> list[ColumnElement]:
    return opportunity_scope_conditions(scope) + filter_conditions(cfg, f)


# Lifecycle summary cards on the list. Each card is a state shortcut; its count ignores the card filter itself.
LIFECYCLE_CARDS: dict[str, OpportunityState | None] = {
    "open": OpportunityState.OPEN,
    "on_hold": OpportunityState.ON_HOLD,
    "won": OpportunityState.WON,
    "lost": OpportunityState.LOST,
    "all": None,
}


def value_usd_expr():
    """Estimated value in USD (stored), for ORDER BY and SQL aggregates."""
    return Opportunity.estimated_value_usd


async def stage_totals(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: OpportunityFilters) -> list[dict]:
    """Count and USD value per sub-stage of exactly the filtered list. Kanban column headers add these up, so they
    stay right when the board only shows the largest cards."""
    usd = value_usd_expr()
    rows = await db.execute(
        select(Opportunity.sub_stage_id, func.count(), func.coalesce(func.sum(usd), 0),
               func.coalesce(func.sum(usd * Opportunity.probability / 100.0), 0))
        .where(*scoped_conditions(cfg, scope, f))
        .group_by(Opportunity.sub_stage_id)
    )
    return [{"sub_stage_id": s, "count": int(c), "value_usd": float(v), "weighted_usd": float(w)} for s, c, v, w in rows.tuples()]


async def list_summary(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: OpportunityFilters) -> dict:
    """Counts and USD values for the lifecycle cards (other filters applied, card filters not), the totals of
    exactly the filtered list, and how many of those need attention."""
    usd = value_usd_expr()

    async def figures(filters: OpportunityFilters) -> dict:
        row = (await db.execute(
            select(func.count(), func.coalesce(func.sum(usd), 0), func.coalesce(func.sum(usd * Opportunity.probability / 100.0), 0))
            .select_from(Opportunity)
            .where(*scoped_conditions(cfg, scope, filters))
        )).one()
        return {"count": int(row[0]), "value_usd": float(row[1]), "weighted_usd": float(row[2])}

    base = replace(f, state=None, attention=False)
    cards = {key: await figures(replace(base, state=state)) for key, state in LIFECYCLE_CARDS.items()}
    return {
        "cards": cards,
        "total": await figures(f),
        "attention_count": (await figures(replace(f, attention=True)))["count"],
    }


# --- Read model -------------------------------------------------------------------


async def get_scoped(db: AsyncSession, scope: Scope, opp_id: UUID) -> Opportunity:
    stmt = select(Opportunity).where(Opportunity.id == opp_id, *opportunity_scope_conditions(scope))
    obj = (await db.execute(stmt)).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Opportunity not found")
    return obj


def is_open(cfg: ConfigSnapshot, opp: Opportunity) -> bool:
    return cfg.stage(opp.sub_stage_id).stage_type == StageType.OPEN.value


def is_pipeline(cfg: ConfigSnapshot, opp: Opportunity) -> bool:
    return is_open(cfg, opp) and not opp.on_hold


async def serialize(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, items: list[Opportunity], today: date | None = None
) -> list[OpportunityRead]:
    today = today or date.today()
    ids = [o.id for o in items]
    classes = await common.classification_map(db, MODELS, ids)
    contributors: dict[UUID, list[OpportunityContributor]] = {i: [] for i in ids}
    if ids:
        for c in (await db.execute(select(OpportunityContributor).where(OpportunityContributor.opportunity_id.in_(ids)))).scalars():
            contributors[c.opportunity_id].append(c)
    line_counts = await lines.line_item_counts(db, ids)
    rollups = await lines.rollups(db, cfg, ids)
    names = await user_names(db, [x for o in items for x in (o.owner_id, o.created_by, o.updated_by)]
                             + [c.user_id for cs in contributors.values() for c in cs])
    managers = await manager_names(db, {o.owner_id for o in items})
    accounts = {a.id: a for a in (await db.execute(
        select(Account).where(Account.id.in_({o.account_id for o in items}))
    )).scalars()} if items else {}
    origins = {o.origin_opportunity_id for o in items if o.origin_opportunity_id}
    origin_codes = dict((await db.execute(
        select(Opportunity.id, Opportunity.code).where(Opportunity.id.in_(origins))
    )).tuples().all()) if origins else {}
    leads = {o.lead_id for o in items if o.lead_id}
    lead_codes = dict((await db.execute(select(Lead.id, Lead.code).where(Lead.id.in_(leads)))).tuples().all()) if leads else {}
    po_files = {o.po_attachment_id for o in items if o.po_attachment_id}
    po_names = dict((await db.execute(
        select(Attachment.id, Attachment.file_name).where(Attachment.id.in_(po_files))
    )).tuples().all()) if po_files else {}

    out = []
    for o in items:
        stage = cfg.stage(o.sub_stage_id)
        open_ = is_open(cfg, o)
        days = common.days_since(o.stage_effective_date, today)
        weighted = o.estimated_value * o.probability / 100
        account = accounts.get(o.account_id)
        out.append(OpportunityRead.model_validate(o).model_copy(update={
            "flow_id": cfg.flow_of(MainStatus.OPPORTUNITY, o.flow_id),
            "account_name": account.name if account else "",
            "account_status": account.account_status if account else "",
            "lead_code": lead_codes.get(o.lead_id, ""),
            "sub_stage_name": stage.name, "stage_type": StageType(stage.stage_type), "stage_color": stage.color,
            # A held deal's funnel status is Hold, not its stage's code (decision 2026-12-08).
            "funnel_code": "Hold" if o.on_hold and open_ else FunnelCode(stage.funnel_code) if stage.funnel_code else None,
            "days_in_stage": days, "ageing_bucket": common.ageing_bucket(days) if open_ else None,
            "owner_name": names.get(o.owner_id, ""),
            "manager_name": managers.get(o.owner_id, ""),
            "geography_name": cfg.geographies[o.geography_id].name if o.geography_id in cfg.geographies else "",
            "region_name": cfg.regions[o.region_id].name if o.region_id in cfg.regions else "",
            "lead_type": cfg.lookup_label(o.lead_type_id), "lead_source": cfg.lookup_label(o.lead_source_id),
            "business_category": cfg.lookup_label(o.business_category_id),
            "loss_reason": cfg.lookup_label(o.loss_reason_id), "hold_reason": cfg.lookup_label(o.hold_reason_id),
            "weighted_value": weighted,
            "weighted_value_usd": o.estimated_value_usd * o.probability / 100,
            "origin_code": origin_codes.get(o.origin_opportunity_id, ""),
            "po_attachment_name": po_names.get(o.po_attachment_id, ""),
            "classifications": classes.get(o.id, {}),
            "contributors": [
                ContributorRead(user_id=c.user_id, role_id=c.role_id, user_name=names.get(c.user_id, ""), role=cfg.lookup_label(c.role_id))
                for c in contributors.get(o.id, [])
            ],
            "line_item_count": line_counts.get(o.id, 0),
            "sbus": rollups.get(o.id, {}).get("sbus", []), "sells": rollups.get(o.id, {}).get("sells", []),
            "is_open": open_, "is_pipeline": is_pipeline(cfg, o), "can_edit": common.can_edit(scope, o, "opportunity"),
            "needs_attention": needs_attention(cfg, o, today),
            "created_by_name": names.get(o.created_by, ""), "updated_by_name": names.get(o.updated_by, ""),
        }))
    return out


# --- Guards ---------------------------------------------------------------------------


def require_editable(scope: Scope, opp: Opportunity) -> None:
    common.require_editable(scope, opp, "opportunity")


async def lock_reason(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> tuple[str, str] | None:
    """(code, message) when the opportunity may not progress; None when it is workable."""
    stage = cfg.stage(opp.sub_stage_id)
    if stage.stage_type != StageType.OPEN.value:
        return "OPPORTUNITY_CLOSED", f"This opportunity is {stage.name}: closed opportunities cannot be reopened or changed."
    if await common.account_inactive(db, opp.account_id):
        return "ACCOUNT_INACTIVE", "The account is Inactive: reactivate it before progressing this opportunity."
    return None


def check_edit_locks(cfg: ConfigSnapshot, opp: Opportunity, changes: dict, line_item_count: int) -> None:
    """Edit (PATCH) locks, decision 2026-11-03 (redesign, HANDOFF rule 9); one place for them:
    - closed (won / lost) records can't be edited at all;
    - the account is fixed (Split / duplicate moves work);
    - the value is read-only while line items exist (it is their sum).
    Owner changes go through services/ownership.transfer (its own checks, reason and effective date).
    Stage changes never come through here (OpportunityUpdate forbids the fields)."""
    if not changes:
        return
    stage = cfg.stage(opp.sub_stage_id)
    if stage.stage_type != StageType.OPEN.value:
        raise unprocessable(f"This opportunity is {stage.name}: closed opportunities can't be edited.", "OPPORTUNITY_CLOSED")
    if changes.get("account_id", opp.account_id) != opp.account_id:
        raise unprocessable("The account of an opportunity can't change. Use Split / duplicate instead.", "ACCOUNT_LOCKED")


async def require_workable(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> None:
    if reason := await lock_reason(db, cfg, opp):
        raise unprocessable(reason[1], reason[0])


def check_probability(cfg: ConfigSnapshot, scope: Scope, stage_id: UUID, probability: int, justification: str | None) -> bool:
    """Returns whether probability overrides the sub-stage default; raises when the caller's role may not override
    or no justification was given."""
    overridden = probability != cfg.stage(stage_id).probability
    if overridden:
        if not scope.can("opportunity.override_probability"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Your role cannot override the default probability.")
        if not (justification or "").strip():
            raise unprocessable("A justification is mandatory when overriding the probability.", "JUSTIFICATION_REQUIRED")
    return overridden


def required_fields(cfg: ConfigSnapshot, stage_id: UUID, flow_id: UUID | None = None) -> set[str]:
    """Fields an Administrator made mandatory from an earlier-or-equal Opportunity sub-stage of the record's flow
    onwards (`flow_id` None: the default flow). Closed Lost never requires them. The expected close date is required
    at every open stage whatever the configuration: it dates the system revenue row the pipeline counts (decision
    2026-12-02)."""
    target = cfg.stage(stage_id)
    if target.stage_type == StageType.LOST.value:
        return set()
    out = {"expected_close_date"} if target.stage_type == StageType.OPEN.value else set()
    for s in cfg.flow_stages(MainStatus.OPPORTUNITY, cfg.flow_of(MainStatus.OPPORTUNITY, flow_id)):
        if s.sort_order <= target.sort_order and s.stage_type != StageType.LOST.value:
            if s.close_date_required:
                out.add("expected_close_date")
            if s.business_category_required:
                out.add("business_category_id")
            if s.line_items_required:
                out.add("line_items")
    return out


_FIELD_LABELS = {
    "expected_close_date": "Expected Close Date", "business_category_id": "Business Category",
    "line_items": "at least one line item", "bant_need": "a specific business requirement (Need)",
    "estimated_value": "a preliminary estimated value",
}


def check_stage_requirements(
    cfg: ConfigSnapshot, stage_id: UUID, *, values: dict, line_item_count: int, require_need: bool = False,
    flow_id: UUID | None = None,
) -> None:
    """Opportunity qualification (specific requirement, preliminary value) plus the configured mandatory fields of
    the target sub-stage. Applies on create, Convert, edits and transitions. At L3 (early identification) only the
    value is needed: the Need is asked for from L2 on (decision 2026-11-29). Converting a lead always needs it (the
    lead's qualification rule): `require_need`."""
    stage = cfg.stage(stage_id)
    missing: list[str] = []
    if (require_need or stage.funnel_code != FunnelCode.L3.value) and not (values.get("bant_need") or "").strip():
        missing.append("bant_need")
    if not values.get("estimated_value"):
        missing.append("estimated_value")
    for name in sorted(required_fields(cfg, stage_id, flow_id)):
        if name == "line_items":
            if line_item_count == 0:
                missing.append(name)
        elif not values.get(name):
            missing.append(name)
    if missing:
        raise unprocessable(
            f"{stage.name} requires {', '.join(_FIELD_LABELS[m] for m in missing)}.", "QUALIFICATION_REQUIRED",
            missing=missing,
        )


def check_stage_choice(cfg: ConfigSnapshot, stage_id: UUID, *, open_only: bool) -> SubStage:
    stage = cfg.sub_stages.get(stage_id)
    if stage is None or not stage.is_active:
        raise unprocessable("Select an active sub-stage.")
    if stage.main_status != MainStatus.OPPORTUNITY.value:
        raise unprocessable(f"{stage.name} is not an Opportunity sub-stage.")
    if open_only and stage.stage_type != StageType.OPEN.value:
        raise unprocessable("New opportunities start in an open sub-stage.")
    return stage


async def check_contributors(
    cfg: ConfigSnapshot, db: AsyncSession, contributors: list[ContributorIn], owner_id: UUID, existing: set[UUID] | None = None
) -> None:
    seen: set[UUID] = set()
    for c in contributors:
        if c.user_id == owner_id:
            raise unprocessable("The Sales Owner cannot also be a contributor.")
        if c.user_id in seen:
            raise unprocessable("A contributor is listed twice.")
        seen.add(c.user_id)
        require_lookup(cfg, c.role_id, LookupCategory.CONTRIBUTOR_ROLE, "contribution role",
                       allow=c.role_id if existing and c.user_id in existing else None)
        await require_active_user(db, c.user_id, "Contributor")


async def replace_contributors(db: AsyncSession, opp_id: UUID, contributors: list[ContributorIn]) -> None:
    for row in (await db.execute(select(OpportunityContributor).where(OpportunityContributor.opportunity_id == opp_id))).scalars():
        await db.delete(row)
    await db.flush()
    for c in contributors:
        db.add(OpportunityContributor(id=uuid4(), opportunity_id=opp_id, user_id=c.user_id, role_id=c.role_id))
    await db.flush()


async def contributor_ids(db: AsyncSession, opp_id: UUID) -> set[UUID]:
    return set((await db.execute(select(OpportunityContributor.user_id).where(OpportunityContributor.opportunity_id == opp_id))).scalars())


async def recompute_value(db: AsyncSession, opp: Opportunity) -> None:
    """Estimated Value (and its USD) = the sum of the line items (an opportunity always has at least one, 2026-11-27).
    Called only when the lines change: a migrated header that differs from its lines stays until then."""
    opp.estimated_value, opp.estimated_value_usd = await lines.lines_totals(db, opp.id)
    await db.flush()


# --- History ------------------------------------------------------------------------------


def history_row(
    opp: Opportunity, from_stage: UUID | None, effective: date, remarks: str | None, user_id: UUID, *, backward: bool = False,
) -> OpportunityHistory:
    return OpportunityHistory(
        id=uuid4(), opportunity_id=opp.id, from_sub_stage_id=from_stage, to_sub_stage_id=opp.sub_stage_id,
        effective_date=effective, probability=opp.probability, is_backward=backward, remarks=remarks,
        changed_by=user_id, recorded_at=datetime.now(UTC),
    )


async def last_effective_date(db: AsyncSession, opp: Opportunity) -> date:
    latest = await db.scalar(select(func.max(OpportunityHistory.effective_date)).where(OpportunityHistory.opportunity_id == opp.id))
    return max(latest, opp.stage_effective_date) if latest else opp.stage_effective_date


async def history(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, today: date | None = None) -> list[OpportunityHistoryRead]:
    """Own rows, plus (for a split) the origin's rows recorded up to the split, recursively: shared pre-split
    history, independent afterwards. Each row carries its days in stage (see with_durations)."""
    chain: list[tuple[UUID, datetime | None, bool]] = [(opp.id, None, False)]
    current = opp
    while current.origin_opportunity_id and current.origin_type == "Split" and current.origin_at:
        origin = await db.get(Opportunity, current.origin_opportunity_id)
        if origin is None:
            break
        cutoff = current.origin_at if not chain[-1][1] else min(current.origin_at, chain[-1][1])
        chain.append((origin.id, cutoff, True))
        current = origin
    rows: list[tuple[OpportunityHistory, bool]] = []
    for opp_id, cutoff, inherited in chain:
        stmt = select(OpportunityHistory).where(OpportunityHistory.opportunity_id == opp_id)
        if cutoff is not None:
            stmt = stmt.where(OpportunityHistory.recorded_at <= cutoff)
        rows.extend((r, inherited) for r in (await db.execute(stmt)).scalars())
    rows.sort(key=lambda pair: (pair[0].recorded_at, pair[0].effective_date))
    names = await user_names(db, [r.changed_by for r, _ in rows])

    def stage_name(stage_id: UUID | None) -> str:
        return cfg.sub_stages[stage_id].name if stage_id in cfg.sub_stages else ""

    def stage_attr(stage_id: UUID, attr: str, default):
        return getattr(cfg.sub_stages[stage_id], attr) if stage_id in cfg.sub_stages else default

    reads = [
        OpportunityHistoryRead(
            id=r.id, opportunity_id=r.opportunity_id, inherited=inherited,
            from_sub_stage=stage_name(r.from_sub_stage_id), to_sub_stage=stage_name(r.to_sub_stage_id),
            effective_date=r.effective_date, probability=r.probability, is_backward=r.is_backward, remarks=r.remarks,
            changed_by_name=names.get(r.changed_by, "") if r.changed_by else "", recorded_at=r.recorded_at,
            to_stage_type=stage_attr(r.to_sub_stage_id, "stage_type", StageType.OPEN.value),
            to_funnel_code=stage_attr(r.to_sub_stage_id, "funnel_code", None),
        )
        for r, inherited in rows
    ]
    return with_durations(reads, today or date.today())


def with_durations(rows: list[OpportunityHistoryRead], today: date) -> list[OpportunityHistoryRead]:
    """Days in each stage = next row's effective date - this row's. The last row runs to today while the
    opportunity is open (is_current) and has no duration when it is the Closed Won / Lost row itself. Effective
    dates never go backwards (transition rule), so the differences are >= 0."""
    for i, row in enumerate(rows):
        if i + 1 < len(rows):
            row.days_in_stage = (rows[i + 1].effective_date - row.effective_date).days
        elif row.to_stage_type != StageType.OPEN.value:
            row.days_in_stage = None
        else:
            row.days_in_stage = (today - row.effective_date).days
            row.is_current = True
    return rows


def journey_summary(opp: Opportunity, rows: list[OpportunityHistoryRead], today: date) -> OpportunityJourneyRead:
    """Totals of the Stage history tab, from the rows with_durations produced: total journey, time per funnel
    level (L3 / L2 / L1) and the longest stage."""
    start = rows[0].effective_date if rows else opp.created_at.date()
    last_type = rows[-1].to_stage_type if rows else StageType.OPEN.value
    if last_type != StageType.OPEN.value:
        outcome, end = str(last_type), opp.actual_close_date or rows[-1].effective_date
    else:
        outcome, end = "open", None
    by_funnel = []
    for code in (FunnelCode.L3, FunnelCode.L2, FunnelCode.L1):
        visits = [r for r in rows if r.to_funnel_code == code.value and r.to_stage_type == StageType.OPEN.value]
        if visits:
            by_funnel.append(FunnelDuration(funnel_code=code.value, days=sum(r.days_in_stage or 0 for r in visits), stages=len(visits)))
    timed = [r for r in rows if r.days_in_stage is not None]
    longest = max(timed, key=lambda r: r.days_in_stage or 0, default=None)  # the first wins a tie
    return OpportunityJourneyRead(
        start_date=start, end_date=end, total_days=((end or today) - start).days, outcome=outcome,
        by_funnel=by_funnel, longest_stage=longest.to_sub_stage if longest else "",
        longest_days=longest.days_in_stage if longest else None,
    )


# --- Transition ----------------------------------------------------------------------------


@dataclass
class TransitionOutcome:
    from_stage: UUID
    backward: bool
    won: bool
    lost: bool


async def apply_transition(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, opp: Opportunity, payload, today: date | None = None
) -> TransitionOutcome:
    """Forward and backward sub-stage moves. Stages may be skipped; no minimum duration; closing stamps the Actual
    Close Date; Closed Lost needs a loss reason. An opportunity never moves back to a Lead (decision 2026-11-27):
    a dead deal is closed as Closed Lost."""
    today = today or date.today()
    await require_workable(db, cfg, opp)
    if opp.on_hold:
        raise unprocessable("This opportunity is on hold: resume it before changing its stage.", "OPPORTUNITY_ON_HOLD")
    target = check_stage_choice(cfg, payload.sub_stage_id, open_only=False)
    # Switching flow (decision 2026-12-11): allowed while open, together with a stage of the new flow; it is
    # recorded in the stage history and is never "backward".
    current_flow = cfg.flow_of(MainStatus.OPPORTUNITY, opp.flow_id)
    flow = common.resolve_flow(cfg, MainStatus.OPPORTUNITY, getattr(payload, "flow_id", None), current_flow)
    common.require_in_flow(cfg, target, flow)
    if target.id == opp.sub_stage_id and flow == current_flow:
        raise unprocessable("The opportunity is already in that sub-stage.")
    backward = flow == current_flow and target.sort_order < cfg.stage(opp.sub_stage_id).sort_order
    if payload.effective_date > today:
        raise unprocessable("The effective date cannot be in the future.")
    last = await last_effective_date(db, opp)
    if payload.effective_date < last:
        raise unprocessable(f"The effective date cannot be earlier than the previous stage change ({last.isoformat()}).")
    won = target.stage_type == StageType.WON.value
    lost = target.stage_type == StageType.LOST.value
    if lost:
        require_lookup(cfg, payload.loss_reason_id, LookupCategory.LOSS_REASON, "loss reason")
        if payload.loss_reason_id is None:
            raise unprocessable("A Loss Reason is mandatory for Closed Lost.", "LOSS_REASON_REQUIRED")
    po_number = (payload.po_number or "").strip()
    if won:
        await check_po_contract(db, opp, po_number, payload.po_attachment_id)
    expected = payload.expected_close_date or opp.expected_close_date
    check_stage_requirements(cfg, target.id, values={
        "bant_need": opp.bant_need, "estimated_value": opp.estimated_value,
        "expected_close_date": expected if not (won or lost) else (expected or payload.effective_date),
        "business_category_id": opp.business_category_id,
    }, line_item_count=await lines.line_item_count(db, opp.id), flow_id=flow)
    probability = target.probability if payload.probability is None else payload.probability
    overridden = False if (won or lost) else check_probability(cfg, scope, target.id, probability, payload.probability_justification)
    if won or lost:
        probability = target.probability

    outcome = TransitionOutcome(from_stage=opp.sub_stage_id, backward=backward, won=won, lost=lost)
    remarks = common.flow_change_remarks(cfg, current_flow, flow, payload.remarks)
    opp.sub_stage_id = target.id
    opp.flow_id = flow
    opp.stage_effective_date = payload.effective_date
    opp.probability = probability
    opp.probability_overridden = overridden
    opp.probability_justification = payload.probability_justification if overridden else None
    if payload.expected_close_date:
        opp.expected_close_date = payload.expected_close_date
    if won or lost:
        opp.actual_close_date = payload.effective_date
        opp.expected_close_date = opp.expected_close_date or payload.effective_date
        opp.closure_remarks = payload.closure_remarks or opp.closure_remarks
    if lost:
        opp.loss_reason_id = payload.loss_reason_id
    if won:
        opp.po_number = po_number
        opp.po_attachment_id = payload.po_attachment_id
    opp.updated_by = scope.user_id
    opp.updated_at = datetime.now(UTC)
    db.add(history_row(opp, outcome.from_stage, payload.effective_date, remarks, scope.user_id, backward=backward))
    await db.flush()
    return outcome


async def check_po_contract(db: AsyncSession, opp: Opportunity, po_number: str, attachment_id: UUID | None) -> None:
    """Closed Won needs the PO / Contract Number and its file (decision 2026-12-03). The file must already be one of
    this opportunity's attachments, so a file of a record the caller cannot see can never be linked."""
    missing = [name for name, ok in (("PO / Contract Number", po_number), ("PO / Contract Attachment", attachment_id)) if not ok]
    if missing:
        raise unprocessable(f"{' and '.join(missing)} {'are' if len(missing) > 1 else 'is'} mandatory for Closed Won.",
                            "PO_CONTRACT_REQUIRED", missing=missing)
    file = await db.get(Attachment, attachment_id)
    if file is None or file.entity_type != "opportunity" or file.entity_id != opp.id:
        raise unprocessable("The PO / Contract Attachment must be a file attached to this opportunity.", "PO_CONTRACT_REQUIRED",
                            missing=["PO / Contract Attachment"])


def closed_reason(cfg: ConfigSnapshot, opp: Opportunity, what: str) -> str | None:
    """Once closed only attachments can be added, plus revenue after Closed Won (decision 2026-12-03; Closed Lost
    also locks revenue, services/opportunity_delivery.delivery_lock). Everything else is locked."""
    stage = cfg.stage(opp.sub_stage_id)
    if stage.stage_type == StageType.WON.value:
        return f"This opportunity is {stage.name}: {what}. Only revenue and attachments can be added."
    if stage.stage_type == StageType.LOST.value:
        return f"This opportunity is {stage.name}: {what}. Only attachments can be added."
    return None


async def guard_attachment_delete(db: AsyncSession, file: Attachment) -> None:
    """Files on a closed opportunity (a won one's PO / Contract among them) can be added but never removed
    (decision 2026-12-03)."""
    opp = await db.get(Opportunity, file.entity_id)
    if opp is not None and (reason := closed_reason(await load_config(db), opp, "its files can't be removed")):
        raise unprocessable(reason, "ATTACHMENT_LOCKED")


# --- Inactive owner ------------------------------------------------------------------------

OWNER_INACTIVE_REASON = "Owner inactive"


async def park_for_inactive_owner(db: AsyncSession, owner_id: UUID, actor_id: UUID) -> int:
    """Put every open, not-yet-held opportunity of a just-deactivated owner on hold (decision 2026-11-27: an
    opportunity is only live while its owner is an active user). Same effect as the Hold action, with the
    "Owner inactive" hold reason (added to the Hold Reason list if missing); Resume brings one back once it has been
    reassigned. Runs in the caller's transaction. Returns how many were parked."""
    open_stages = select(SubStage.id).where(SubStage.stage_type == StageType.OPEN.value)
    opps = (await db.execute(select(Opportunity).where(
        Opportunity.owner_id == owner_id, Opportunity.on_hold.is_(False), Opportunity.sub_stage_id.in_(open_stages),
    ))).scalars().all()
    if not opps:
        return 0
    category = LookupCategory.HOLD_REASON.value
    reason_id = (await db.execute(select(LookupValue.id).where(
        LookupValue.category == category, LookupValue.label == OWNER_INACTIVE_REASON))).scalar_one_or_none()
    if reason_id is None:
        last = (await db.execute(select(LookupValue.sort_order).where(LookupValue.category == category))).scalars().all()
        reason_id = uuid4()
        db.add(LookupValue(id=reason_id, category=category, label=OWNER_INACTIVE_REASON, description=None,
                           sort_order=max(last, default=0) + 1, is_interaction=False, is_key_role=False, is_active=True))
        await db.flush()
    remark = "Owner inactive: parked when the owner was deactivated."
    now = datetime.now(UTC)
    for opp in opps:
        opp.on_hold, opp.hold_reason_id, opp.hold_remarks, opp.hold_resume_date = True, reason_id, remark, None
        opp.updated_by, opp.updated_at = actor_id, now
        await record_audit(db, user_id=actor_id, action="opportunity.hold", entity_type="opportunity", entity_id=opp.id,
                           details={"changes": {"on_hold": [False, True]}, "reason": OWNER_INACTIVE_REASON, "remarks": remark})
    await db.flush()
    for account_id in {o.account_id for o in opps}:
        await recalc_lifecycle(db, account_id)
    return len(opps)
