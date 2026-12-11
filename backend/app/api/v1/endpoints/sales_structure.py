"""Sales Structure Management: geographies, regions and the Sales Classification framework ("What We Sell").
Sales teams and geography / region Heads were retired (docs/user-access-data-visibility.md): who sees what
comes from the reporting hierarchy, Data Visibility Profiles and Corporate Teams.
Readable by every signed-in user (shared reference data); writes need sales_structure.edit.
Every change is audited with previous / new values."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_permission
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.access import VisibilityProfileClassification, VisibilityProfileValue
from app.models.accounts import Account
from app.models.lead import LeadClassificationValue
from app.models.opportunity import OpportunityClassificationValue, OpportunityLineClassificationValue
from app.models.sales_structure import (
    Classification,
    ClassificationValue,
    ClassificationValueLink,
    Geography,
    Region,
    RegionAccountApprover,
)
from app.models.target import Target
from app.models.users import User
from app.schemas.sales_structure import (
    ClassificationCreate,
    ClassificationRead,
    ClassificationUpdate,
    ClassificationValueCreate,
    ClassificationValueRead,
    ClassificationValueUpdate,
    GeographyCreate,
    GeographyRead,
    GeographyUpdate,
    RegionCreate,
    RegionApprover,
    RegionRead,
    RegionUpdate,
    SalesStructureBundle,
)
from app.schemas.enums import BUILT_IN_LINE_CLASSIFICATIONS, ClassificationLevel
from app.services.reference import unprocessable

router = APIRouter(prefix="/sales-structure", tags=["Sales Structure"])

_admin_only = [Depends(require_permission("sales_structure.edit"))]


def _not_found(what: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found")


def _conflict(message: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, message)


async def _code_taken(db: AsyncSession, model, code: str, exclude: UUID | None = None, **scope) -> bool:
    stmt = select(model.id).where(func.upper(model.code) == code.upper())
    for column, value in scope.items():
        stmt = stmt.where(getattr(model, column) == value)
    if exclude:
        stmt = stmt.where(model.id != exclude)
    return await db.scalar(stmt) is not None


async def _patch(db: AsyncSession, user: User, obj, changes: dict, required: tuple[str, ...], entity_type: str) -> None:
    for name in required:
        if changes.get(name) is None:
            changes.pop(name, None)
    delta = diff(obj, changes)
    for name, value in changes.items():
        setattr(obj, name, value)
    if hasattr(obj, "updated_by"):
        obj.updated_by = user.id
    if hasattr(obj, "updated_at"):
        obj.updated_at = datetime.now(UTC)
    await db.flush()
    if delta:
        await record_audit(
            db, user_id=user.id, action=f"{entity_type}.update", entity_type=entity_type, entity_id=obj.id,
            details={"changes": delta},
        )


def _now() -> datetime:
    return datetime.now(UTC)


# --- Read bundle ------------------------------------------------------------


async def _geo_reads(db: AsyncSession, rows, model_read) -> list:
    if model_read is not RegionRead:
        return [model_read.model_validate(r) for r in rows]
    approvers: dict[UUID, list[RegionApprover]] = {r.id: [] for r in rows}
    if approvers:
        for region_id, user_id, name, active in (await db.execute(
            select(RegionAccountApprover.region_id, User.id, User.full_name, User.is_active)
            .join(User, User.id == RegionAccountApprover.user_id)
            .where(RegionAccountApprover.region_id.in_(approvers)).order_by(User.full_name)
        )).tuples():
            approvers[region_id].append(RegionApprover(user_id=user_id, full_name=name, is_active=active))
    return [RegionRead.model_validate(r).model_copy(update={"approvers": approvers[r.id]}) for r in rows]


async def _set_approvers(db: AsyncSession, user: User, region: Region, user_ids: list[UUID]) -> None:
    """Replace the region's account approvers; audited. New approvers must be active users."""
    current = set((await db.execute(
        select(RegionAccountApprover.user_id).where(RegionAccountApprover.region_id == region.id)
    )).scalars())
    wanted = set(user_ids)
    added, removed = wanted - current, current - wanted
    if added:
        active = set((await db.execute(select(User.id).where(User.id.in_(added), User.is_active.is_(True)))).scalars())
        if active != added:
            raise unprocessable("Account approvers must be active users.")
    for uid in removed:
        await db.execute(delete(RegionAccountApprover).where(
            RegionAccountApprover.region_id == region.id, RegionAccountApprover.user_id == uid))
    now = _now()
    for uid in sorted(added):
        db.add(RegionAccountApprover(id=uuid4(), region_id=region.id, user_id=uid, created_at=now))
    await db.flush()
    if added or removed:  # shown in History as "Account approvers: before -> after", by name
        names = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(current | wanted)))).tuples().all())
        def listed(ids: set[UUID]) -> str:
            return ", ".join(sorted(names.get(i, str(i)) for i in ids)) or "None"
        await record_audit(db, user_id=user.id, action="region.approvers", entity_type="region", entity_id=region.id,
                           details={"changes": {"account_approvers": [listed(current), listed(wanted)]}})


