"""Sales Targets & Allocation: single-dimension monthly targets, their validation and
permissions, Target vs Achievement and the per-dimension plan grid (docs/REQUIREMENTS.md, Targets).

A target is for exactly one value of one dimension: a geography, a region, a salesperson or a
classification value. Targets of different dimensions are independent and never combined or
summed, there are no sales team targets, and each value has at most one target per FY month.
Quarter and annual targets are the sums of their months (decision 2026-11-23).

Each target has a type (Measure, decision 2026-12-11) and its achievement is that measure's won value in the
target's month (services/bookings.split): Sales = the whole value of deals closed in it; Revenue = the revenue rows
of Closed Won deals dated in it. Only deals whose owner / geography / region / classification value equals the
target's value count."""

from dataclasses import dataclass, replace
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope
from app.crud.audit import diff, record_audit
from app.models.opportunity import OpportunityClassificationValue, Opportunity
from app.models.target import Target
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import Measure, StageType, TargetDimension, UserType
from app.schemas.target import PlanMonth, PlanQuarter, PlanRow, PlanSave, TargetRead
from app.services import bookings
from app.services import opportunity_lines as opp_lines
from app.services.access import manager_names
from app.services.code_generator import generate_code
from app.services.reference import ConfigSnapshot, Period, check_currency, fy_months, unprocessable, user_names

# The column holding a target's value, per dimension.
COLUMN = {
    TargetDimension.GEOGRAPHY: "geography_id",
    TargetDimension.REGION: "region_id",
    TargetDimension.SALESPERSON: "salesperson_id",
    TargetDimension.CLASSIFICATION: "classification_value_id",
}


# --- Permissions and validation --------------------------------------------------------


def permission_error(cfg: ConfigSnapshot, scope: Scope, dimension: TargetDimension, value_id: UUID | None) -> str | None:
    """Why the caller may not plan this target, or None. target.plan_all plans any target; target.plan plans
    only salesperson targets of the caller's direct and indirect reportees."""
    if scope.can("target.plan_all"):
        return None
    if not scope.can("target.plan"):
        return "Your role cannot maintain sales targets."
    if not (dimension == TargetDimension.SALESPERSON and value_id in scope.reportee_ids):
        return "You can set targets only for people reporting to you."
    return None


def check_permission(cfg: ConfigSnapshot, scope: Scope, dimension: TargetDimension, value_id: UUID | None) -> None:
    reason = permission_error(cfg, scope, dimension, value_id)
    if reason:
        raise HTTPException(status.HTTP_403_FORBIDDEN, reason)


async def validate_value(
    db: AsyncSession, cfg: ConfigSnapshot, dimension: TargetDimension, value_id: UUID, classification_id: UUID | None
) -> UUID | None:
    """Checks the dimension value exists and is active; returns the classification id for classification targets."""
    match dimension:
        case TargetDimension.GEOGRAPHY | TargetDimension.REGION:
            pool, what = (cfg.geographies, "geography") if dimension == TargetDimension.GEOGRAPHY else (cfg.regions, "region")
            row = pool.get(value_id)
            if row is None or not row.is_active:
                raise unprocessable(f"Unknown or inactive {what}.")
            return None
        case TargetDimension.SALESPERSON:
            user = await db.get(User, value_id)
            if user is None or not user.is_active:
                raise unprocessable("Salesperson must be an active user.")
            return None
        case TargetDimension.CLASSIFICATION:
            value = cfg.values.get(value_id)
            cls = next((c for c in cfg.classifications if c.id == classification_id), None)
            if cls is None or value is None or value.classification_id != cls.id:
                raise unprocessable("Choose a value of the selected classification.")
            if not cls.is_active or not value.is_active:
                raise unprocessable(f"'{value.name}' is no longer an active {cls.name} value.")
            return cls.id


async def existing_target(db: AsyncSession, target_type: Measure, fy_id: UUID, month: int, dimension: TargetDimension,
                          value_id: UUID) -> Target | None:
    column = getattr(Target, COLUMN[dimension])
    return (await db.execute(
        select(Target).where(Target.target_type == target_type.value, Target.fy_id == fy_id, Target.month == month,
                             column == value_id)
    )).scalar_one_or_none()


