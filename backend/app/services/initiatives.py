"""Sales Initiative business rules: filters, scoped reads, the enriched read model,
qualification, probability, team attribution, line items, contacts, transitions
(forward / backward), closure, hold, disposition, split and history. Endpoints stay
thin; every rule lives here once (docs/REQUIREMENTS.md, Sales Management)."""

from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, Query, status
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ASSIGNING_ROLES, Scope, initiative_scope_conditions
from app.models.accounts import Account, Contact
from app.models.config import Currency, SubStage
from app.models.initiative import (
    InitiativeClassificationValue,
    InitiativeContact,
    InitiativeContactRole,
    InitiativeContributor,
    InitiativeHistory,
    InitiativeLineItem,
    SalesInitiative,
)
from app.models.sales_structure import SalesTeam, SalesTeamMember
from app.models.users import User
from app.schemas.enums import (
    AccountStatus,
    AgeingBucket,
    ContactStatus,
    FunnelCode,
    InitiativeState,
    LookupCategory,
    MainStatus,
    StageType,
)
from app.schemas.initiative import (
    ContributorIn,
    ContributorRead,
    InitiativeContactIn,
    InitiativeContactRead,
    InitiativeHistoryRead,
    InitiativeJourneyRead,
    InitiativeRead,
    LineItemIn,
    LineItemRead,
    StatusDuration,
)
from app.services.accounts import open_initiative_conditions
from app.services.reference import (
    ConfigSnapshot,
    check_classifications,
    require_active_user,
    require_lookup,
    unprocessable,
    user_names,
)

# Editable once an initiative is closed, disposed or its account is Inactive.
LOCKED_EDITABLE_FIELDS = {"description", "closure_remarks", "qualification_remarks", "contributors"}


# --- Filters --------------------------------------------------------------------

# More days than this in one stage flags an open initiative as needing attention (the
# Pipeline dashboard and the initiative list share this rule; REQUIREMENTS "Needs attention").
STALE_STAGE_DAYS = 30
# Open for more than this many days since it was created also flags it (decision 2026-11-04).
LONG_OPEN_DAYS = 90


@dataclass
class InitiativeFilters:
    search: str | None = None
    main_status: MainStatus | None = None
    sub_stage_id: UUID | None = None
    state: InitiativeState | None = None
    funnel_code: FunnelCode | None = None
    owner_id: UUID | None = None
    sales_team_id: UUID | None = None
    account_id: UUID | None = None
    geography_id: UUID | None = None
    region_id: UUID | None = None
    lead_type_id: UUID | None = None
    lead_source_id: UUID | None = None
    business_category_id: UUID | None = None
    loss_reason_id: UUID | None = None
    expected_period: str | None = None
    closed_period: str | None = None
    ageing: AgeingBucket | None = None
    no_close_date: bool = False
    # attention_conditions: open, not on hold, and no next step / past close / stale in stage / long open.
    attention: bool = False
    long_open: bool = False  # created more than LONG_OPEN_DAYS ago
    classifications: dict[UUID, UUID] = field(default_factory=dict)


def filter_params(
    search: str | None = Query(default=None, description="Matches code, name, account or owner name."),
    main_status: MainStatus | None = Query(default=None),
    sub_stage_id: UUID | None = Query(default=None),
    state: InitiativeState | None = Query(default=None),
    funnel_code: FunnelCode | None = Query(default=None),
    owner_id: UUID | None = Query(default=None),
    sales_team_id: UUID | None = Query(default=None),
    account_id: UUID | None = Query(default=None),
    geography_id: UUID | None = Query(default=None),
    region_id: UUID | None = Query(default=None),
    lead_type_id: UUID | None = Query(default=None),
    lead_source_id: UUID | None = Query(default=None),
    business_category_id: UUID | None = Query(default=None),
    loss_reason_id: UUID | None = Query(default=None),
    expected_period: str | None = Query(default=None, description="'<fy id>' or '<fy id>|Q1'..: expected close date."),
    closed_period: str | None = Query(default=None, description="'<fy id>' or '<fy id>|Q1'..: actual close date."),
    ageing: AgeingBucket | None = Query(default=None, description="Days in the current stage."),
    no_close_date: bool = Query(default=False, description="Only records without an expected close date."),
    attention: bool = Query(default=False, description="Only open records needing attention (no next step, past close, stale, long open)."),
    long_open: bool = Query(default=False, description=f"Only records created more than {LONG_OPEN_DAYS} days ago."),
    cls: list[str] | None = Query(default=None, description="Repeatable '<classification id>:<value id>'."),
) -> InitiativeFilters:
    chosen: dict[UUID, UUID] = {}
    for item in cls or []:
        try:
            cls_id, _, value_id = item.partition(":")
            chosen[UUID(cls_id)] = UUID(value_id)
        except ValueError as exc:
            raise unprocessable("cls must be '<classification id>:<value id>'") from exc
    return InitiativeFilters(
        search=search, main_status=main_status, sub_stage_id=sub_stage_id, state=state, funnel_code=funnel_code,
        owner_id=owner_id, sales_team_id=sales_team_id, account_id=account_id, geography_id=geography_id,
        region_id=region_id, lead_type_id=lead_type_id, lead_source_id=lead_source_id,
        business_category_id=business_category_id, loss_reason_id=loss_reason_id, expected_period=expected_period,
        closed_period=closed_period, ageing=ageing, no_close_date=no_close_date, attention=attention,
        long_open=long_open, classifications=chosen,
    )


_AGEING_DAYS = {
    AgeingBucket.D0_30: (0, 30),
    AgeingBucket.D31_60: (31, 60),
    AgeingBucket.D61_90: (61, 90),
    AgeingBucket.D90_PLUS: (91, None),
}


