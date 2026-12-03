"""Administration & Configuration: one read bundle for every signed-in user,
Administrator-only writes. Configuration rows are deactivated, never deleted, so
the records that reference them keep their history."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_permission
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.config import Currency, FinancialYear, LookupValue, SubStage
from app.models.users import User
from app.schemas.config import (
    ConfigBundle,
    CurrencyCreate,
    CurrencyRead,
    CurrencyUpdate,
    FinancialYearCreate,
    FinancialYearRead,
    FinancialYearUpdate,
    LookupCreate,
    LookupRead,
    LookupUpdate,
    ReorderRequest,
    SettingsRead,
    SettingsUpdate,
    SubStageCreate,
    SubStageRead,
    SubStageUpdate,
)
from app.schemas.enums import LookupCategory, MainStatus, StageType
from app.services import accounts as account_svc
from app.services.opportunity_lines import SYSTEM_REVENUE_TYPE
from app.services.reference import REPORTING_CURRENCY, get_settings, load_config, require_lookup

router = APIRouter(prefix="/config", tags=["Configuration"])

_admin_only = [Depends(require_permission("admin.config"))]


def _conflict(message: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, message)


def _not_found(what: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found")


def _unprocessable(message: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, message)


async def _apply_audited(
    db: AsyncSession, user: User, obj, changes: dict, required: tuple[str, ...], action: str, entity_type: str
) -> None:
    """Applies a PATCH (null on a NOT NULL column = no change) and audits previous/new values."""
    for name in required:
        if changes.get(name) is None:
            changes.pop(name, None)
    delta = diff(obj, changes)
    for name, value in changes.items():
        setattr(obj, name, value)
    await db.flush()
    if delta:
        await record_audit(db, user_id=user.id, action=action, entity_type=entity_type, entity_id=obj.id, details={"changes": delta})


async def _audit_create(db: AsyncSession, user: User, entity_type: str, obj, **details) -> None:
    await record_audit(db, user_id=user.id, action=f"{entity_type}.create", entity_type=entity_type, entity_id=obj.id, details=details or None)


@router.get("", response_model=ConfigBundle)
async def get_config(db: AsyncSession = Depends(get_db)):
    return ConfigBundle(
        settings=SettingsRead.model_validate(await get_settings(db)),
        currencies=list((await db.execute(select(Currency).order_by(Currency.code))).scalars()),
        financial_years=list((await db.execute(select(FinancialYear).order_by(FinancialYear.start_date))).scalars()),
        sub_stages=list((await db.execute(select(SubStage).order_by(SubStage.sort_order))).scalars()),
        lookups=list(
            (await db.execute(select(LookupValue).order_by(LookupValue.category, LookupValue.sort_order))).scalars()
        ),
    )


# --- Settings -------------------------------------------------------------


@router.put("/settings", response_model=SettingsRead, dependencies=_admin_only)
async def update_settings(
    payload: SettingsUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    row = await get_settings(db)
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("current_fy_id") and await db.get(FinancialYear, changes["current_fy_id"]) is None:
        raise _unprocessable("Unknown financial year.")
    await _apply_audited(
        db, current_user, row, changes, ("company_name", "engagement_inactivity_months", "account_stale_days"), "settings.update", "settings"
    )
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return row


# --- Currencies and exchange rates ----------------------------------------


@router.post("/currencies", response_model=CurrencyRead, status_code=201, dependencies=_admin_only)
async def create_currency(
    payload: CurrencyCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await db.scalar(select(Currency.id).where(Currency.code == payload.code)):
        raise _conflict("That currency already exists.")
    obj = Currency(id=uuid4(), **payload.model_dump())
    db.add(obj)
    await db.flush()
    await _audit_create(db, current_user, "currency", obj, code=obj.code, rate_to_usd=obj.rate_to_usd)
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
    if obj.code == REPORTING_CURRENCY and (
        changes.get("is_active") is False or (changes.get("rate_to_usd") not in (None, 1, 1.0))
    ):
        raise _unprocessable("USD is the reporting currency: it stays active at rate 1.")
    await _apply_audited(db, current_user, obj, changes, ("symbol", "rate_to_usd", "is_active"), "currency.update", "currency")
    return obj


# --- Financial years ------------------------------------------------------


def _check_fy_dates(start, end) -> None:
    if end <= start:
        raise _unprocessable("The end date must be after the start date.")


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
    await _audit_create(db, current_user, "financial_year", obj, label=obj.label)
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
    await _apply_audited(
        db, current_user, obj, changes, ("label", "start_date", "end_date", "is_active"), "financial_year.update",
        "financial_year",
    )
    _check_fy_dates(obj.start_date, obj.end_date)
    return obj


# --- Sub-stages -------------------------------------------------------------


def _check_funnel(main_status: str, stage_type: str, funnel_code) -> None:
    """Funnel codes classify Opportunity maturity only; open sub-stages map to L3/L2/L1."""
    if main_status != MainStatus.OPPORTUNITY.value and funnel_code is not None:
        raise _unprocessable("Only Opportunity sub-stages carry a funnel code.")
    if main_status == MainStatus.OPPORTUNITY.value and stage_type == StageType.OPEN.value and funnel_code not in (
        "L3", "L2", "L1",
    ):
        raise _unprocessable("Open Opportunity sub-stages map to funnel code L3, L2 or L1.")


@router.post("/sub-stages", response_model=SubStageRead, status_code=201, dependencies=_admin_only)
async def create_sub_stage(
    payload: SubStageCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    """A new open sub-stage goes after the last open sub-stage of its Main Status
    (before Closed Won / Lost for Opportunity)."""
    funnel = payload.funnel_code.value if payload.funnel_code else None
    _check_funnel(payload.main_status.value, StageType.OPEN.value, funnel)
    stages = list((await db.execute(select(SubStage).order_by(SubStage.sort_order))).scalars())
    order = [s.main_status for s in stages]
    same = [s for s in stages if s.main_status == payload.main_status.value and s.stage_type == StageType.OPEN.value]
    if same:
        position = max(s.sort_order for s in same) + 1
    else:  # first sub-stage of this status: after every earlier status
        rank = payload.main_status.rank
        earlier = [s.sort_order for s, st in zip(stages, order, strict=True) if MainStatus(st).rank < rank]
        position = max(earlier, default=0) + 1
    for s in stages:
        if s.sort_order >= position:
            s.sort_order += 1
    obj = SubStage(
        id=uuid4(), main_status=payload.main_status.value, name=payload.name.strip(), description=payload.description,
        sort_order=position, probability=payload.probability, stage_type=StageType.OPEN.value, funnel_code=funnel,
        color=payload.color, close_date_required=payload.close_date_required,
        business_category_required=payload.business_category_required, line_items_required=payload.line_items_required,
        is_active=True,
    )
    db.add(obj)
    await db.flush()
    await _audit_create(db, current_user, "sub_stage", obj, name=obj.name, main_status=obj.main_status)
    return obj


@router.patch("/sub-stages/{stage_id}", response_model=SubStageRead, dependencies=_admin_only)
async def update_sub_stage(
    stage_id: UUID,
    payload: SubStageUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(SubStage, stage_id)
    if obj is None:
        raise _not_found("Sub-stage")
    changes = payload.model_dump(exclude_unset=True)
    if "funnel_code" in changes:
        changes["funnel_code"] = changes["funnel_code"].value if changes["funnel_code"] else None
        if obj.stage_type != StageType.OPEN.value:
            raise _unprocessable("The funnel code of Closed Won / Closed Lost is fixed.")
        _check_funnel(obj.main_status, obj.stage_type, changes["funnel_code"])
    if changes.get("is_active") is False and obj.stage_type != StageType.OPEN.value and obj.name in (
        "Closed Won", "Closed Lost",
    ):
        raise _unprocessable("Closed Won and Closed Lost cannot be deactivated.")
    if changes.get("activity_purpose_id"):  # null clears the suggestion
        require_lookup(await load_config(db), changes["activity_purpose_id"], LookupCategory.ACTIVITY_PURPOSE,
                       "activity purpose", allow=obj.activity_purpose_id)
    await _apply_audited(
        db, current_user, obj, changes,
        ("name", "probability", "color", "is_active", "close_date_required", "business_category_required", "line_items_required"),
        "sub_stage.update", "sub_stage",
    )
    return obj


@router.put("/sub-stages/order", response_model=list[SubStageRead], dependencies=_admin_only)
async def reorder_sub_stages(
    payload: ReorderRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    """Reorders the open sub-stages of one Main Status; statuses stay in their fixed
    order and terminal sub-stages stay last."""
    stages = {s.id: s for s in (await db.execute(select(SubStage))).scalars()}
    picked = [stages.get(i) for i in payload.ids]
    if any(s is None for s in picked) or len({s.main_status for s in picked}) != 1:
        raise _unprocessable("Send the open sub-stages of one Main Status.")
    status_value = picked[0].main_status
    open_ids = {i for i, s in stages.items() if s.main_status == status_value and s.stage_type == StageType.OPEN.value}
    if set(payload.ids) != open_ids or len(payload.ids) != len(open_ids):
        raise _unprocessable("Send every open sub-stage of that Main Status exactly once.")
    slots = sorted(stages[i].sort_order for i in open_ids)
    for slot, stage_id in zip(slots, payload.ids, strict=True):
        stages[stage_id].sort_order = slot
    await db.flush()
    await record_audit(
        db, user_id=current_user.id, action="sub_stage.reorder", entity_type="sub_stage", entity_id=payload.ids[0],
        details={"main_status": status_value, "order": [str(i) for i in payload.ids]},
    )
    return sorted(stages.values(), key=lambda s: s.sort_order)


# --- Lookups ---------------------------------------------------------------


@router.post("/lookups", response_model=LookupRead, status_code=201, dependencies=_admin_only)
async def create_lookup(
    payload: LookupCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    rows = list((await db.execute(select(LookupValue).where(LookupValue.category == payload.category.value))).scalars())
    if any(r.label.lower() == payload.label.strip().lower() for r in rows):
        raise _conflict("That value already exists.")
    obj = LookupValue(
        id=uuid4(), category=payload.category.value, label=payload.label.strip(), description=payload.description,
        sort_order=max((r.sort_order for r in rows), default=0) + 1, is_interaction=payload.is_interaction,
        is_key_role=payload.is_key_role and payload.category == LookupCategory.CONTACT_ROLE, is_active=True,
    )
    db.add(obj)
    await db.flush()
    await _audit_create(db, current_user, "lookup", obj, category=obj.category, label=obj.label)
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
    if obj.category == LookupCategory.REVENUE_STREAM.value and obj.label.lower() == SYSTEM_REVENUE_TYPE.lower() and (
        ("label" in changes and (changes["label"] or "").strip() != obj.label) or changes.get("is_active") is False
    ):
        raise _unprocessable(f"{SYSTEM_REVENUE_TYPE} is the type of the system revenue row: it can't be renamed or deactivated.")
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
    flag_changed = "is_interaction" in changes and changes["is_interaction"] != obj.is_interaction
    await _apply_audited(
        db, current_user, obj, changes, ("label", "sort_order", "is_interaction", "is_key_role", "is_active"), "lookup.update", "lookup"
    )
    if flag_changed and obj.category == LookupCategory.ACTIVITY_TYPE.value:
        # Last Interaction is derived from activities of flagged types: re-derive it now, not at
        # the next daily scan, so the account pages never show a date the rule no longer gives.
        await db.flush()
        await account_svc.refresh_all_last_interaction(db)
        await account_svc.recalc_all_engagement(db)
    return obj