# --- Writes (shared by the single-target endpoints and the plan grid) --------------------


async def create_target(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, *, target_type: Measure, fy_id: UUID, month: int,
    dimension: TargetDimension, value_id: UUID, classification_id: UUID | None, target_value: float, currency: str,
    remarks: str | None,
) -> Target:
    check_permission(cfg, scope, dimension, value_id)
    if cfg.fy(fy_id) is None:
        raise unprocessable("Unknown financial year.")
    classification_id = await validate_value(db, cfg, dimension, value_id, classification_id)
    if await existing_target(db, target_type, fy_id, month, dimension, value_id):
        raise unprocessable(f"A {target_type.value} target already exists for this value and month; revise it instead.",
                            "TARGET_EXISTS")
    await check_currency(db, currency)
    now = datetime.now(UTC)
    obj = Target(
        id=uuid4(), code=await generate_code(db, "TARGET"), fy_id=fy_id, month=month, target_type=target_type.value,
        dimension=dimension.value,
        classification_id=classification_id, target_value=target_value, currency=currency, remarks=remarks,
        created_by=scope.user_id, updated_by=scope.user_id, created_at=now, updated_at=now,
    )
    setattr(obj, COLUMN[dimension], value_id)
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="target.create", entity_type="target", entity_id=obj.id,
                       details={"code": obj.code, "target_type": obj.target_type, "dimension": obj.dimension,
                                "target_value": obj.target_value, "currency": obj.currency})
    return obj


async def revise_target(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, obj: Target, changes: dict) -> Target:
    """Revisions need no approval; previous and revised values are audited. Never touches Closed Won values."""
    check_permission(cfg, scope, TargetDimension(obj.dimension), obj.value_id)
    changes = {k: v for k, v in changes.items() if not (k in ("target_value", "currency") and v is None)}
    if changes.get("currency"):
        await check_currency(db, changes["currency"], existing=obj.currency)
    delta = diff(obj, changes)
    if not delta:
        return obj
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_by, obj.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="target.update", entity_type="target", entity_id=obj.id,
                       details={"changes": delta})
    return obj


async def delete_target(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, obj: Target) -> None:
    check_permission(cfg, scope, TargetDimension(obj.dimension), obj.value_id)
    await record_audit(db, user_id=scope.user_id, action="target.delete", entity_type="target", entity_id=obj.id,
                       details={"code": obj.code, "target_type": obj.target_type, "dimension": obj.dimension,
                                "target_value": obj.target_value, "currency": obj.currency, "fy_id": str(obj.fy_id),
                                "month": obj.month})
    await db.delete(obj)
    await db.flush()


async def save_plan(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, payload: PlanSave) -> int:
    """Applies the edited cells: create, revise (value and, when sent, remarks) or (value None) delete each
    month's target.
    All in the request's transaction, so one refused cell rejects the whole save. Returns cells changed."""
    if cfg.fy(payload.fy_id) is None:
        raise unprocessable("Unknown financial year.")
    if (payload.dimension == TargetDimension.CLASSIFICATION) != (payload.classification_id is not None):
        raise unprocessable("classification_id is required for classification targets, and only for them.")
    changed = 0
    for cell in payload.cells:
        current = await existing_target(db, payload.target_type, payload.fy_id, cell.month, payload.dimension, cell.value_id)
        if current is not None and payload.classification_id and current.classification_id != payload.classification_id:
            raise unprocessable("That value belongs to another classification.")
        if cell.target_value is None:
            if current is not None:
                await delete_target(db, cfg, scope, current)
                changed += 1
        elif current is None:
            await create_target(db, cfg, scope, target_type=payload.target_type, fy_id=payload.fy_id, month=cell.month,
                                dimension=payload.dimension,
                                value_id=cell.value_id, classification_id=payload.classification_id,
                                target_value=cell.target_value, currency=payload.currency, remarks=cell.remarks or None)
            changed += 1
        else:
            revision = {"target_value": cell.target_value} if current.target_value != cell.target_value else {}
            if "remarks" in cell.model_fields_set and (cell.remarks or None) != current.remarks:
                revision["remarks"] = cell.remarks or None
            if revision:
                await revise_target(db, cfg, scope, current, revision)
                changed += 1
    return changed


