"""Sales Business Planning: targets with achievement. Readable by everyone;
written by the planning roles in settings, within their planning scope."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, get_scope
from app.core.db import get_db
from app.crud.audit import record_audit
from app.models.org import OrgUnit
from app.models.target import Target, TargetDimensionValue
from app.models.users import User
from app.schemas.enums import TargetStatus
from app.schemas.target import TargetCreate, TargetRead, TargetUpdate
from app.services import targets as svc
from app.services.opportunities import check_dimensions
from app.services.reference import ConfigSnapshot, all_units, load_config, user_names

router = APIRouter(prefix="/targets", tags=["Planning"])


async def _reads(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, targets: list[Target]) -> list[TargetRead]:
    units = await all_units(db)
    unit_names = {u.id: u.name for u in units}
    dims = await svc.target_dimensions(db, [t.id for t in targets])
    facts = await svc.load_opp_facts(db, cfg) if targets else []
    people = await user_names(db, [t.salesperson_id for t in targets] + [t.created_by for t in targets])
    out = []
    for t in targets:
        out.append(
            TargetRead(
                id=t.id, name=t.name, fy_id=t.fy_id, status=TargetStatus(t.status), annual=t.annual,
                quarters=[t.q1, t.q2, t.q3, t.q4], org_unit_id=t.org_unit_id, include_sub_units=t.include_sub_units,
                salesperson_id=t.salesperson_id, dimensions=dims[t.id], notes=t.notes,
                scope_label=svc.scope_label(cfg, unit_names, people, t, dims[t.id]),
                created_by=t.created_by, created_by_name=people.get(t.created_by, ""),
                created_at=t.created_at, updated_at=t.updated_at,
                achievement=svc.achievement(cfg, units, t, dims[t.id], facts),
                can_edit=svc.plan_permission(cfg, scope, t.org_unit_id, t.salesperson_id) is None,
            )
        )
    return out


async def _get(db: AsyncSession, target_id: UUID) -> Target:
    obj = await db.get(Target, target_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Target not found")
    return obj


async def _check_refs(db: AsyncSession, cfg: ConfigSnapshot, fy_id: UUID, org_unit_id: UUID | None, salesperson_id: UUID | None) -> None:
    if cfg.fy(fy_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown financial year.")
    if org_unit_id and await db.get(OrgUnit, org_unit_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown organizational unit.")
    if salesperson_id and await db.get(User, salesperson_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown salesperson.")


async def _set_dimensions(db: AsyncSession, target_id: UUID, dims: dict[UUID, UUID]) -> None:
    await db.execute(delete(TargetDimensionValue).where(TargetDimensionValue.target_id == target_id))
    for dim_id, value_id in dims.items():
        db.add(TargetDimensionValue(id=uuid4(), target_id=target_id, dimension_id=dim_id, value_id=value_id))
    await db.flush()


@router.get("", response_model=list[TargetRead])
async def list_targets(
    fy_id: UUID | None = Query(default=None),
    status_: TargetStatus | None = Query(default=None, alias="status"),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """All targets of a financial year (a year has tens of targets, not thousands,
    so no paging); achievement is included."""
    cfg = await load_config(db)
    conditions = []
    if fy_id:
        conditions.append(Target.fy_id == fy_id)
    if status_:
        conditions.append(Target.status == status_.value)
    rows = list((await db.execute(select(Target).where(*conditions).order_by(Target.name))).scalars())
    return await _reads(db, cfg, scope, rows)


@router.get("/{target_id}", response_model=TargetRead)
async def get_target(target_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    return (await _reads(db, cfg, scope, [await _get(db, target_id)]))[0]


@router.post("", response_model=TargetRead, status_code=status.HTTP_201_CREATED)
async def create_target(payload: TargetCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    svc.require_plan_permission(cfg, scope, payload.org_unit_id, payload.salesperson_id)
    await _check_refs(db, cfg, payload.fy_id, payload.org_unit_id, payload.salesperson_id)
    svc.check_quarters(payload.annual, payload.quarters)
    dims = check_dimensions(cfg, payload.dimensions, enforce_mandatory=False)
    now = datetime.now(UTC)
    q1, q2, q3, q4 = payload.quarters
    obj = Target(
        id=uuid4(), name=payload.name.strip(), fy_id=payload.fy_id, status=payload.status.value, annual=payload.annual,
        q1=q1, q2=q2, q3=q3, q4=q4, org_unit_id=payload.org_unit_id, include_sub_units=payload.include_sub_units,
        salesperson_id=payload.salesperson_id, notes=payload.notes, created_by=scope.user_id, created_at=now,
        updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await _set_dimensions(db, obj.id, dims)
    await record_audit(db, user_id=scope.user_id, action="target.create", entity_type="target", entity_id=obj.id)
    return (await _reads(db, cfg, scope, [obj]))[0]


@router.patch("/{target_id}", response_model=TargetRead)
async def update_target(
    target_id: UUID, payload: TargetUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    obj = await _get(db, target_id)
    # Both the current and the new scope must be within the caller's planning responsibility.
    svc.require_plan_permission(cfg, scope, obj.org_unit_id, obj.salesperson_id)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "fy_id", "status", "annual", "quarters", "include_sub_units", "dimensions"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    org_unit_id = changes["org_unit_id"] if "org_unit_id" in changes else obj.org_unit_id
    salesperson_id = changes["salesperson_id"] if "salesperson_id" in changes else obj.salesperson_id
    svc.require_plan_permission(cfg, scope, org_unit_id, salesperson_id)
    await _check_refs(db, cfg, changes.get("fy_id", obj.fy_id), org_unit_id, salesperson_id)
    annual = changes.get("annual", obj.annual)
    quarters = changes.get("quarters", [obj.q1, obj.q2, obj.q3, obj.q4])
    svc.check_quarters(annual, quarters)
    if "dimensions" in changes:
        existing = (await svc.target_dimensions(db, [obj.id]))[obj.id]
        await _set_dimensions(db, obj.id, check_dimensions(cfg, changes.pop("dimensions"), existing, enforce_mandatory=False))
    if "quarters" in changes:
        obj.q1, obj.q2, obj.q3, obj.q4 = changes.pop("quarters")
    if "status" in changes:
        changes["status"] = changes["status"].value
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="target.update", entity_type="target", entity_id=obj.id,
        details={"fields": sorted(payload.model_dump(exclude_unset=True))},
    )
    return (await _reads(db, cfg, scope, [obj]))[0]


@router.delete("/{target_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_target(target_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    cfg = await load_config(db)
    obj = await _get(db, target_id)
    svc.require_plan_permission(cfg, scope, obj.org_unit_id, obj.salesperson_id)
    await record_audit(
        db, user_id=scope.user_id, action="target.delete", entity_type="target", entity_id=obj.id,
        details={"name": obj.name},
    )
    await db.delete(obj)
    await db.flush()
