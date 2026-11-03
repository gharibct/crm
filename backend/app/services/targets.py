"""Sales Targets & Allocation: single-dimension quarterly targets, their validation and
permissions, Target vs Achievement and the per-dimension plan grid (docs/REQUIREMENTS.md, Targets).

A target is for exactly one value of one dimension: a geography, a region, a salesperson or a
classification value. Targets of different dimensions are independent and never combined or
summed, there are no sales team targets, and each value has at most one target per quarter.

Achievement = Closed Won initiatives whose actual close date falls in the target's quarter and
whose owner / geography / region / classification value equals the target's value."""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope
from app.crud.audit import diff, record_audit
from app.models.initiative import InitiativeClassificationValue, SalesInitiative
from app.models.sales_structure import SalesTeamMember
from app.models.target import Target
from app.models.users import Role, User
from app.schemas.common import Page
from app.schemas.enums import RoleCode, StageType, TargetDimension
from app.schemas.target import PlanCell, PlanRow, PlanSave, TargetRead
from app.services.code_generator import generate_code
from app.services.reference import ConfigSnapshot, Period, check_currency, unprocessable, user_names

SELLER_ROLES = (RoleCode.SALESPERSON, RoleCode.SALES_MANAGER, RoleCode.SALES_HEAD)

# The column holding a target's value, per dimension.
COLUMN = {
    TargetDimension.GEOGRAPHY: "geography_id",
    TargetDimension.REGION: "region_id",
    TargetDimension.SALESPERSON: "salesperson_id",
    TargetDimension.CLASSIFICATION: "classification_value_id",
}


# --- Permissions and validation --------------------------------------------------------


def permission_error(cfg: ConfigSnapshot, scope: Scope, dimension: TargetDimension, value_id: UUID | None) -> str | None:
    """Why the caller may not plan this target, or None. Planners are the roles in Settings; a Sales
    Manager plans only salesperson targets of their teams' members."""
    if scope.role is None or scope.role.value not in cfg.settings.planning_roles:
        return "Your role cannot maintain sales targets."
    if scope.role == RoleCode.SALES_MANAGER and not (
        dimension == TargetDimension.SALESPERSON and value_id in scope.team_user_ids
    ):
        return "A Sales Manager can set targets only for their team members."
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


async def existing_target(db: AsyncSession, fy_id: UUID, quarter: int, dimension: TargetDimension, value_id: UUID) -> Target | None:
    column = getattr(Target, COLUMN[dimension])
    return (await db.execute(
        select(Target).where(Target.fy_id == fy_id, Target.quarter == quarter, column == value_id)
    )).scalar_one_or_none()


# --- Writes (shared by the single-target endpoints and the plan grid) --------------------


async def create_target(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, *, fy_id: UUID, quarter: int, dimension: TargetDimension,
    value_id: UUID, classification_id: UUID | None, target_value: float, currency: str, remarks: str | None,
) -> Target:
    check_permission(cfg, scope, dimension, value_id)
    if cfg.fy(fy_id) is None:
        raise unprocessable("Unknown financial year.")
    classification_id = await validate_value(db, cfg, dimension, value_id, classification_id)
    if await existing_target(db, fy_id, quarter, dimension, value_id):
        raise unprocessable("A target already exists for this value and quarter; revise it instead.", "TARGET_EXISTS")
    await check_currency(db, currency)
    now = datetime.now(UTC)
    obj = Target(
        id=uuid4(), code=await generate_code(db, "TARGET"), fy_id=fy_id, quarter=quarter, dimension=dimension.value,
        classification_id=classification_id, target_value=target_value, currency=currency, remarks=remarks,
        created_by=scope.user_id, updated_by=scope.user_id, created_at=now, updated_at=now,
    )
    setattr(obj, COLUMN[dimension], value_id)
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="target.create", entity_type="target", entity_id=obj.id,
                       details={"code": obj.code, "dimension": obj.dimension, "target_value": obj.target_value,
                                "currency": obj.currency})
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
                       details={"code": obj.code, "dimension": obj.dimension, "target_value": obj.target_value,
                                "currency": obj.currency, "fy_id": str(obj.fy_id), "quarter": obj.quarter})
    await db.delete(obj)
    await db.flush()