def ageing_bucket(days: int) -> AgeingBucket:
    for bucket, (low, high) in _AGEING_DAYS.items():
        if days >= low and (high is None or days <= high):
            return bucket
    return AgeingBucket.D0_30


def state_conditions(cfg: ConfigSnapshot, state: InitiativeState) -> list[ColumnElement]:
    won, lost = cfg.stage_ids(StageType.WON), cfg.stage_ids(StageType.LOST)
    match state:
        case InitiativeState.OPEN:
            return open_initiative_conditions()
        case InitiativeState.ACTIVE:
            return [*open_initiative_conditions(), SalesInitiative.on_hold.is_(False)]
        case InitiativeState.ON_HOLD:
            return [*open_initiative_conditions(), SalesInitiative.on_hold.is_(True)]
        case InitiativeState.WON:
            return [SalesInitiative.sub_stage_id.in_(won)]
        case InitiativeState.LOST:
            return [SalesInitiative.sub_stage_id.in_(lost)]
        case InitiativeState.CLOSED:
            return [SalesInitiative.sub_stage_id.in_(won + lost)]
        case InitiativeState.DISPOSED:
            return [SalesInitiative.disposition.is_not(None)]
    return []


def filter_conditions(cfg: ConfigSnapshot, f: InitiativeFilters, today: date | None = None) -> list[ColumnElement]:
    today = today or date.today()
    conditions: list[ColumnElement] = []
    if f.search and f.search.strip():
        pattern = f"%{f.search.strip()}%"
        conditions.append(or_(
            SalesInitiative.code.ilike(pattern),
            SalesInitiative.name.ilike(pattern),
            SalesInitiative.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
            SalesInitiative.owner_id.in_(select(User.id).where(User.full_name.ilike(pattern))),
        ))
    for column, value in (
        (SalesInitiative.main_status, f.main_status.value if f.main_status else None),
        (SalesInitiative.sub_stage_id, f.sub_stage_id), (SalesInitiative.owner_id, f.owner_id),
        (SalesInitiative.sales_team_id, f.sales_team_id), (SalesInitiative.account_id, f.account_id),
        (SalesInitiative.geography_id, f.geography_id), (SalesInitiative.region_id, f.region_id),
        (SalesInitiative.lead_type_id, f.lead_type_id), (SalesInitiative.lead_source_id, f.lead_source_id),
        (SalesInitiative.business_category_id, f.business_category_id),
        (SalesInitiative.loss_reason_id, f.loss_reason_id),
    ):
        if value is not None:
            conditions.append(column == value)
    if f.state:
        conditions.extend(state_conditions(cfg, f.state))
    if f.funnel_code:
        ids = [s.id for s in cfg.sub_stages.values() if s.funnel_code == f.funnel_code.value]
        conditions.append(SalesInitiative.sub_stage_id.in_(ids))
    if period := cfg.resolve_period(f.expected_period):
        conditions.append(SalesInitiative.expected_close_date.between(period.start, period.end))
    if period := cfg.resolve_period(f.closed_period):
        conditions.append(SalesInitiative.actual_close_date.between(period.start, period.end))
    if f.no_close_date:
        conditions.append(SalesInitiative.expected_close_date.is_(None))
    if f.attention:
        conditions.extend(attention_conditions(today))
    if f.long_open:
        conditions.append(SalesInitiative.created_at < _long_open_cutoff(today))
    if f.ageing:
        low, high = _AGEING_DAYS[f.ageing]
        conditions.append(SalesInitiative.stage_effective_date <= today - timedelta(days=low))
        if high is not None:
            conditions.append(SalesInitiative.stage_effective_date >= today - timedelta(days=high))
    for cls_id, value_id in f.classifications.items():
        conditions.append(SalesInitiative.id.in_(
            select(InitiativeClassificationValue.initiative_id).where(
                InitiativeClassificationValue.classification_id == cls_id, InitiativeClassificationValue.value_id == value_id
            )
        ))
    return conditions


def attention_conditions(today: date) -> list[ColumnElement]:
    """Needs attention (decision 2026-11-04): open and not on hold, and no next step, the expected
    close date has passed, more than STALE_STAGE_DAYS in the current stage or more than LONG_OPEN_DAYS
    open (same rule as analytics). Unqualified is a terminal disposition, so it is never open here."""
    return [
        *open_initiative_conditions(),
        SalesInitiative.on_hold.is_(False),
        or_(
            SalesInitiative.next_step.is_(None),
            func.trim(SalesInitiative.next_step) == "",
            SalesInitiative.expected_close_date < today,
            SalesInitiative.stage_effective_date < today - timedelta(days=STALE_STAGE_DAYS),
            SalesInitiative.created_at < _long_open_cutoff(today),
        ),
    ]


def _long_open_cutoff(today: date) -> datetime:
    """Created before this instant = open more than LONG_OPEN_DAYS (matches days_open on loaded records)."""
    return datetime.combine(today - timedelta(days=LONG_OPEN_DAYS), datetime.min.time(), UTC)


def attention_flags(si: SalesInitiative, today: date) -> list[str]:
    """Why an open record needs attention, in display order (empty = fine)."""
    flags = []
    if not (si.next_step or "").strip():
        flags.append("no_next_step")
    if si.expected_close_date is not None and si.expected_close_date < today:
        flags.append("past_close")
    if (today - si.stage_effective_date).days > STALE_STAGE_DAYS:
        flags.append("stale_stage")
    if days_open(si, today) > LONG_OPEN_DAYS:
        flags.append("long_open")
    return flags


def days_open(si: SalesInitiative, today: date) -> int:
    return max((today - si.created_at.date()).days, 0)