# --- Achievement ---------------------------------------------------------------------------


@dataclass
class _Won:
    si: Opportunity
    classes: dict[UUID, UUID]  # header classifications
    value_usd: float
    # Line-level classification value -> share of the booked value (SBU / Service Offering / Product, 2026-11-27).
    line_shares: dict[UUID, float]
    # Bookings under the target's measure (services/bookings.split); value_usd is narrowed to one period's part by
    # _WonCache.get.
    parts: tuple[bookings.Booking, ...] = ()
    l0x_usd: float = 0.0  # the L0-X part of value_usd (narrowed with it)


async def won_in(db: AsyncSession, cfg: ConfigSnapshot, period: Period, measure: Measure) -> list[_Won]:
    """Every Closed Won opportunity the measure books in the financial year `period` (sales: closed in it; revenue:
    revenue dated in it). Not scoped: a target is a management figure everyone reading it sees the same way."""
    won = cfg.stage_ids(StageType.WON)
    rows = list((await db.execute(
        select(Opportunity).where(Opportunity.sub_stage_id.in_(won), bookings.booked_condition(cfg, period, measure))
    )).scalars())
    classes: dict[UUID, dict[UUID, UUID]] = {r.id: {} for r in rows}
    if rows:
        for si_id, cls_id, value_id in await db.execute(
            select(OpportunityClassificationValue.opportunity_id, OpportunityClassificationValue.classification_id,
                   OpportunityClassificationValue.value_id).where(OpportunityClassificationValue.opportunity_id.in_(classes))
        ):
            classes[si_id][cls_id] = value_id
    ids = [r.id for r in rows]
    shares: dict[UUID, dict[UUID, float]] = {r.id: {} for r in rows}
    for cls in (c for c in cfg.classifications if cfg.is_line_level(c)):
        for opp_id, by_value in (await opp_lines.line_shares(db, ids, cls)).items():
            shares[opp_id].update(by_value)
    terms = await bookings.revenue_terms(db, ids) if measure == Measure.REVENUE else {}
    out = []
    for r in rows:
        value = float(r.estimated_value_usd or 0)
        slices = [(when, amount) for _line, when, amount in terms.get(r.id, [])]
        out.append(_Won(si=r, classes=classes[r.id], value_usd=value, line_shares=shares[r.id],
                        parts=bookings.split(cfg, measure, r.actual_close_date, value, slices,
                                             cfg.stage(r.sub_stage_id).funnel_code)))
    return out


def credit(cfg: ConfigSnapshot, dimension: TargetDimension, value_id: UUID, classification_id: UUID | None, won: _Won) -> float:
    """The share of a won opportunity's value that counts toward a target: 1 or 0, except line-level classifications,
    which take the share of the lines carrying that value."""
    si = won.si
    match dimension:
        case TargetDimension.GEOGRAPHY:
            return float(si.geography_id == value_id)
        case TargetDimension.REGION:
            return float(si.region_id == value_id)
        case TargetDimension.SALESPERSON:
            return float(si.owner_id == value_id)
        case TargetDimension.CLASSIFICATION:
            if classification_id is None:
                return 0.0
            cls = cfg.classification(classification_id)
            if cls is not None and cfg.is_line_level(cls):
                return won.line_shares.get(value_id, 0.0)
            return float(won.classes.get(classification_id) == value_id)
    return 0.0


def pct(achieved: float, target: float | None) -> float | None:
    return round(achieved / target * 100, 1) if target else None


class _WonCache:
    """Closed Won per financial year and measure, loaded once per request and cut into months in memory."""

    def __init__(self, db: AsyncSession, cfg: ConfigSnapshot):
        self.db, self.cfg, self.rows = db, cfg, {}

    async def get(self, fy_id: UUID, period: Period, measure: Measure) -> list[_Won]:
        key = (fy_id, measure)
        if key not in self.rows:
            fy = self.cfg.fy(fy_id)
            whole = Period(key=str(fy_id), label=fy.label, start=fy.start_date, end=fy.end_date) if fy else None
            self.rows[key] = await won_in(self.db, self.cfg, whole, measure) if whole else []
        out = []
        for w in self.rows[key]:  # each deal valued at what the measure books in the period
            value, code = bookings.in_window(w.parts, period.start, period.end)
            if code is not None:
                l0x = bookings.l0x_in_window(w.parts, period.start, period.end)
                out.append(replace(w, value_usd=value, l0x_usd=l0x))
        return out


