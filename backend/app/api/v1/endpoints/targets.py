"""Sales Targets & Allocation: single-dimension monthly targets (geography, region, salesperson or a
classification value), the per-dimension plan grid, revision with audit and Target vs Achievement.
Everyone signed in may read targets; target.plan / target.plan_all maintain them (services/targets.py)."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope, get_scope, pagination_params
from app.core.db import get_db
from app.models.target import Target
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import Measure, TargetDimension
from app.schemas.target import PlanRow, PlanSave, TargetCreate, TargetRead, TargetUpdate
from app.services import attachments as attachment_svc
from app.services import targets as svc
from app.services.reference import load_config

router = APIRouter(prefix="/targets", tags=["Sales Targets"])


async def _get(db: AsyncSession, target_id: UUID) -> Target:
    obj = await db.get(Target, target_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Target not found")
    return obj


async def _load(db: AsyncSession, _user: User, target_id: UUID) -> Target:
    return await _get(db, target_id)


# Targets are readable by everyone; registering the loader gives them attachments
# and the per-record history route (endpoints/history.py).
attachment_svc.register_target("target", attachment_svc.AttachmentTarget(load=_load))


@router.get("", response_model=list[TargetRead])
async def list_targets(
    fy_id: UUID | None = Query(default=None),
    quarter: int | None = Query(default=None, ge=1, le=4, description="The three months of that FY quarter."),
    month: int | None = Query(default=None, ge=1, le=12, description="FY month, 1 = the FY's first month."),
    dimension: TargetDimension | None = Query(default=None),
    value_id: UUID | None = Query(default=None, description="With `dimension`: that value's targets."),
    classification_id: UUID | None = Query(default=None),
    target_type: Measure | None = Query(default=None, description="sales or revenue targets only."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Every matching target with its own achievement. Targets of different dimensions or types are independent
    and never summed."""
    stmt = select(Target)
    if target_type is not None:
        stmt = stmt.where(Target.target_type == target_type.value)
    for column, value in ((Target.fy_id, fy_id), (Target.month, month), (Target.classification_id, classification_id)):
        if value is not None:
            stmt = stmt.where(column == value)
    if quarter is not None:
        stmt = stmt.where(Target.month.between(3 * quarter - 2, 3 * quarter))
    if dimension is not None:
        stmt = stmt.where(Target.dimension == dimension.value)
        if value_id is not None:
            stmt = stmt.where(getattr(Target, svc.COLUMN[dimension]) == value_id)
    rows = list((await db.execute(stmt.order_by(Target.month, Target.code))).scalars())
    return await svc.serialize(db, await load_config(db), scope, rows)


@router.get("/plan", response_model=Page[PlanRow])
async def target_plan(
    fy_id: UUID,
    dimension: TargetDimension,
    target_type: Measure = Query(default=Measure.REVENUE, description="sales or revenue targets."),
    classification_id: UUID | None = Query(default=None, description="Required for classification targets."),
    search: str | None = Query(default=None, description="Matches the value's name (and its geography / team)."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """The plan grid: every value of one dimension with its twelve monthly targets of one type, the quarters they
    sum to, achievement under that type's measure and annual totals."""
    return await svc.plan(db, await load_config(db), scope, target_type=target_type, fy_id=fy_id, dimension=dimension,
                          classification_id=classification_id, search=search, page=pagination)


@router.put("/plan")
async def save_target_plan(payload: PlanSave, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> dict:
    """Creates, revises or (value null) deletes the edited cells' targets, all or nothing."""
    return {"changed": await svc.save_plan(db, await load_config(db), scope, payload)}


@router.get("/{target_id}", response_model=TargetRead)
async def get_target(target_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await svc.serialize(db, await load_config(db), scope, [await _get(db, target_id)]))[0]


@router.post("", response_model=TargetRead, status_code=status.HTTP_201_CREATED)
async def create_target(payload: TargetCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    obj = await svc.create_target(db, cfg, scope, **payload.model_dump())
    return (await svc.serialize(db, cfg, scope, [obj]))[0]


@router.patch("/{target_id}", response_model=TargetRead)
async def update_target(target_id: UUID, payload: TargetUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    obj = await svc.revise_target(db, cfg, scope, await _get(db, target_id), payload.model_dump(exclude_unset=True))
    return (await svc.serialize(db, cfg, scope, [obj]))[0]


@router.delete("/{target_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_target(target_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    cfg = await load_config(db)
    await svc.delete_target(db, cfg, scope, await _get(db, target_id))