async def _value_reads(db: AsyncSession, values: list[ClassificationValue]) -> list[ClassificationValueRead]:
    links: dict[UUID, list[UUID]] = {v.id: [] for v in values}
    if values:
        for link in (
            await db.execute(select(ClassificationValueLink).where(ClassificationValueLink.value_id.in_(links)))
        ).scalars():
            links[link.value_id].append(link.parent_value_id)
    return [ClassificationValueRead.model_validate(v).model_copy(update={"parent_value_ids": links[v.id]}) for v in values]


async def _classification_reads(db: AsyncSession, classes: list[Classification]) -> list[ClassificationRead]:
    values = list((await db.execute(select(ClassificationValue).order_by(ClassificationValue.sort_order))).scalars())
    value_reads = await _value_reads(db, values)
    return [
        ClassificationRead.model_validate(c).model_copy(
            update={"values": [v for v in value_reads if v.classification_id == c.id]}
        )
        for c in classes
    ]


@router.get("", response_model=SalesStructureBundle)
async def get_sales_structure(db: AsyncSession = Depends(get_db)):
    geos = list((await db.execute(select(Geography).order_by(Geography.name))).scalars())
    regions = list((await db.execute(select(Region).order_by(Region.name))).scalars())
    classes = list((await db.execute(select(Classification).order_by(Classification.sort_order))).scalars())
    return SalesStructureBundle(
        geographies=await _geo_reads(db, geos, GeographyRead),
        regions=await _geo_reads(db, regions, RegionRead),
        classifications=await _classification_reads(db, classes),
    )


# --- Geographies ------------------------------------------------------------


@router.post("/geographies", response_model=GeographyRead, status_code=201, dependencies=_admin_only)
async def create_geography(
    payload: GeographyCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, Geography, payload.code):
        raise _conflict("That geography code already exists.")
    now = _now()
    obj = Geography(
        id=uuid4(), **payload.model_dump(), created_by=current_user.id, updated_by=current_user.id, created_at=now,
        updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=current_user.id, action="geography.create", entity_type="geography", entity_id=obj.id,
                       details={"code": obj.code})
    return (await _geo_reads(db, [obj], GeographyRead))[0]