def value_label(cfg: ConfigSnapshot, names: dict[UUID, str], dimension: TargetDimension, value_id: UUID) -> str:
    match dimension:
        case TargetDimension.GEOGRAPHY:
            return cfg.geographies[value_id].name if value_id in cfg.geographies else ""
        case TargetDimension.REGION:
            return cfg.regions[value_id].name if value_id in cfg.regions else ""
        case TargetDimension.SALESPERSON:
            return names.get(value_id, "")
        case TargetDimension.CLASSIFICATION:
            return cfg.values[value_id].name if value_id in cfg.values else ""


async def serialize(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, targets: list[Target]) -> list[TargetRead]:
    names = await user_names(db, [t.salesperson_id for t in targets])
    cls_names = {c.id: c.name for c in cfg.classifications}
    cache = _WonCache(db, cfg)
    out = []
    for t in targets:
        fy = cfg.fy(t.fy_id)
        period: Period | None = cfg.month_period(t.fy_id, t.month) if fy else None
        dimension = TargetDimension(t.dimension)
        credited = [(w, c) for w in (await cache.get(t.fy_id, period, Measure(t.target_type)) if period else [])
                    if (c := credit(cfg, dimension, t.value_id, t.classification_id, w)) > 0]
        hits = [w for w, _ in credited]
        achieved = sum(w.value_usd * c for w, c in credited)
        achieved_l0x = sum(w.l0x_usd * c for w, c in credited)
        target_usd = float(t.target_value)
        out.append(TargetRead.model_validate(t).model_copy(update={
            "fy_label": fy.label if fy else "", "period_label": period.label if period else "",
            "period_start": period.start if period else None, "period_end": period.end if period else None,
            "value_label": value_label(cfg, names, dimension, t.value_id),
            "classification_name": cls_names.get(t.classification_id, ""),
            "target_usd": target_usd, "achievement_usd": achieved, "achievement_l0x_usd": achieved_l0x,
            "achievement_pct": pct(achieved, target_usd),
            "variance_usd": achieved - target_usd, "won_count": len(hits),
            "can_edit": permission_error(cfg, scope, dimension, t.value_id) is None,
        }))
    return out


# --- Plan grid -------------------------------------------------------------------------------


@dataclass
class _Value:
    id: UUID
    label: str
    sub: str
    is_active: bool


async def _values(db: AsyncSession, cfg: ConfigSnapshot, dimension: TargetDimension, classification_id: UUID | None,
                  with_targets: set[UUID]) -> list[_Value]:
    """Active values of the dimension plus inactive ones that still have a target this year."""
    match dimension:
        case TargetDimension.GEOGRAPHY:
            return [_Value(g.id, g.name, "", g.is_active) for g in cfg.geographies.values() if g.is_active or g.id in with_targets]
        case TargetDimension.REGION:
            return [
                _Value(r.id, r.name, cfg.geographies[r.geography_id].name if r.geography_id in cfg.geographies else "", r.is_active)
                for r in cfg.regions.values() if r.is_active or r.id in with_targets
            ]
        case TargetDimension.CLASSIFICATION:
            return [_Value(v.id, v.name, "", v.is_active) for v in cfg.values.values()
                    if v.classification_id == classification_id and (v.is_active or v.id in with_targets)]
        case TargetDimension.SALESPERSON:
            # Sellers are the Sales Users of the sales organizations (no longer a fixed list of role codes).
            wanted = (User.user_type == UserType.SALES.value) & User.is_active.is_(True)
            if with_targets:
                wanted = wanted | User.id.in_(with_targets)
            people = (await db.execute(select(User.id, User.full_name, User.is_active).where(wanted))).tuples().all()
            managers = await manager_names(db, [uid for uid, _, _ in people])
            return [_Value(uid, name, managers.get(uid, ""), active) for uid, name, active in people]