def needs_attention(cfg: ConfigSnapshot, si: SalesInitiative, today: date) -> bool:
    """Python twin of attention_conditions, for a loaded record."""
    if not is_open(cfg, si) or si.on_hold:
        return False
    return bool(attention_flags(si, today))


def scoped_conditions(cfg: ConfigSnapshot, scope: Scope, f: InitiativeFilters) -> list[ColumnElement]:
    return initiative_scope_conditions(scope) + filter_conditions(cfg, f)


# Lifecycle summary cards on the list (decision 2026-11-03, redesign). Each card is a
# state / Main Status shortcut; its count ignores the card filters themselves.
LIFECYCLE_CARDS: dict[str, tuple[InitiativeState | None, MainStatus | None]] = {
    "open": (InitiativeState.OPEN, None),
    "prospect": (InitiativeState.OPEN, MainStatus.PROSPECT),
    "lead": (InitiativeState.OPEN, MainStatus.LEAD),
    "opportunity": (InitiativeState.OPEN, MainStatus.OPPORTUNITY),
    "won": (InitiativeState.WON, None),
    "lost": (InitiativeState.LOST, None),
    "all": (None, None),
}


async def stage_totals(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: InitiativeFilters) -> list[dict]:
    """Count and USD value per sub-stage of exactly the filtered list. Kanban column headers
    add these up (per stage group or per sub-stage), so they stay right when the board only
    shows the largest cards."""
    usd = value_usd_expr()
    rows = await db.execute(
        select(SalesInitiative.sub_stage_id, func.count(), func.coalesce(func.sum(usd), 0),
               func.coalesce(func.sum(usd * SalesInitiative.probability / 100.0), 0))
        .where(*scoped_conditions(cfg, scope, f))
        .group_by(SalesInitiative.sub_stage_id)
    )
    return [{"sub_stage_id": s, "count": int(c), "value_usd": float(v), "weighted_usd": float(w)} for s, c, v, w in rows.tuples()]


async def list_summary(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: InitiativeFilters) -> dict:
    """Counts and USD values for the lifecycle cards (other filters applied, card filters
    not), the totals of exactly the filtered list, and how many of those need attention."""
    usd = value_usd_expr()

    async def figures(filters: InitiativeFilters) -> dict:
        row = (await db.execute(
            select(func.count(), func.coalesce(func.sum(usd), 0), func.coalesce(func.sum(usd * SalesInitiative.probability / 100.0), 0))
            .select_from(SalesInitiative)
            .where(*scoped_conditions(cfg, scope, filters))
        )).one()
        return {"count": int(row[0]), "value_usd": float(row[1]), "weighted_usd": float(row[2])}

    base = replace(f, state=None, main_status=None, attention=False)
    cards = {key: await figures(replace(base, state=state, main_status=status)) for key, (state, status) in LIFECYCLE_CARDS.items()}
    return {
        "cards": cards,
        "total": await figures(f),
        "attention_count": (await figures(replace(f, attention=True)))["count"],
    }


def value_usd_expr():
    """Estimated value in USD, for ORDER BY and SQL aggregates."""
    rate = select(Currency.rate_to_usd).where(Currency.code == SalesInitiative.currency).scalar_subquery()
    return SalesInitiative.estimated_value * func.coalesce(rate, 1)


# --- Read model -------------------------------------------------------------------


async def get_scoped(db: AsyncSession, scope: Scope, si_id: UUID) -> SalesInitiative:
    stmt = select(SalesInitiative).where(SalesInitiative.id == si_id, *initiative_scope_conditions(scope))
    obj = (await db.execute(stmt)).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Sales Initiative not found")
    return obj


def can_edit(scope: Scope, si: SalesInitiative) -> bool:
    """Oversight, the owner, or a manager whose team member owns it or whose team it is
    attributed to. Contributors and Geography / Region Heads have read access only."""
    if scope.can_manage_owner(si.owner_id):
        return True
    return scope.is_manager and si.sales_team_id in scope.managed_team_ids


def is_open(cfg: ConfigSnapshot, si: SalesInitiative) -> bool:
    return cfg.stage(si.sub_stage_id).stage_type == StageType.OPEN.value and si.disposition is None


def is_pipeline(cfg: ConfigSnapshot, si: SalesInitiative) -> bool:
    return si.main_status == MainStatus.OPPORTUNITY.value and is_open(cfg, si) and not si.on_hold


async def classification_map(db: AsyncSession, ids: list[UUID]) -> dict[UUID, dict[UUID, UUID]]:
    out: dict[UUID, dict[UUID, UUID]] = {i: {} for i in ids}
    if ids:
        rows = await db.execute(
            select(InitiativeClassificationValue.initiative_id, InitiativeClassificationValue.classification_id,
                   InitiativeClassificationValue.value_id).where(InitiativeClassificationValue.initiative_id.in_(ids))
        )
        for si_id, cls_id, value_id in rows:
            out[si_id][cls_id] = value_id
    return out