@router.patch("/geographies/{geo_id}", response_model=GeographyRead, dependencies=_admin_only)
async def update_geography(
    geo_id: UUID, payload: GeographyUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    obj = await db.get(Geography, geo_id)
    if obj is None:
        raise _not_found("Geography")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("code") and await _code_taken(db, Geography, changes["code"], obj.id):
        raise _conflict("That geography code already exists.")
    await _patch(db, current_user, obj, changes, ("code", "name", "is_active"), "geography")
    return (await _geo_reads(db, [obj], GeographyRead))[0]


# --- Regions ------------------------------------------------------------------


@router.post("/regions", response_model=RegionRead, status_code=201, dependencies=_admin_only)
async def create_region(
    payload: RegionCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, Region, payload.code):
        raise _conflict("That region code already exists.")
    if await db.get(Geography, payload.geography_id) is None:
        raise unprocessable("Unknown geography.")
    now = _now()
    obj = Region(
        id=uuid4(), **payload.model_dump(exclude={"approver_ids"}), created_by=current_user.id,
        updated_by=current_user.id, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await _set_approvers(db, current_user, obj, payload.approver_ids)
    await record_audit(db, user_id=current_user.id, action="region.create", entity_type="region", entity_id=obj.id,
                       details={"code": obj.code})
    return (await _geo_reads(db, [obj], RegionRead))[0]


@router.patch("/regions/{region_id}", response_model=RegionRead, dependencies=_admin_only)
async def update_region(
    region_id: UUID, payload: RegionUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    obj = await db.get(Region, region_id)
    if obj is None:
        raise _not_found("Region")
    changes = payload.model_dump(exclude_unset=True)
    approver_ids = changes.pop("approver_ids", None)
    if changes.get("code") and await _code_taken(db, Region, changes["code"], obj.id):
        raise _conflict("That region code already exists.")
    if changes.get("geography_id") and await db.get(Geography, changes["geography_id"]) is None:
        raise unprocessable("Unknown geography.")
    await _patch(db, current_user, obj, changes, ("code", "name", "geography_id", "is_active"), "region")
    if approver_ids is not None:
        await _set_approvers(db, current_user, obj, approver_ids)
    return (await _geo_reads(db, [obj], RegionRead))[0]


# --- Classifications ---------------------------------------------------------


async def _check_depends_on(db: AsyncSession, cls_id: UUID | None, depends_on_id: UUID | None) -> None:
    if depends_on_id is None:
        return
    if depends_on_id == cls_id:
        raise unprocessable("A classification cannot depend on itself.")
    parent = await db.get(Classification, depends_on_id)
    seen = {cls_id}
    while parent is not None:
        if parent.id in seen:
            raise unprocessable("That relationship would create a cycle.")
        seen.add(parent.id)
        parent = await db.get(Classification, parent.depends_on_id) if parent.depends_on_id else None
    if await db.get(Classification, depends_on_id) is None:
        raise unprocessable("Unknown parent classification.")


def _type_list(csv: str | None) -> list[str]:
    return [p for p in (csv or "").split(",") if p]


def _check_type(cls: Classification, value_type: str | None) -> str | None:
    """A value's Type (master screen): required and one of the classification's options when it has any (stored in the
    option's own spelling); not allowed when the classification has no Type values."""
    options = _type_list(cls.type_options)
    given = " ".join((value_type or "").split())
    if not options:
        if given:
            raise unprocessable(f"{cls.name} has no Type values: add them to the classification first.")
        return None
    if not given:
        raise unprocessable(f"Select the Type ({', '.join(options)}).")
    match = next((o for o in options if o.lower() == given.lower()), None)
    if match is None:
        raise unprocessable(f"'{given}' is not a Type of {cls.name}: use {', '.join(options)}.")
    return match


async def _classification_read(db: AsyncSession, obj: Classification) -> ClassificationRead:
    values = list(
        (await db.execute(select(ClassificationValue).where(ClassificationValue.classification_id == obj.id)
                          .order_by(ClassificationValue.sort_order))).scalars()
    )
    return ClassificationRead.model_validate(obj).model_copy(update={"values": await _value_reads(db, values)})


@router.post("/classifications", response_model=ClassificationRead, status_code=201, dependencies=_admin_only)
async def create_classification(
    payload: ClassificationCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, Classification, payload.code):
        raise _conflict("That classification code already exists.")
    await _check_depends_on(db, None, payload.depends_on_id)
    order = (await db.scalar(select(func.max(Classification.sort_order)))) or 0
    data = payload.model_dump()
    if payload.code in BUILT_IN_LINE_CLASSIFICATIONS:
        data["capture_level"] = ClassificationLevel.LINE_ITEM
    obj = Classification(id=uuid4(), **data, sort_order=order + 1)
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=current_user.id, action="classification.create", entity_type="classification",
                       entity_id=obj.id, details={"code": obj.code})
    return await _classification_read(db, obj)


@router.patch("/classifications/{cls_id}", response_model=ClassificationRead, dependencies=_admin_only)
async def update_classification(
    cls_id: UUID, payload: ClassificationUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    obj = await db.get(Classification, cls_id)
    if obj is None:
        raise _not_found("Classification")
    changes = payload.model_dump(exclude_unset=True)
    if obj.code in BUILT_IN_LINE_CLASSIFICATIONS and changes.get("code") not in (None, obj.code):
        raise unprocessable(f"{obj.name} is system-defined: its code cannot change.")
    if changes.get("code") and await _code_taken(db, Classification, changes["code"], obj.id):
        raise _conflict("That classification code already exists.")
    if "type_options" in changes:
        kept = {o.lower() for o in _type_list(changes["type_options"])}
        for option in _type_list(obj.type_options):
            if option.lower() in kept:
                continue
            used = await db.scalar(select(func.count()).select_from(ClassificationValue).where(
                ClassificationValue.classification_id == obj.id, ClassificationValue.value_type == option))
            if used:
                raise _conflict(f"Type '{option}' is still used by {used} {obj.name} value(s): change those first.")
    if "depends_on_id" in changes:
        await _check_depends_on(db, obj.id, changes["depends_on_id"])
        if changes["depends_on_id"] != obj.depends_on_id:
            # Value links point at the old parent's values; they no longer apply.
            value_ids = select(ClassificationValue.id).where(ClassificationValue.classification_id == obj.id)
            for link in (await db.execute(select(ClassificationValueLink).where(ClassificationValueLink.value_id.in_(value_ids)))).scalars():
                await db.delete(link)
    if changes.get("capture_level") is not None and changes["capture_level"].value != obj.capture_level:
        if obj.code in BUILT_IN_LINE_CLASSIFICATIONS:
            raise unprocessable(f"{obj.name} is always captured on the opportunity line.")
        on_line = changes["capture_level"] == ClassificationLevel.HEADER  # moving away from the lines
        used = OpportunityLineClassificationValue if on_line else OpportunityClassificationValue
        if await db.scalar(select(exists().where(used.classification_id == obj.id))):
            raise _conflict(f"{obj.name} already has values recorded on opportunity {'lines' if on_line else 'headers'}: "
                            "they would be left behind. Deactivate it and add a new classification instead.")
        changes["capture_level"] = changes["capture_level"].value
    else:
        changes.pop("capture_level", None)
    await _patch(db, current_user, obj, changes, ("code", "name", "sort_order", "is_mandatory", "is_active", "capture_level"), "classification")
    return await _classification_read(db, obj)


def _referenced(value_ids):
    """Classification values used by leads, opportunities, targets, accounts (vertical) or Data Visibility Profiles."""
    return or_(
        exists().where(VisibilityProfileValue.value_id.in_(value_ids)),
        exists().where(LeadClassificationValue.value_id.in_(value_ids)),
        exists().where(OpportunityClassificationValue.value_id.in_(value_ids)),
        exists().where(Target.classification_value_id.in_(value_ids)),
        exists().where(Account.vertical_value_id.in_(value_ids)),
    )


@router.delete("/classifications/{cls_id}", status_code=204, dependencies=_admin_only)
async def delete_classification(cls_id: UUID, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    obj = await db.get(Classification, cls_id)
    if obj is None:
        raise _not_found("Classification")
    if obj.code in BUILT_IN_LINE_CLASSIFICATIONS:
        raise unprocessable(f"{obj.name} is system-defined and cannot be deleted.")
    value_ids = select(ClassificationValue.id).where(ClassificationValue.classification_id == cls_id)
    if await db.scalar(select(_referenced(value_ids))) or await db.scalar(
        select(or_(exists().where(Classification.depends_on_id == cls_id),
                   exists().where(VisibilityProfileClassification.classification_id == cls_id)))
    ):
        raise _conflict("This classification is referenced by records or another classification: deactivate it instead.")
    for v in (await db.execute(select(ClassificationValue).where(ClassificationValue.classification_id == cls_id))).scalars():
        await db.delete(v)
    await db.flush()
    await db.delete(obj)
    await record_audit(db, user_id=current_user.id, action="classification.delete", entity_type="classification",
                       entity_id=cls_id, details={"code": obj.code})


async def _check_parent_values(db: AsyncSession, cls: Classification, parent_ids: list[UUID]) -> None:
    if not parent_ids:
        return
    if cls.depends_on_id is None:
        raise unprocessable(f"{cls.name} does not depend on another classification.")
    found = set(
        (await db.execute(select(ClassificationValue.id).where(
            ClassificationValue.id.in_(parent_ids), ClassificationValue.classification_id == cls.depends_on_id
        ))).scalars()
    )
    if found != set(parent_ids):
        raise unprocessable("Parent values must belong to the parent classification.")


async def _set_links(db: AsyncSession, value: ClassificationValue, parent_ids: list[UUID]) -> None:
    current = {link.parent_value_id: link for link in (
        await db.execute(select(ClassificationValueLink).where(ClassificationValueLink.value_id == value.id))
    ).scalars()}
    for pid in set(parent_ids) - set(current):
        db.add(ClassificationValueLink(id=uuid4(), value_id=value.id, parent_value_id=pid))
    for pid in set(current) - set(parent_ids):
        await db.delete(current[pid])
    await db.flush()


@router.post("/classifications/{cls_id}/values", response_model=ClassificationValueRead, status_code=201, dependencies=_admin_only)
async def create_value(
    cls_id: UUID, payload: ClassificationValueCreate, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    cls = await db.get(Classification, cls_id)
    if cls is None:
        raise _not_found("Classification")
    if await _code_taken(db, ClassificationValue, payload.code, classification_id=cls_id):
        raise _conflict("That value code already exists in this classification.")
    await _check_parent_values(db, cls, payload.parent_value_ids)
    order = (await db.scalar(select(func.max(ClassificationValue.sort_order)).where(ClassificationValue.classification_id == cls_id))) or 0
    obj = ClassificationValue(
        id=uuid4(), classification_id=cls_id, code=payload.code, name=payload.name.strip(), description=payload.description,
        sort_order=order + 1, is_active=payload.is_active, value_type=_check_type(cls, payload.value_type),
    )
    db.add(obj)
    await db.flush()
    await _set_links(db, obj, payload.parent_value_ids)
    await record_audit(db, user_id=current_user.id, action="classification_value.create", entity_type="classification_value",
                       entity_id=obj.id, details={"classification": cls.code, "code": obj.code, "value_type": obj.value_type,
                                                  "parent_value_ids": [str(p) for p in payload.parent_value_ids]})
    return (await _value_reads(db, [obj]))[0]


@router.patch("/values/{value_id}", response_model=ClassificationValueRead, dependencies=_admin_only)
async def update_value(
    value_id: UUID, payload: ClassificationValueUpdate, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(ClassificationValue, value_id)
    if obj is None:
        raise _not_found("Classification value")
    changes = payload.model_dump(exclude_unset=True)
    parent_ids = changes.pop("parent_value_ids", None)
    if changes.get("code") and await _code_taken(db, ClassificationValue, changes["code"], obj.id, classification_id=obj.classification_id):
        raise _conflict("That value code already exists in this classification.")
    if "value_type" in changes:  # sent from the master screen: same rule as on create
        changes["value_type"] = _check_type(await db.get(Classification, obj.classification_id), changes["value_type"])
    await _patch(db, current_user, obj, changes, ("code", "name", "sort_order", "is_active"), "classification_value")
    if parent_ids is not None:
        cls = await db.get(Classification, obj.classification_id)
        await _check_parent_values(db, cls, parent_ids)
        before = sorted(str(p) for p in (await _value_reads(db, [obj]))[0].parent_value_ids)
        await _set_links(db, obj, parent_ids)
        after = sorted(str(p) for p in parent_ids)
        if before != after:
            await record_audit(db, user_id=current_user.id, action="classification_value.links",
                               entity_type="classification_value", entity_id=obj.id,
                               details={"changes": {"parent_value_ids": [before, after]}})
    return (await _value_reads(db, [obj]))[0]


@router.delete("/values/{value_id}", status_code=204, dependencies=_admin_only)
async def delete_value(value_id: UUID, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    obj = await db.get(ClassificationValue, value_id)
    if obj is None:
        raise _not_found("Classification value")
    if await db.scalar(select(_referenced([value_id]))):
        raise _conflict("This value is used by existing records: deactivate it instead.")
    await db.delete(obj)
    await record_audit(db, user_id=current_user.id, action="classification_value.delete", entity_type="classification_value",
                       entity_id=value_id, details={"code": obj.code})