async def plan(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, *, target_type: Measure, fy_id: UUID,
    dimension: TargetDimension, classification_id: UUID | None, search: str | None, page: PaginationParams,
) -> Page[PlanRow]:
    """One row per value of the dimension, with its twelve monthly targets of `target_type` and their achievement,
    the four quarters they sum to and the annual total. Values come from master data (not only those with targets)
    so planners can fill empty cells."""
    fy = cfg.fy(fy_id)
    if fy is None:
        raise unprocessable("Unknown financial year.")
    if dimension == TargetDimension.CLASSIFICATION and classification_id is None:
        raise unprocessable("classification_id is required for classification targets.")
    column = getattr(Target, COLUMN[dimension])
    stmt = select(Target).where(Target.target_type == target_type.value, Target.fy_id == fy_id, column.is_not(None))
    if classification_id:
        stmt = stmt.where(Target.classification_id == classification_id)
    targets = list((await db.execute(stmt)).scalars())
    by_cell = {(t.value_id, t.month): t for t in targets}
    values = await _values(db, cfg, dimension, classification_id, {t.value_id for t in targets})
    if search:
        term = search.casefold()
        values = [v for v in values if term in v.label.casefold() or term in v.sub.casefold()]
    values.sort(key=lambda v: (not v.is_active, v.label.casefold()))
    chunk = values[page.skip : page.skip + page.limit]

    cache = _WonCache(db, cfg)
    periods = fy_months(fy)
    rows = []
    for v in chunk:
        cells: list[PlanMonth] = []
        for m, period in enumerate(periods, start=1):
            credited = [(w, c) for w in await cache.get(fy_id, period, target_type)
                        if (c := credit(cfg, dimension, v.id, classification_id, w)) > 0]
            hits = [w for w, _ in credited]
            achieved = sum(w.value_usd * c for w, c in credited)
            achieved_l0x = sum(w.l0x_usd * c for w, c in credited)
            t = by_cell.get((v.id, m))
            target_usd = float(t.target_value) if t else None
            cells.append(PlanMonth(
                month=m, label=period.label, start=period.start, end=period.end,
                target_id=t.id if t else None, code=t.code if t else "",
                target_value=t.target_value if t else None, currency=t.currency if t else None,
                remarks=t.remarks if t else None, target_usd=target_usd, achievement_usd=achieved,
                achievement_l0x_usd=achieved_l0x, achievement_pct=pct(achieved, target_usd), won_count=len(hits),
            ))
        quarters = [_quarter(q, cells[3 * q - 3 : 3 * q]) for q in range(1, 5)]
        planned = [q.target_usd for q in quarters if q.target_usd is not None]
        annual_target = sum(planned) if planned else None
        annual_ach = sum(c.achievement_usd for c in cells)
        annual_l0x = sum(c.achievement_l0x_usd for c in cells)
        rows.append(PlanRow(
            value_id=v.id, label=v.label, sub=v.sub, is_active=v.is_active, months=cells, quarters=quarters,
            annual_target_usd=annual_target, annual_achievement_usd=annual_ach, annual_achievement_l0x_usd=annual_l0x,
            achievement_pct=pct(annual_ach, annual_target),
            can_edit=permission_error(cfg, scope, dimension, v.id) is None,
        ))
    return Page[PlanRow](items=rows, total=len(values), skip=page.skip, limit=page.limit)


def _quarter(quarter: int, months: list[PlanMonth]) -> PlanQuarter:
    """A quarter = the sum of its months: in the months' own currency when they share one, else in USD."""
    planned = [m for m in months if m.target_value is not None]
    achieved = sum(m.achievement_usd for m in months)
    l0x = sum(m.achievement_l0x_usd for m in months)
    won = sum(m.won_count for m in months)
    if not planned:
        return PlanQuarter(quarter=quarter, achievement_usd=achieved, achievement_l0x_usd=l0x, won_count=won)
    target_usd = sum(m.target_usd or 0 for m in planned)
    currencies = {m.currency for m in planned}
    if len(currencies) == 1:
        value, currency = sum(m.target_value or 0 for m in planned), currencies.pop()
    else:
        value, currency = target_usd, "USD"
    return PlanQuarter(quarter=quarter, target_value=value, currency=currency, target_usd=target_usd,
                       achievement_usd=achieved, achievement_l0x_usd=l0x, achievement_pct=pct(achieved, target_usd),
                       won_count=won)