async def serialize(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, items: list[SalesInitiative], today: date | None = None
) -> list[InitiativeRead]:
    today = today or date.today()
    ids = [si.id for si in items]
    classes = await classification_map(db, ids)
    contributors: dict[UUID, list[InitiativeContributor]] = {i: [] for i in ids}
    line_counts: dict[UUID, int] = {}
    if ids:
        for c in (await db.execute(select(InitiativeContributor).where(InitiativeContributor.initiative_id.in_(ids)))).scalars():
            contributors[c.initiative_id].append(c)
        line_counts = dict((await db.execute(
            select(InitiativeLineItem.initiative_id, func.count()).where(InitiativeLineItem.initiative_id.in_(ids))
            .group_by(InitiativeLineItem.initiative_id)
        )).tuples().all())
    names = await user_names(db, [x for si in items for x in (si.owner_id, si.created_by, si.updated_by)]
                             + [c.user_id for cs in contributors.values() for c in cs])
    accounts = {a.id: a for a in (await db.execute(
        select(Account).where(Account.id.in_({si.account_id for si in items}))
    )).scalars()} if items else {}
    origins = {si.origin_initiative_id for si in items if si.origin_initiative_id}
    origin_codes = dict((await db.execute(
        select(SalesInitiative.id, SalesInitiative.code).where(SalesInitiative.id.in_(origins))
    )).tuples().all()) if origins else {}

    out = []
    for si in items:
        stage = cfg.stage(si.sub_stage_id)
        open_ = is_open(cfg, si)
        days = max((today - si.stage_effective_date).days, 0)
        weighted = si.estimated_value * si.probability / 100
        account = accounts.get(si.account_id)
        out.append(InitiativeRead.model_validate(si).model_copy(update={
            "account_name": account.name if account else "",
            "account_status": account.account_status if account else "",
            "sub_stage_name": stage.name, "stage_type": StageType(stage.stage_type), "stage_color": stage.color,
            "funnel_code": FunnelCode(stage.funnel_code) if stage.funnel_code else None,
            "days_in_stage": days, "ageing_bucket": ageing_bucket(days) if open_ else None,
            "owner_name": names.get(si.owner_id, ""),
            "sales_team_name": cfg.teams[si.sales_team_id].name if si.sales_team_id in cfg.teams else "",
            "geography_name": cfg.geographies[si.geography_id].name if si.geography_id in cfg.geographies else "",
            "region_name": cfg.regions[si.region_id].name if si.region_id in cfg.regions else "",
            "lead_type": cfg.lookup_label(si.lead_type_id), "lead_source": cfg.lookup_label(si.lead_source_id),
            "business_category": cfg.lookup_label(si.business_category_id),
            "loss_reason": cfg.lookup_label(si.loss_reason_id), "hold_reason": cfg.lookup_label(si.hold_reason_id),
            "weighted_value": weighted,
            "estimated_value_usd": cfg.to_usd(si.estimated_value, si.currency),
            "weighted_value_usd": cfg.to_usd(weighted, si.currency),
            "origin_code": origin_codes.get(si.origin_initiative_id, ""),
            "classifications": classes.get(si.id, {}),
            "contributors": [
                ContributorRead(user_id=c.user_id, role_id=c.role_id, user_name=names.get(c.user_id, ""), role=cfg.lookup_label(c.role_id))
                for c in contributors.get(si.id, [])
            ],
            "line_item_count": line_counts.get(si.id, 0),
            "is_open": open_, "is_pipeline": is_pipeline(cfg, si), "can_edit": can_edit(scope, si),
            "needs_attention": needs_attention(cfg, si, today),
            "created_by_name": names.get(si.created_by, ""), "updated_by_name": names.get(si.updated_by, ""),
        }))
    return out


# --- Guards ---------------------------------------------------------------------------


def require_editable(scope: Scope, si: SalesInitiative) -> None:
    if not can_edit(scope, si):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner, their manager or sales leadership can change this initiative.")


async def lock_reason(db: AsyncSession, cfg: ConfigSnapshot, si: SalesInitiative) -> tuple[str, str] | None:
    """(code, message) when the initiative may not progress; None when it is workable."""
    stage = cfg.stage(si.sub_stage_id)
    if stage.stage_type != StageType.OPEN.value:
        return "INITIATIVE_CLOSED", f"This initiative is {stage.name}: closed initiatives cannot be reopened or changed."
    if si.disposition is not None:
        return "INITIATIVE_DISPOSED", f"This initiative was discontinued ({si.disposition}) and is read-only."
    account = await db.get(Account, si.account_id)
    if account is not None and account.account_status == AccountStatus.INACTIVE.value:
        return "ACCOUNT_INACTIVE", "The account is Inactive: reactivate it before progressing this initiative."
    return None


def check_edit_locks(cfg: ConfigSnapshot, si: SalesInitiative, changes: dict, line_item_count: int) -> None:
    """Edit (PATCH) locks, decision 2026-11-03 (redesign, HANDOFF rule 9); one place for them:
    - closed (won / lost) and discontinued records can't be edited at all;
    - the account is fixed once the record is an Opportunity (Split / duplicate moves work);
    - the value is read-only while line items exist (it is their sum);
    - changing the owner needs a reason.
    Stage changes never come through here (InitiativeUpdate forbids the fields)."""
    if not changes:
        return
    stage = cfg.stage(si.sub_stage_id)
    if stage.stage_type != StageType.OPEN.value:
        raise unprocessable(f"This initiative is {stage.name}: closed initiatives can't be edited.", "INITIATIVE_CLOSED")
    if si.disposition is not None:
        raise unprocessable(f"This initiative was discontinued ({si.disposition}) and is read-only.", "INITIATIVE_DISPOSED")
    if si.main_status == MainStatus.OPPORTUNITY.value and changes.get("account_id", si.account_id) != si.account_id:
        raise unprocessable("The account can't change once it is an Opportunity. Use Split / duplicate instead.", "ACCOUNT_LOCKED")
    if line_item_count and "provisional_value" in changes and changes["provisional_value"] != si.provisional_value:
        raise unprocessable("The value is the sum of the line items: edit the line items instead.", "VALUE_FROM_LINE_ITEMS")
    if changes.get("owner_id", si.owner_id) != si.owner_id and not (changes.get("owner_change_reason") or "").strip():
        raise unprocessable("Give a reason for changing the owner.", "REASON_REQUIRED")


async def require_workable(db: AsyncSession, cfg: ConfigSnapshot, si: SalesInitiative) -> None:
    if reason := await lock_reason(db, cfg, si):
        raise unprocessable(reason[1], reason[0])


