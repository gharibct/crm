"""Target achievement and planning permissions.

Achievement counts Closed Won deals whose closure date falls in the target's
financial year (per quarter), and open deals by expected close date, that match
*every* scope element the target specifies: org unit (the opportunity's assigned
unit, optionally including sub-units), salesperson (the primary owner) and each
dimension value. It is computed over all opportunities, not the caller's scope:
a target is a management figure, and everyone who can read the target sees the
same number."""

from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, descendant_ids
from app.models.opportunity import Opportunity
from app.models.org import OrgUnit
from app.models.target import Target, TargetDimensionValue
from app.schemas.enums import RoleCode, StageType
from app.schemas.target import Achievement
from app.services.opportunities import dimension_map
from app.services.reference import ConfigSnapshot, fy_quarters


@dataclass
class OppFacts:
    """The fields achievement needs, loaded once per request."""

    owner_id: UUID
    org_unit_id: UUID
    stage_type: str
    value_base: float
    probability: int
    expected_close_date: object
    closed_date: object
    dims: dict[UUID, UUID]


async def load_opp_facts(db: AsyncSession, cfg: ConfigSnapshot) -> list[OppFacts]:
    opps = list((await db.execute(select(Opportunity))).scalars())
    dims = await dimension_map(db, [o.id for o in opps])
    return [
        OppFacts(
            owner_id=o.owner_id,
            org_unit_id=o.org_unit_id,
            stage_type=cfg.stage(o.stage_id).stage_type,
            value_base=cfg.to_base(o.value, o.currency),
            probability=o.probability,
            expected_close_date=o.expected_close_date,
            closed_date=o.closed_date,
            dims=dims[o.id],
        )
        for o in opps
    ]


async def target_dimensions(db: AsyncSession, target_ids: list[UUID]) -> dict[UUID, dict[UUID, UUID]]:
    out: dict[UUID, dict[UUID, UUID]] = {i: {} for i in target_ids}
    if target_ids:
        rows = await db.execute(
            select(TargetDimensionValue.target_id, TargetDimensionValue.dimension_id, TargetDimensionValue.value_id)
            .where(TargetDimensionValue.target_id.in_(target_ids))
        )
        for target_id, dim_id, value_id in rows:
            out[target_id][dim_id] = value_id
    return out


def matches(target: Target, target_dims: dict[UUID, UUID], unit_ids: set[UUID] | None, opp: OppFacts) -> bool:
    if target.salesperson_id and opp.owner_id != target.salesperson_id:
        return False
    if unit_ids is not None and opp.org_unit_id not in unit_ids:
        return False
    return all(opp.dims.get(dim_id) == value_id for dim_id, value_id in target_dims.items())


def achievement(
    cfg: ConfigSnapshot,
    units: list[OrgUnit],
    target: Target,
    target_dims: dict[UUID, UUID],
    opps: list[OppFacts],
) -> Achievement:
    fy = cfg.fy(target.fy_id)
    quarters = fy_quarters(fy) if fy else []
    won, open_, weighted = [0.0] * 4, [0.0] * 4, [0.0] * 4
    unit_ids = None
    if target.org_unit_id:
        unit_ids = descendant_ids(units, {target.org_unit_id}) if target.include_sub_units else {target.org_unit_id}
    for opp in opps:
        if opp.stage_type == StageType.LOST.value or not matches(target, target_dims, unit_ids, opp):
            continue
        when = opp.closed_date if opp.stage_type == StageType.WON.value else opp.expected_close_date
        qi = next((i for i, q in enumerate(quarters) if when and q.start <= when <= q.end), None)
        if qi is None:
            continue
        if opp.stage_type == StageType.WON.value:
            won[qi] += opp.value_base
        else:
            open_[qi] += opp.value_base
            weighted[qi] += opp.value_base * opp.probability / 100
    total_won = sum(won)
    remaining = max(0.0, float(target.annual) - total_won)
    total_open = sum(open_)
    return Achievement(
        won_by_quarter=won,
        open_by_quarter=open_,
        weighted_by_quarter=weighted,
        won=total_won,
        open=total_open,
        weighted=sum(weighted),
        pct=(total_won / float(target.annual) * 100) if target.annual else 0,
        remaining=remaining,
        coverage=(total_open / remaining) if remaining > 0 else None,
    )


def plan_permission(cfg: ConfigSnapshot, scope: Scope, org_unit_id: UUID | None, salesperson_id: UUID | None) -> str | None:
    """None when the caller may plan a target with this scope, else the reason.
    Planning roles come from settings; a Sales Manager is limited to units they
    manage (sub-units included) or members of those units."""
    if scope.role is None or scope.role.value not in cfg.settings.planning_roles:
        return "Your role is not authorised for sales planning."
    if scope.role != RoleCode.SALES_MANAGER:
        return None
    if org_unit_id and org_unit_id in scope.managed_unit_ids:
        return None
    if not org_unit_id and salesperson_id and salesperson_id in scope.team_user_ids:
        return None
    return "Sales Managers can only plan targets for their own organizational units or their team members."


def require_plan_permission(cfg: ConfigSnapshot, scope: Scope, org_unit_id: UUID | None, salesperson_id: UUID | None) -> None:
    reason = plan_permission(cfg, scope, org_unit_id, salesperson_id)
    if reason:
        raise HTTPException(status.HTTP_403_FORBIDDEN, reason)


def check_quarters(annual: float, quarters: list[float]) -> None:
    if any(q < 0 for q in quarters):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Quarterly allocations cannot be negative.")
    if abs(sum(quarters) - annual) > 0.5:  # half a currency unit of rounding slack
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            {
                "code": "TARGET_ALLOCATION_MISMATCH",
                "message": f"Quarterly allocations ({sum(quarters):,.2f}) must equal the annual target ({annual:,.2f}).",
            },
        )


def scope_label(cfg: ConfigSnapshot, units: dict[UUID, str], people: dict[UUID, str], target: Target, dims: dict[UUID, UUID]) -> str:
    parts = []
    if target.org_unit_id:
        parts.append(units.get(target.org_unit_id, "?") + ("" if target.include_sub_units else " (unit only)"))
    if target.salesperson_id:
        parts.append(people.get(target.salesperson_id, "?"))
    for dim in cfg.dimensions:
        if dim.id in dims:
            value = cfg.values.get(dims[dim.id])
            parts.append(value.label if value else "?")
    return " + ".join(parts) if parts else "Entire company"