async def save_plan(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, payload: PlanSave) -> int:
    """Applies the edited cells: create, revise (value and, when sent, remarks) or (value None) delete each
    quarter's target.
    All in the request's transaction, so one refused cell rejects the whole save. Returns cells changed."""
    if cfg.fy(payload.fy_id) is None:
        raise unprocessable("Unknown financial year.")
    if (payload.dimension == TargetDimension.CLASSIFICATION) != (payload.classification_id is not None):
        raise unprocessable("classification_id is required for classification targets, and only for them.")
    changed = 0
    for cell in payload.cells:
        current = await existing_target(db, payload.fy_id, cell.quarter, payload.dimension, cell.value_id)
        if current is not None and payload.classification_id and current.classification_id != payload.classification_id:
            raise unprocessable("That value belongs to another classification.")
        if cell.target_value is None:
            if current is not None:
                await delete_target(db, cfg, scope, current)
                changed += 1
        elif current is None:
            await create_target(db, cfg, scope, fy_id=payload.fy_id, quarter=cell.quarter, dimension=payload.dimension,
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
    si: SalesInitiative
    classes: dict[UUID, UUID]
    value_usd: float


async def won_in(db: AsyncSession, cfg: ConfigSnapshot, start, end) -> list[_Won]:
    """Every Closed Won initiative closed in [start, end] (not scoped: a target is a
    management figure everyone reading it sees the same way)."""
    won = cfg.stage_ids(StageType.WON)
    rows = list((await db.execute(
        select(SalesInitiative).where(SalesInitiative.sub_stage_id.in_(won), SalesInitiative.actual_close_date.between(start, end))
    )).scalars())
    classes: dict[UUID, dict[UUID, UUID]] = {r.id: {} for r in rows}
    if rows:
        for si_id, cls_id, value_id in await db.execute(
            select(InitiativeClassificationValue.initiative_id, InitiativeClassificationValue.classification_id,
                   InitiativeClassificationValue.value_id).where(InitiativeClassificationValue.initiative_id.in_(classes))
        ):
            classes[si_id][cls_id] = value_id
    return [_Won(si=r, classes=classes[r.id], value_usd=cfg.to_usd(r.estimated_value, r.currency)) for r in rows]


def matches(dimension: TargetDimension, value_id: UUID, classification_id: UUID | None, won: _Won) -> bool:
    si = won.si
    match dimension:
        case TargetDimension.GEOGRAPHY:
            return si.geography_id == value_id
        case TargetDimension.REGION:
            return si.region_id == value_id
        case TargetDimension.SALESPERSON:
            return si.owner_id == value_id
        case TargetDimension.CLASSIFICATION:
            return classification_id is not None and won.classes.get(classification_id) == value_id


def pct(achieved: float, target: float | None) -> float | None:
    return round(achieved / target * 100, 1) if target else None


class _WonCache:
    """Closed Won per (fy, quarter), loaded once per request."""

    def __init__(self, db: AsyncSession, cfg: ConfigSnapshot):
        self.db, self.cfg, self.rows = db, cfg, {}

    async def get(self, fy_id: UUID, quarter: int) -> list[_Won]:
        key = (fy_id, quarter)
        if key not in self.rows:
            period = self.cfg.quarter_period(fy_id, quarter)
            self.rows[key] = await won_in(self.db, self.cfg, period.start, period.end)
        return self.rows[key]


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
        period: Period | None = cfg.quarter_period(t.fy_id, t.quarter) if fy else None
        dimension = TargetDimension(t.dimension)
        hits = [w for w in (await cache.get(t.fy_id, t.quarter) if fy else [])
                if matches(dimension, t.value_id, t.classification_id, w)]
        achieved = sum(w.value_usd for w in hits)
        target_usd = cfg.to_usd(t.target_value, t.currency)
        out.append(TargetRead.model_validate(t).model_copy(update={
            "fy_label": fy.label if fy else "", "period_label": period.label if period else "",
            "period_start": period.start if period else None, "period_end": period.end if period else None,
            "value_label": value_label(cfg, names, dimension, t.value_id),
            "classification_name": cls_names.get(t.classification_id, ""),
            "target_usd": target_usd, "achievement_usd": achieved, "achievement_pct": pct(achieved, target_usd),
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
            wanted = Role.code.in_([r.value for r in SELLER_ROLES]) & User.is_active.is_(True)
            if with_targets:
                wanted = wanted | User.id.in_(with_targets)
            sellers = select(User.id, User.full_name, User.is_active).join(Role, Role.id == User.role_id).where(wanted)
            people = (await db.execute(sellers)).tuples().all()
            teams: dict[UUID, list[str]] = {}
            for user_id, team_id in (await db.execute(select(SalesTeamMember.user_id, SalesTeamMember.team_id))).tuples():
                if team_id in cfg.teams:
                    teams.setdefault(user_id, []).append(cfg.teams[team_id].name)
            return [_Value(uid, name, ", ".join(sorted(teams.get(uid, []))), active) for uid, name, active in people]


async def plan(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, *, fy_id: UUID, dimension: TargetDimension,
    classification_id: UUID | None, search: str | None, page: PaginationParams,
) -> Page[PlanRow]:
    """One row per value of the dimension, with its four quarter targets and bookings. Values come from
    master data (not only those with targets) so planners can fill empty cells."""
    if cfg.fy(fy_id) is None:
        raise unprocessable("Unknown financial year.")
    if dimension == TargetDimension.CLASSIFICATION and classification_id is None:
        raise unprocessable("classification_id is required for classification targets.")
    column = getattr(Target, COLUMN[dimension])
    stmt = select(Target).where(Target.fy_id == fy_id, column.is_not(None))
    if classification_id:
        stmt = stmt.where(Target.classification_id == classification_id)
    targets = list((await db.execute(stmt)).scalars())
    by_cell = {(t.value_id, t.quarter): t for t in targets}
    values = await _values(db, cfg, dimension, classification_id, {t.value_id for t in targets})
    if search:
        term = search.casefold()
        values = [v for v in values if term in v.label.casefold() or term in v.sub.casefold()]
    values.sort(key=lambda v: (not v.is_active, v.label.casefold()))
    chunk = values[page.skip : page.skip + page.limit]

    cache = _WonCache(db, cfg)
    rows = []
    for v in chunk:
        cells, annual_target, annual_ach = [], None, 0.0
        for q in range(1, 5):
            hits = [w for w in await cache.get(fy_id, q) if matches(dimension, v.id, classification_id, w)]
            achieved = sum(w.value_usd for w in hits)
            t = by_cell.get((v.id, q))
            target_usd = cfg.to_usd(t.target_value, t.currency) if t else None
            if target_usd is not None:
                annual_target = (annual_target or 0) + target_usd
            annual_ach += achieved
            cells.append(PlanCell(
                quarter=q, target_id=t.id if t else None, code=t.code if t else "",
                target_value=t.target_value if t else None, currency=t.currency if t else None,
                remarks=t.remarks if t else None, target_usd=target_usd, achievement_usd=achieved,
                achievement_pct=pct(achieved, target_usd), won_count=len(hits),
            ))
        rows.append(PlanRow(
            value_id=v.id, label=v.label, sub=v.sub, is_active=v.is_active, quarters=cells,
            annual_target_usd=annual_target, annual_achievement_usd=annual_ach,
            achievement_pct=pct(annual_ach, annual_target),
            can_edit=permission_error(cfg, scope, dimension, v.id) is None,
        ))
    return Page[PlanRow](items=rows, total=len(values), skip=page.skip, limit=page.limit)