async def require_approved_account(db: AsyncSession, account_id: UUID) -> Account:
    account = await db.get(Account, account_id)
    if account is None:
        raise unprocessable("Unknown account.")
    if account.account_status != AccountStatus.APPROVED.value:
        raise unprocessable(
            f"Only Approved accounts can be used in a Sales Initiative (this one is {account.account_status}).",
            "ACCOUNT_NOT_APPROVED",
        )
    return account


async def check_owner(db: AsyncSession, scope: Scope, owner_id: UUID, current_owner: UUID | None = None) -> None:
    """Salespeople own what they create; assigning to someone else needs an assigning role."""
    if owner_id != scope.user_id and owner_id != current_owner and scope.role not in ASSIGNING_ROLES:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a Sales Manager, Sales Head or Administrator can assign initiatives to others.")
    await require_active_user(db, owner_id)


async def resolve_team(
    db: AsyncSession, cfg: ConfigSnapshot, owner_id: UUID, team_id: UUID | None, *, existing: UUID | None = None
) -> UUID | None:
    """One accountable team: auto when the owner is in exactly one active team; must be
    chosen among them when in several; optional (any active team) when in none."""
    owner_teams = set((await db.execute(
        select(SalesTeamMember.team_id).join(SalesTeam, SalesTeam.id == SalesTeamMember.team_id)
        .where(SalesTeamMember.user_id == owner_id, SalesTeam.is_active.is_(True))
    )).scalars())
    if team_id is None:
        if len(owner_teams) == 1:
            return next(iter(owner_teams))
        if len(owner_teams) > 1:
            raise unprocessable("The owner belongs to several sales teams: select the accountable team.", "TEAM_REQUIRED")
        return None
    team = cfg.teams.get(team_id)
    if team is None or (not team.is_active and team_id != existing):
        raise unprocessable("Select an active sales team.")
    if owner_teams and team_id not in owner_teams and team_id != existing:
        raise unprocessable("The accountable team must be one of the owner's sales teams.")
    return team_id


def check_probability(
    cfg: ConfigSnapshot, scope: Scope, stage_id: UUID, probability: int, justification: str | None
) -> bool:
    """Returns whether probability overrides the sub-stage default; raises when the
    caller's role may not override or no justification was given."""
    overridden = probability != cfg.stage(stage_id).probability
    if overridden:
        if scope.role is None or scope.role.value not in cfg.settings.probability_override_roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Your role cannot override the default probability.")
        if not (justification or "").strip():
            raise unprocessable("A justification is mandatory when overriding the probability.", "JUSTIFICATION_REQUIRED")
    return overridden


def required_fields(cfg: ConfigSnapshot, stage_id: UUID) -> set[str]:
    """Fields an Administrator made mandatory from an earlier-or-equal Opportunity
    sub-stage onwards. Closed Lost never requires them."""
    target = cfg.stage(stage_id)
    if target.main_status != MainStatus.OPPORTUNITY.value or target.stage_type == StageType.LOST.value:
        return set()
    out = set()
    for s in cfg.stages_of(MainStatus.OPPORTUNITY):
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
    cfg: ConfigSnapshot, stage_id: UUID, *, values: dict, line_item_count: int
) -> None:
    """Opportunity qualification (identified account, specific requirement, preliminary
    value) plus the configured mandatory fields of the target sub-stage."""
    stage = cfg.stage(stage_id)
    missing: list[str] = []
    if stage.main_status == MainStatus.OPPORTUNITY.value:
        if not (values.get("bant_need") or "").strip():
            missing.append("bant_need")
        if not values.get("estimated_value"):
            missing.append("estimated_value")
    for name in sorted(required_fields(cfg, stage_id)):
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


def check_stage_choice(cfg: ConfigSnapshot, main_status: MainStatus, stage_id: UUID, *, open_only: bool) -> SubStage:
    stage = cfg.sub_stages.get(stage_id)
    if stage is None or not stage.is_active:
        raise unprocessable("Select an active sub-stage.")
    if stage.main_status != main_status.value:
        raise unprocessable(f"{stage.name} is not a {main_status.value} sub-stage.")
    if open_only and stage.stage_type != StageType.OPEN.value:
        raise unprocessable("New initiatives start in an open sub-stage.")
    return stage


def check_refs(cfg: ConfigSnapshot, data: dict, existing: SalesInitiative | None = None) -> None:
    old = existing or SalesInitiative()
    for key, category, what in (
        ("lead_type_id", LookupCategory.LEAD_TYPE, "lead type"),
        ("lead_source_id", LookupCategory.LEAD_SOURCE, "lead source"),
        ("business_category_id", LookupCategory.BUSINESS_CATEGORY, "business category"),
    ):
        if key in data:
            require_lookup(cfg, data[key], category, what, allow=getattr(old, key, None))


async def check_contributors(cfg: ConfigSnapshot, db: AsyncSession, contributors: list[ContributorIn], owner_id: UUID, existing: set[UUID] | None = None) -> None:
    seen: set[UUID] = set()
    for c in contributors:
        if c.user_id == owner_id:
            raise unprocessable("The Sales Owner cannot also be a contributor.")
        if c.user_id in seen:
            raise unprocessable("A contributor is listed twice.")
        seen.add(c.user_id)
        require_lookup(cfg, c.role_id, LookupCategory.CONTRIBUTOR_ROLE, "contribution role", allow=c.role_id if existing and c.user_id in existing else None)
        await require_active_user(db, c.user_id, "Contributor")


def default_classifications(cfg: ConfigSnapshot, chosen: dict[UUID, UUID | None], account: Account) -> dict[UUID, UUID | None]:
    """Vertical is derived from the account unless selected."""
    vertical = cfg.classification_by_code("VERTICAL")
    out = dict(chosen)
    if vertical and account.vertical_value_id and out.get(vertical.id) is None and vertical.id not in chosen:
        out[vertical.id] = account.vertical_value_id
    return out


