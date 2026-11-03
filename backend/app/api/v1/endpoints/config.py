"""Configuration: one read bundle for every signed-in user, Administrator-only
writes. Configuration rows are deactivated, never deleted, so the records that
reference them keep their history."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_role
from app.core.db import get_db
from app.crud.audit import record_audit
from app.models.config import Currency, Dimension, DimensionValue, FinancialYear, LookupValue, Stage
from app.models.users import User
from app.schemas.config import (
    ConfigBundle,
    CurrencyCreate,
    CurrencyRead,
    CurrencyUpdate,
    DimensionCreate,
    DimensionRead,
    DimensionUpdate,
    DimensionValueCreate,
    DimensionValueRead,
    DimensionValueUpdate,
    FinancialYearCreate,
    FinancialYearRead,
    FinancialYearUpdate,
    LookupCreate,
    LookupRead,
    LookupUpdate,
    ReorderRequest,
    SettingsRead,
    SettingsUpdate,
    StageCreate,
    StageRead,
    StageUpdate,
)
from app.schemas.enums import RoleCode, StageType
from app.services.reference import get_settings

router = APIRouter(prefix="/config", tags=["Configuration"])

_admin_only = [Depends(require_role(RoleCode.ADMIN))]


def _conflict(message: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, message)


def _not_found(what: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found")


def _apply(obj, changes: dict, required: tuple[str, ...]) -> None:
    for name in required:  # NOT NULL columns: null means "no change"
        if changes.get(name) is None:
            changes.pop(name, None)
    for name, value in changes.items():
        setattr(obj, name, value)


async def _audit(db: AsyncSession, user: User, action: str, entity_type: str, entity_id: UUID, **details) -> None:
    await record_audit(
        db, user_id=user.id, action=action, entity_type=entity_type, entity_id=entity_id, details=details or None
    )


async def _dimensions(db: AsyncSession) -> list[DimensionRead]:
    dims = list((await db.execute(select(Dimension).order_by(Dimension.sort_order))).scalars())
    values = list((await db.execute(select(DimensionValue).order_by(DimensionValue.sort_order))).scalars())
    out = []
    for d in dims:
        read = DimensionRead.model_validate(d)
        read.values = [DimensionValueRead.model_validate(v) for v in values if v.dimension_id == d.id]
        out.append(read)
    return out


@router.get("", response_model=ConfigBundle)
async def get_config(db: AsyncSession = Depends(get_db)):
    return ConfigBundle(
        settings=SettingsRead.model_validate(await get_settings(db)),
        currencies=list((await db.execute(select(Currency).order_by(Currency.code))).scalars()),
        financial_years=list((await db.execute(select(FinancialYear).order_by(FinancialYear.start_date))).scalars()),
        stages=list((await db.execute(select(Stage).order_by(Stage.sort_order))).scalars()),
        lookups=list(
            (await db.execute(select(LookupValue).order_by(LookupValue.category, LookupValue.sort_order))).scalars()
        ),
        dimensions=await _dimensions(db),
    )


# --- Settings -----------------------------------------------------------


@router.put("/settings", response_model=SettingsRead, dependencies=_admin_only)
async def update_settings(
    payload: SettingsUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    row = await get_settings(db)
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("base_currency") and await db.scalar(
        select(Currency.id).where(Currency.code == changes["base_currency"])
    ) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Base currency must be a configured currency.")
    if changes.get("close_date_required_from_stage_id") and await db.get(
        Stage, changes["close_date_required_from_stage_id"]
    ) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown stage.")
    if changes.get("current_fy_id") and await db.get(FinancialYear, changes["current_fy_id"]) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown financial year.")
    _apply(row, changes, ("company_name", "base_currency"))
    row.updated_at = datetime.now(UTC)
    await db.flush()
    await _audit(db, current_user, "settings.update", "settings", row.id, fields=sorted(changes))
    return row


# --- Currencies ---------------------------------------------------------


@router.post("/currencies", response_model=CurrencyRead, status_code=201, dependencies=_admin_only)
async def create_currency(
    payload: CurrencyCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await db.scalar(select(Currency.id).where(Currency.code == payload.code)):
        raise _conflict("That currency already exists.")
    obj = Currency(id=uuid4(), **payload.model_dump())
    db.add(obj)
    await db.flush()
    await _audit(db, current_user, "currency.create", "currency", obj.id, code=obj.code)
    return obj


@router.patch("/currencies/{currency_id}", response_model=CurrencyRead, dependencies=_admin_only)
async def update_currency(
    currency_id: UUID,
    payload: CurrencyUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(Currency, currency_id)
    if obj is None:
        raise _not_found("Currency")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("is_active") is False and obj.code == (await get_settings(db)).base_currency:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The base currency cannot be deactivated.")
    _apply(obj, changes, ("symbol", "rate_to_base", "is_active"))
    await db.flush()
    await _audit(db, current_user, "currency.update", "currency", obj.id, fields=sorted(changes))
    return obj


# --- Financial years ----------------------------------------------------


def _check_fy_dates(start, end) -> None:
    if end <= start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The end date must be after the start date.")


@router.post("/financial-years", response_model=FinancialYearRead, status_code=201, dependencies=_admin_only)
async def create_financial_year(
    payload: FinancialYearCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    _check_fy_dates(payload.start_date, payload.end_date)
    if await db.scalar(select(FinancialYear.id).where(func.lower(FinancialYear.label) == payload.label.lower())):
        raise _conflict("A financial year with that label already exists.")
    obj = FinancialYear(id=uuid4(), **payload.model_dump())
    db.add(obj)
    await db.flush()
    await _audit(db, current_user, "financial_year.create", "financial_year", obj.id, label=obj.label)
    return obj


@router.patch("/financial-years/{fy_id}", response_model=FinancialYearRead, dependencies=_admin_only)
async def update_financial_year(
    fy_id: UUID,
    payload: FinancialYearUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(FinancialYear, fy_id)
    if obj is None:
        raise _not_found("Financial year")
    changes = payload.model_dump(exclude_unset=True)
    _apply(obj, changes, ("label", "start_date", "end_date", "is_active"))
    _check_fy_dates(obj.start_date, obj.end_date)
    await db.flush()
    await _audit(db, current_user, "financial_year.update", "financial_year", obj.id, fields=sorted(changes))
    return obj


# --- Stages -------------------------------------------------------------


@router.post("/stages", response_model=StageRead, status_code=201, dependencies=_admin_only)
async def create_stage(
    payload: StageCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    # New open stages go after the last open stage, before Closed Won / Lost.
    stages = list((await db.execute(select(Stage).order_by(Stage.sort_order))).scalars())
    last_open = max((s.sort_order for s in stages if s.stage_type == StageType.OPEN.value), default=0)
    for s in stages:
        if s.sort_order > last_open:
            s.sort_order += 1
    obj = Stage(
        id=uuid4(), name=payload.name, probability=payload.probability, color=payload.color,
        sort_order=last_open + 1, stage_type=StageType.OPEN.value, is_active=True,
    )
    db.add(obj)
    await db.flush()
    await _audit(db, current_user, "stage.create", "stage", obj.id, name=obj.name)
    return obj


@router.patch("/stages/{stage_id}", response_model=StageRead, dependencies=_admin_only)
async def update_stage(
    stage_id: UUID,
    payload: StageUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(Stage, stage_id)
    if obj is None:
        raise _not_found("Stage")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("is_active") is False and obj.stage_type != StageType.OPEN.value:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Closed Won and Closed Lost cannot be deactivated.")
    _apply(obj, changes, ("name", "probability", "color", "is_active"))
    await db.flush()
    await _audit(db, current_user, "stage.update", "stage", obj.id, fields=sorted(changes))
    return obj


@router.put("/stages/order", response_model=list[StageRead], dependencies=_admin_only)
async def reorder_stages(
    payload: ReorderRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    """Reorders open stages; Closed Won / Lost always stay last."""
    stages = {s.id: s for s in (await db.execute(select(Stage))).scalars()}
    open_ids = {i for i, s in stages.items() if s.stage_type == StageType.OPEN.value}
    if set(payload.ids) != open_ids or len(payload.ids) != len(open_ids):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send every open stage exactly once.")
    for position, stage_id in enumerate(payload.ids, start=1):
        stages[stage_id].sort_order = position
    closed = sorted((s for s in stages.values() if s.id not in open_ids), key=lambda s: s.sort_order)
    for offset, stage in enumerate(closed, start=len(payload.ids) + 1):
        stage.sort_order = offset
    await db.flush()
    await _audit(db, current_user, "stage.reorder", "stage", payload.ids[0])
    return sorted(stages.values(), key=lambda s: s.sort_order)


# --- Lookups ------------------------------------------------------------


@router.post("/lookups", response_model=LookupRead, status_code=201, dependencies=_admin_only)
async def create_lookup(
    payload: LookupCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    same = select(LookupValue).where(LookupValue.category == payload.category.value)
    rows = list((await db.execute(same)).scalars())
    if any(r.label.lower() == payload.label.strip().lower() for r in rows):
        raise _conflict("That value already exists.")
    obj = LookupValue(
        id=uuid4(), category=payload.category.value, label=payload.label.strip(),
        sort_order=max((r.sort_order for r in rows), default=0) + 1, is_active=True,
    )
    db.add(obj)
    await db.flush()
    await _audit(db, current_user, "lookup.create", "lookup", obj.id, category=obj.category, label=obj.label)
    return obj


@router.patch("/lookups/{lookup_id}", response_model=LookupRead, dependencies=_admin_only)
async def update_lookup(
    lookup_id: UUID,
    payload: LookupUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(LookupValue, lookup_id)
    if obj is None:
        raise _not_found("Value")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("label"):
        changes["label"] = changes["label"].strip()
        clash = await db.scalar(
            select(LookupValue.id).where(
                LookupValue.category == obj.category,
                func.lower(LookupValue.label) == changes["label"].lower(),
                LookupValue.id != obj.id,
            )
        )
        if clash:
            raise _conflict("That value already exists.")
    _apply(obj, changes, ("label", "is_active"))
    await db.flush()
    await _audit(db, current_user, "lookup.update", "lookup", obj.id, fields=sorted(changes))
    return obj


# --- Dimensions ---------------------------------------------------------


async def _dimension_read(db: AsyncSession, dim: Dimension) -> DimensionRead:
    read = DimensionRead.model_validate(dim)
    read.values = [
        DimensionValueRead.model_validate(v)
        for v in (
            await db.execute(
                select(DimensionValue).where(DimensionValue.dimension_id == dim.id).order_by(DimensionValue.sort_order)
            )
        ).scalars()
    ]
    return read


@router.post("/dimensions", response_model=DimensionRead, status_code=201, dependencies=_admin_only)
async def create_dimension(
    payload: DimensionCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    name = payload.name.strip()
    if await db.scalar(select(Dimension.id).where(func.lower(Dimension.name) == name.lower())):
        raise _conflict("A dimension with that name already exists.")
    labels = [v.strip() for v in payload.values if v.strip()]
    if len({v.lower() for v in labels}) != len(labels):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Values must be unique.")
    order = (await db.scalar(select(func.max(Dimension.sort_order)))) or 0
    dim = Dimension(
        id=uuid4(), name=name, description=payload.description, sort_order=order + 1, is_active=True,
        is_mandatory=payload.is_mandatory,
    )
    db.add(dim)
    await db.flush()
    for i, label in enumerate(labels, start=1):
        db.add(DimensionValue(id=uuid4(), dimension_id=dim.id, label=label, sort_order=i, is_active=True))
    await db.flush()
    await _audit(db, current_user, "dimension.create", "dimension", dim.id, name=dim.name)
    return await _dimension_read(db, dim)


@router.patch("/dimensions/{dimension_id}", response_model=DimensionRead, dependencies=_admin_only)
async def update_dimension(
    dimension_id: UUID,
    payload: DimensionUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    dim = await db.get(Dimension, dimension_id)
    if dim is None:
        raise _not_found("Dimension")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("name"):
        changes["name"] = changes["name"].strip()
        if await db.scalar(
            select(Dimension.id).where(func.lower(Dimension.name) == changes["name"].lower(), Dimension.id != dim.id)
        ):
            raise _conflict("A dimension with that name already exists.")
    _apply(dim, changes, ("name", "is_active", "is_mandatory"))
    await db.flush()
    await _audit(db, current_user, "dimension.update", "dimension", dim.id, fields=sorted(changes))
    return await _dimension_read(db, dim)


@router.put("/dimensions/order", response_model=list[DimensionRead], dependencies=_admin_only)
async def reorder_dimensions(
    payload: ReorderRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    dims = {d.id: d for d in (await db.execute(select(Dimension))).scalars()}
    if set(payload.ids) != set(dims) or len(payload.ids) != len(dims):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send every dimension exactly once.")
    for position, dim_id in enumerate(payload.ids, start=1):
        dims[dim_id].sort_order = position
    await db.flush()
    await _audit(db, current_user, "dimension.reorder", "dimension", payload.ids[0])
    return await _dimensions(db)


@router.post(
    "/dimensions/{dimension_id}/values", response_model=DimensionValueRead, status_code=201, dependencies=_admin_only
)
async def create_dimension_value(
    dimension_id: UUID,
    payload: DimensionValueCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if await db.get(Dimension, dimension_id) is None:
        raise _not_found("Dimension")
    rows = list((await db.execute(select(DimensionValue).where(DimensionValue.dimension_id == dimension_id))).scalars())
    label = payload.label.strip()
    if any(r.label.lower() == label.lower() for r in rows):
        raise _conflict("That value already exists.")
    obj = DimensionValue(
        id=uuid4(), dimension_id=dimension_id, label=label,
        sort_order=max((r.sort_order for r in rows), default=0) + 1, is_active=True,
    )
    db.add(obj)
    await db.flush()
    await _audit(db, current_user, "dimension_value.create", "dimension_value", obj.id, label=label)
    return obj


@router.patch(
    "/dimensions/{dimension_id}/values/{value_id}", response_model=DimensionValueRead, dependencies=_admin_only
)
async def update_dimension_value(
    dimension_id: UUID,
    value_id: UUID,
    payload: DimensionValueUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(DimensionValue, value_id)
    if obj is None or obj.dimension_id != dimension_id:
        raise _not_found("Value")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("label"):
        changes["label"] = changes["label"].strip()
        if await db.scalar(
            select(DimensionValue.id).where(
                DimensionValue.dimension_id == dimension_id,
                func.lower(DimensionValue.label) == changes["label"].lower(),
                DimensionValue.id != obj.id,
            )
        ):
            raise _conflict("That value already exists.")
    _apply(obj, changes, ("label", "is_active"))
    await db.flush()
    await _audit(db, current_user, "dimension_value.update", "dimension_value", obj.id, fields=sorted(changes))
    return obj


@router.put(
    "/dimensions/{dimension_id}/values/order", response_model=list[DimensionValueRead], dependencies=_admin_only
)
async def reorder_dimension_values(
    dimension_id: UUID,
    payload: ReorderRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    values = {
        v.id: v
        for v in (await db.execute(select(DimensionValue).where(DimensionValue.dimension_id == dimension_id))).scalars()
    }
    if set(payload.ids) != set(values) or len(payload.ids) != len(values):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send every value of the dimension exactly once.")
    for position, value_id in enumerate(payload.ids, start=1):
        values[value_id].sort_order = position
    await db.flush()
    await _audit(db, current_user, "dimension_value.reorder", "dimension", dimension_id)
    return sorted(values.values(), key=lambda v: v.sort_order)