# --- Child writes ----------------------------------------------------------------------


async def replace_classifications(db: AsyncSession, si_id: UUID, chosen: dict[UUID, UUID]) -> None:
    current = {row.classification_id: row for row in (await db.execute(
        select(InitiativeClassificationValue).where(InitiativeClassificationValue.initiative_id == si_id)
    )).scalars()}
    for cls_id, row in current.items():
        if cls_id not in chosen:
            await db.delete(row)
        elif row.value_id != chosen[cls_id]:
            row.value_id = chosen[cls_id]
    for cls_id, value_id in chosen.items():
        if cls_id not in current:
            db.add(InitiativeClassificationValue(id=uuid4(), initiative_id=si_id, classification_id=cls_id, value_id=value_id))
    await db.flush()


async def replace_contributors(db: AsyncSession, si_id: UUID, contributors: list[ContributorIn]) -> None:
    for row in (await db.execute(select(InitiativeContributor).where(InitiativeContributor.initiative_id == si_id))).scalars():
        await db.delete(row)
    await db.flush()
    for c in contributors:
        db.add(InitiativeContributor(id=uuid4(), initiative_id=si_id, user_id=c.user_id, role_id=c.role_id))
    await db.flush()


async def contributor_ids(db: AsyncSession, si_id: UUID) -> set[UUID]:
    return set((await db.execute(select(InitiativeContributor.user_id).where(InitiativeContributor.initiative_id == si_id))).scalars())


def build_line_item(cfg: ConfigSnapshot, si_id: UUID, number: int, item: LineItemIn, existing: InitiativeLineItem | None = None) -> InitiativeLineItem:
    require_lookup(cfg, item.category_id, LookupCategory.SALES_ITEM_CATEGORY, "sales item category",
                   allow=existing.category_id if existing else None)
    require_lookup(cfg, item.revenue_stream_id, LookupCategory.REVENUE_STREAM, "revenue stream",
                   allow=existing.revenue_stream_id if existing else None)
    value = round(item.quantity * item.unit_price, 2) if item.quantity is not None and item.unit_price is not None else item.line_value
    return InitiativeLineItem(
        id=uuid4(), initiative_id=si_id, line_number=number, category_id=item.category_id,
        description=item.description.strip(), quantity=item.quantity, unit_price=item.unit_price, line_value=value or 0,
        revenue_stream_id=item.revenue_stream_id, arr=item.arr, remarks=item.remarks,
    )


async def line_items(db: AsyncSession, si_id: UUID) -> list[InitiativeLineItem]:
    return list((await db.execute(
        select(InitiativeLineItem).where(InitiativeLineItem.initiative_id == si_id).order_by(InitiativeLineItem.line_number)
    )).scalars())


async def renumber(db: AsyncSession, si_id: UUID) -> None:
    """Line numbers stay sequential (1..n). Two passes avoid the unique constraint."""
    items = await line_items(db, si_id)
    for i, item in enumerate(items, start=1):
        item.line_number = -i
    await db.flush()
    for item in items:
        item.line_number = -item.line_number
    await db.flush()


async def recompute_value(db: AsyncSession, si: SalesInitiative) -> None:
    """Estimated Value = sum of line items when any exist, else the provisional value."""
    total = await db.scalar(select(func.sum(InitiativeLineItem.line_value)).where(InitiativeLineItem.initiative_id == si.id))
    count = await db.scalar(select(func.count()).select_from(InitiativeLineItem).where(InitiativeLineItem.initiative_id == si.id))
    si.estimated_value = float(total or 0) if count else float(si.provisional_value or 0)
    await db.flush()


def line_item_reads(cfg: ConfigSnapshot, items: list[InitiativeLineItem]) -> list[LineItemRead]:
    return [
        LineItemRead.model_validate(i).model_copy(update={
            "category": cfg.lookup_label(i.category_id), "revenue_stream": cfg.lookup_label(i.revenue_stream_id),
        })
        for i in items
    ]


async def replace_contacts(
    db: AsyncSession, cfg: ConfigSnapshot, si: SalesInitiative, contacts: list[InitiativeContactIn]
) -> None:
    """Only contacts of the initiative's account; new ones must be selectable (Active,
    account Approved); roles are optional, several allowed, from the Contact Role list."""
    current = {row.contact_id: row for row in (await db.execute(
        select(InitiativeContact).where(InitiativeContact.initiative_id == si.id)
    )).scalars()}
    seen: set[UUID] = set()
    for item in contacts:
        if item.contact_id in seen:
            raise unprocessable("A contact is listed twice.")
        seen.add(item.contact_id)
        contact = await db.get(Contact, item.contact_id)
        if contact is None or contact.account_id != si.account_id:
            raise unprocessable("Only contacts of the initiative's account can be selected.")
        if item.contact_id not in current and contact.status != ContactStatus.ACTIVE.value:
            raise unprocessable(f"{contact.full_name} is Inactive and cannot be added.")
        for role_id in item.role_ids:
            require_lookup(cfg, role_id, LookupCategory.CONTACT_ROLE, "contact role")
    for contact_id, row in current.items():
        if contact_id not in seen:
            await db.delete(row)
    await db.flush()
    for item in contacts:
        row = current.get(item.contact_id)
        if row is None:
            row = InitiativeContact(id=uuid4(), initiative_id=si.id, contact_id=item.contact_id)
            db.add(row)
            await db.flush()
        roles = {r.role_id: r for r in (await db.execute(
            select(InitiativeContactRole).where(InitiativeContactRole.initiative_contact_id == row.id)
        )).scalars()}
        for role_id, role_row in roles.items():
            if role_id not in item.role_ids:
                await db.delete(role_row)
        for role_id in dict.fromkeys(item.role_ids):
            if role_id not in roles:
                db.add(InitiativeContactRole(id=uuid4(), initiative_contact_id=row.id, role_id=role_id))
    await db.flush()


async def contact_reads(db: AsyncSession, cfg: ConfigSnapshot, si_id: UUID) -> list[InitiativeContactRead]:
    rows = list((await db.execute(select(InitiativeContact).where(InitiativeContact.initiative_id == si_id))).scalars())
    out = []
    for row in rows:
        contact = await db.get(Contact, row.contact_id)
        role_ids = list((await db.execute(
            select(InitiativeContactRole.role_id).where(InitiativeContactRole.initiative_contact_id == row.id)
        )).scalars())
        out.append(InitiativeContactRead(
            contact_id=row.contact_id, role_ids=role_ids, contact_name=contact.full_name if contact else "",
            designation=contact.designation if contact else None, email=contact.email if contact else None,
            status=contact.status if contact else "", roles=[cfg.lookup_label(r) for r in role_ids],
        ))
    return sorted(out, key=lambda c: c.contact_name)


async def contact_snapshot(db: AsyncSession, si_id: UUID) -> list[list[str]]:
    """Comparable {contact: roles} for auditing role changes."""
    rows = await db.execute(
        select(InitiativeContact.contact_id, InitiativeContactRole.role_id)
        .outerjoin(InitiativeContactRole, InitiativeContactRole.initiative_contact_id == InitiativeContact.id)
        .where(InitiativeContact.initiative_id == si_id)
    )
    out: dict[str, list[str]] = {}
    for contact_id, role_id in rows:
        out.setdefault(str(contact_id), [])
        if role_id:
            out[str(contact_id)].append(str(role_id))
    return sorted([k, *sorted(v)] for k, v in out.items())


# --- History ------------------------------------------------------------------------------


def history_row(
    si: SalesInitiative, from_status: str | None, from_stage: UUID | None, effective: date, remarks: str | None,
    user_id: UUID, *, backward: bool = False,
) -> InitiativeHistory:
    return InitiativeHistory(
        id=uuid4(), initiative_id=si.id, from_main_status=from_status, from_sub_stage_id=from_stage,
        to_main_status=si.main_status, to_sub_stage_id=si.sub_stage_id, effective_date=effective,
        probability=si.probability, is_backward=backward, remarks=remarks, changed_by=user_id,
        recorded_at=datetime.now(UTC),
    )


async def last_effective_date(db: AsyncSession, si: SalesInitiative) -> date:
    latest = await db.scalar(select(func.max(InitiativeHistory.effective_date)).where(InitiativeHistory.initiative_id == si.id))
    return max(latest, si.stage_effective_date) if latest else si.stage_effective_date


async def history(
    db: AsyncSession, cfg: ConfigSnapshot, si: SalesInitiative, today: date | None = None
) -> list[InitiativeHistoryRead]:
    """Own rows, plus (for a split) the origin's rows recorded up to the split,
    recursively: shared pre-split history, independent afterwards. Each row carries its
    days in stage (see with_durations)."""
    chain: list[tuple[UUID, datetime | None, bool]] = [(si.id, None, False)]
    current = si
    while current.origin_initiative_id and current.origin_type == "Split" and current.origin_at:
        origin = await db.get(SalesInitiative, current.origin_initiative_id)
        if origin is None:
            break
        cutoff = current.origin_at if not chain[-1][1] else min(current.origin_at, chain[-1][1])
        chain.append((origin.id, cutoff, True))
        current = origin
    rows: list[tuple[InitiativeHistory, bool]] = []
    for si_id, cutoff, inherited in chain:
        stmt = select(InitiativeHistory).where(InitiativeHistory.initiative_id == si_id)
        if cutoff is not None:
            stmt = stmt.where(InitiativeHistory.recorded_at <= cutoff)
        rows.extend((r, inherited) for r in (await db.execute(stmt)).scalars())
    rows.sort(key=lambda pair: (pair[0].recorded_at, pair[0].effective_date))
    names = await user_names(db, [r.changed_by for r, _ in rows])

    def stage_name(stage_id: UUID | None) -> str:
        return cfg.sub_stages[stage_id].name if stage_id in cfg.sub_stages else ""

    def stage_attr(stage_id: UUID, attr: str, default):
        return getattr(cfg.sub_stages[stage_id], attr) if stage_id in cfg.sub_stages else default

    reads = [
        InitiativeHistoryRead(
            id=r.id, initiative_id=r.initiative_id, inherited=inherited,
            from_main_status=r.from_main_status, from_sub_stage=stage_name(r.from_sub_stage_id),
            to_main_status=r.to_main_status, to_sub_stage=stage_name(r.to_sub_stage_id), effective_date=r.effective_date,
            probability=r.probability, is_backward=r.is_backward, remarks=r.remarks,
            changed_by_name=names.get(r.changed_by, "") if r.changed_by else "", recorded_at=r.recorded_at,
            to_stage_type=stage_attr(r.to_sub_stage_id, "stage_type", StageType.OPEN.value),
            to_funnel_code=stage_attr(r.to_sub_stage_id, "funnel_code", None),
        )
        for r, inherited in rows
    ]
    return with_durations(si, reads, today or date.today())


def with_durations(si: SalesInitiative, rows: list[InitiativeHistoryRead], today: date) -> list[InitiativeHistoryRead]:
    """Days in each stage = next row's effective date - this row's. The last row runs to
    today while the initiative is open (is_current), to the disposition date once
    discontinued, and has no duration when it is the Closed Won / Lost row itself.
    Effective dates never go backwards (transition rule), so the differences are >= 0."""
    for i, row in enumerate(rows):
        if i + 1 < len(rows):
            row.days_in_stage = (rows[i + 1].effective_date - row.effective_date).days
        elif row.to_stage_type != StageType.OPEN.value:
            row.days_in_stage = None
        elif si.disposition:
            row.days_in_stage = ((si.disposition_date or today) - row.effective_date).days
        else:
            row.days_in_stage = (today - row.effective_date).days
            row.is_current = True
    return rows


def journey_summary(si: SalesInitiative, rows: list[InitiativeHistoryRead], today: date) -> InitiativeJourneyRead:
    """Totals of the Stage history tab, from the rows with_durations produced."""
    start = rows[0].effective_date if rows else si.created_at.date()
    last_type = rows[-1].to_stage_type if rows else StageType.OPEN.value
    if last_type != StageType.OPEN.value:
        outcome, end = str(last_type), si.actual_close_date or rows[-1].effective_date
    elif si.disposition:
        outcome, end = "disposed", si.disposition_date or today
    else:
        outcome, end = "open", None
    order = list(MainStatus)
    visited = {r.to_main_status for r in rows}
    by_status = [
        StatusDuration(
            main_status=ms,
            days=sum(r.days_in_stage or 0 for r in rows if r.to_main_status == ms),
            stages=sum(1 for r in rows if r.to_main_status == ms and r.to_stage_type == StageType.OPEN.value),
        )
        for ms in order
        if ms in visited
    ]
    furthest = max((order.index(ms) for ms in visited), default=0)
    timed = [r for r in rows if r.days_in_stage is not None]
    longest = max(timed, key=lambda r: r.days_in_stage or 0, default=None)  # the first wins a tie
    return InitiativeJourneyRead(
        start_date=start, end_date=end, total_days=((end or today) - start).days, outcome=outcome,
        created_as=rows[0].to_main_status if rows else None,
        skipped_statuses=[ms for ms in order[:furthest] if ms not in visited],
        by_status=by_status,
        longest_stage=longest.to_sub_stage if longest else "",
        longest_days=longest.days_in_stage if longest else None,
    )


# --- Transition ----------------------------------------------------------------------------


@dataclass
class TransitionOutcome:
    from_status: str
    from_stage: UUID
    backward: bool
    won: bool
    lost: bool


async def apply_transition(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, si: SalesInitiative, payload, today: date | None = None
) -> TransitionOutcome:
    """Forward and backward Main Status / Sub-Stage moves. Stages may be skipped; no
    minimum duration; backward to an earlier Main Status needs a justification; closing
    stamps the Actual Close Date; Closed Lost needs a loss reason."""
    today = today or date.today()
    await require_workable(db, cfg, si)
    if si.on_hold:
        raise unprocessable("This initiative is on hold: resume it before changing its stage.", "INITIATIVE_ON_HOLD")
    target = check_stage_choice(cfg, payload.main_status, payload.sub_stage_id, open_only=False)
    if target.id == si.sub_stage_id:
        raise unprocessable("The initiative is already in that sub-stage.")
    current_rank = MainStatus(si.main_status).rank
    backward = payload.main_status.rank < current_rank
    if backward and not (payload.remarks or "").strip():
        raise unprocessable("Moving back to an earlier Main Status needs a justification.", "JUSTIFICATION_REQUIRED")
    if payload.effective_date > today:
        raise unprocessable("The effective date cannot be in the future.")
    last = await last_effective_date(db, si)
    if payload.effective_date < last:
        raise unprocessable(f"The effective date cannot be earlier than the previous stage change ({last.isoformat()}).")
    won = target.stage_type == StageType.WON.value
    lost = target.stage_type == StageType.LOST.value
    if lost:
        require_lookup(cfg, payload.loss_reason_id, LookupCategory.LOSS_REASON, "loss reason")
        if payload.loss_reason_id is None:
            raise unprocessable("A Loss Reason is mandatory for Closed Lost.", "LOSS_REASON_REQUIRED")
    expected = payload.expected_close_date or si.expected_close_date
    count = await db.scalar(select(func.count()).select_from(InitiativeLineItem).where(InitiativeLineItem.initiative_id == si.id))
    check_stage_requirements(cfg, target.id, values={
        "bant_need": si.bant_need, "estimated_value": si.estimated_value,
        "expected_close_date": expected if not (won or lost) else (expected or payload.effective_date),
        "business_category_id": si.business_category_id,
    }, line_item_count=count or 0)
    probability = target.probability if payload.probability is None else payload.probability
    overridden = False if (won or lost) else check_probability(cfg, scope, target.id, probability, payload.probability_justification)
    if won or lost:
        probability = target.probability

    outcome = TransitionOutcome(from_status=si.main_status, from_stage=si.sub_stage_id, backward=backward, won=won, lost=lost)
    si.main_status = payload.main_status.value
    si.sub_stage_id = target.id
    si.stage_effective_date = payload.effective_date
    si.probability = probability
    si.probability_overridden = overridden
    si.probability_justification = payload.probability_justification if overridden else None
    if payload.expected_close_date:
        si.expected_close_date = payload.expected_close_date
    if won or lost:
        si.actual_close_date = payload.effective_date
        si.expected_close_date = si.expected_close_date or payload.effective_date
        si.closure_remarks = payload.closure_remarks or si.closure_remarks
    if lost:
        si.loss_reason_id = payload.loss_reason_id
    si.updated_by = scope.user_id
    si.updated_at = datetime.now(UTC)
    db.add(history_row(si, outcome.from_status, outcome.from_stage, payload.effective_date, payload.remarks, scope.user_id, backward=backward))
    await db.flush()
    return outcome

