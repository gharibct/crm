"""Sales Structure Management: geographies (with Heads), regions (with Heads),
flat sales teams (Team Manager + members) and the Sales Classification framework.
Readable by every signed-in user (shared reference data); Administrator-only writes.
Every change is audited with previous / new values."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_role
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.accounts import Account
from app.models.initiative import InitiativeClassificationValue
from app.models.sales_structure import (
    Classification,
    ClassificationValue,
    ClassificationValueLink,
    Geography,
    Region,
    SalesTeam,
    SalesTeamMember,
)
from app.models.target import Target
from app.models.users import User
from app.schemas.enums import RoleCode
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
    RegionRead,
    RegionUpdate,
    SalesStructureBundle,
    SalesTeamCreate,
    SalesTeamRead,
    SalesTeamUpdate,
)
from app.services.reference import require_active_user, unprocessable, user_names

router = APIRouter(prefix="/sales-structure", tags=["Sales Structure"])

_admin_only = [Depends(require_role(RoleCode.ADMIN))]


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
    names = await user_names(db, [r.head_id for r in rows])
    return [model_read.model_validate(r).model_copy(update={"head_name": names.get(r.head_id, "")}) for r in rows]


async def _team_reads(db: AsyncSession, teams: list[SalesTeam]) -> list[SalesTeamRead]:
    members: dict[UUID, list[UUID]] = {t.id: [] for t in teams}
    if teams:
        for m in (await db.execute(select(SalesTeamMember).where(SalesTeamMember.team_id.in_(members)))).scalars():
            members[m.team_id].append(m.user_id)
    names = await user_names(db, [t.manager_id for t in teams] + [u for ids in members.values() for u in ids])
    out = []
    for t in teams:
        ids = sorted(members[t.id], key=lambda u: names.get(u, ""))
        out.append(
            SalesTeamRead.model_validate(t).model_copy(
                update={"manager_name": names.get(t.manager_id, ""), "member_ids": ids, "member_names": [names.get(u, "") for u in ids]}
            )
        )
    return out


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
    teams = list((await db.execute(select(SalesTeam).order_by(SalesTeam.name))).scalars())
    classes = list((await db.execute(select(Classification).order_by(Classification.sort_order))).scalars())
    return SalesStructureBundle(
        geographies=await _geo_reads(db, geos, GeographyRead),
        regions=await _geo_reads(db, regions, RegionRead),
        teams=await _team_reads(db, teams),
        classifications=await _classification_reads(db, classes),
    )


# --- Geographies ------------------------------------------------------------


@router.post("/geographies", response_model=GeographyRead, status_code=201, dependencies=_admin_only)
async def create_geography(
    payload: GeographyCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, Geography, payload.code):
        raise _conflict("That geography code already exists.")
    await require_active_user(db, payload.head_id, "Geography Head")
    now = _now()
    obj = Geography(
        id=uuid4(), **payload.model_dump(), created_by=current_user.id, updated_by=current_user.id, created_at=now,
        updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=current_user.id, action="geography.create", entity_type="geography", entity_id=obj.id,
                       details={"code": obj.code, "head_id": str(obj.head_id)})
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
    if changes.get("head_id"):
        await require_active_user(db, changes["head_id"], "Geography Head")
    await _patch(db, current_user, obj, changes, ("code", "name", "head_id", "is_active"), "geography")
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
    await require_active_user(db, payload.head_id, "Region Head")
    now = _now()
    obj = Region(
        id=uuid4(), **payload.model_dump(), created_by=current_user.id, updated_by=current_user.id, created_at=now,
        updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=current_user.id, action="region.create", entity_type="region", entity_id=obj.id,
                       details={"code": obj.code, "head_id": str(obj.head_id)})
    return (await _geo_reads(db, [obj], RegionRead))[0]


@router.patch("/regions/{region_id}", response_model=RegionRead, dependencies=_admin_only)
async def update_region(
    region_id: UUID, payload: RegionUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    obj = await db.get(Region, region_id)
    if obj is None:
        raise _not_found("Region")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("code") and await _code_taken(db, Region, changes["code"], obj.id):
        raise _conflict("That region code already exists.")
    if changes.get("geography_id") and await db.get(Geography, changes["geography_id"]) is None:
        raise unprocessable("Unknown geography.")
    if changes.get("head_id"):
        await require_active_user(db, changes["head_id"], "Region Head")
    await _patch(db, current_user, obj, changes, ("code", "name", "geography_id", "head_id", "is_active"), "region")
    return (await _geo_reads(db, [obj], RegionRead))[0]


# --- Sales teams ----------------------------------------------------------------


async def _set_members(db: AsyncSession, team: SalesTeam, member_ids: list[UUID]) -> dict:
    """Replaces membership. Removing someone never changes existing initiatives'
    owner or team attribution (they store sales_team_id themselves)."""
    wanted = list(dict.fromkeys(member_ids))
    current = {m.user_id: m for m in (await db.execute(select(SalesTeamMember).where(SalesTeamMember.team_id == team.id))).scalars()}
    for uid in wanted:
        if uid not in current:
            await require_active_user(db, uid, "Team member")
            db.add(SalesTeamMember(id=uuid4(), team_id=team.id, user_id=uid))
    removed = [uid for uid in current if uid not in wanted]
    for uid in removed:
        await db.delete(current[uid])
    await db.flush()
    added = [uid for uid in wanted if uid not in current]
    return {"added": [str(u) for u in added], "removed": [str(u) for u in removed]}


@router.post("/teams", response_model=SalesTeamRead, status_code=201, dependencies=_admin_only)
async def create_team(
    payload: SalesTeamCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, SalesTeam, payload.code):
        raise _conflict("That team code already exists.")
    await require_active_user(db, payload.manager_id, "Team Manager")
    now = _now()
    obj = SalesTeam(
        id=uuid4(), code=payload.code, name=payload.name.strip(), manager_id=payload.manager_id,
        description=payload.description, is_active=payload.is_active, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    members = await _set_members(db, obj, payload.member_ids)
    await record_audit(db, user_id=current_user.id, action="sales_team.create", entity_type="sales_team", entity_id=obj.id,
                       details={"code": obj.code, "manager_id": str(obj.manager_id), "members": members})
    return (await _team_reads(db, [obj]))[0]


@router.patch("/teams/{team_id}", response_model=SalesTeamRead, dependencies=_admin_only)
async def update_team(
    team_id: UUID, payload: SalesTeamUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    obj = await db.get(SalesTeam, team_id)
    if obj is None:
        raise _not_found("Sales team")
    changes = payload.model_dump(exclude_unset=True)
    member_ids = changes.pop("member_ids", None)
    if changes.get("code") and await _code_taken(db, SalesTeam, changes["code"], obj.id):
        raise _conflict("That team code already exists.")
    if changes.get("manager_id"):
        await require_active_user(db, changes["manager_id"], "Team Manager")
    await _patch(db, current_user, obj, changes, ("code", "name", "manager_id", "is_active"), "sales_team")
    if member_ids is not None:
        members = await _set_members(db, obj, member_ids)
        if members["added"] or members["removed"]:
            await record_audit(db, user_id=current_user.id, action="sales_team.members", entity_type="sales_team",
                               entity_id=obj.id, details={"members": members})
    return (await _team_reads(db, [obj]))[0]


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
    obj = Classification(id=uuid4(), **payload.model_dump(), sort_order=order + 1)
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
    if changes.get("code") and await _code_taken(db, Classification, changes["code"], obj.id):
        raise _conflict("That classification code already exists.")
    if "depends_on_id" in changes:
        await _check_depends_on(db, obj.id, changes["depends_on_id"])
        if changes["depends_on_id"] != obj.depends_on_id:
            # Value links point at the old parent's values; they no longer apply.
            value_ids = select(ClassificationValue.id).where(ClassificationValue.classification_id == obj.id)
            for link in (await db.execute(select(ClassificationValueLink).where(ClassificationValueLink.value_id.in_(value_ids)))).scalars():
                await db.delete(link)
    await _patch(db, current_user, obj, changes, ("code", "name", "sort_order", "is_mandatory", "is_active"), "classification")
    return await _classification_read(db, obj)


def _referenced(value_ids):
    """Classification values used by initiatives, targets or accounts (vertical)."""
    return or_(
        exists().where(InitiativeClassificationValue.value_id.in_(value_ids)),
        exists().where(Target.classification_value_id.in_(value_ids)),
        exists().where(Account.vertical_value_id.in_(value_ids)),
    )


@router.delete("/classifications/{cls_id}", status_code=204, dependencies=_admin_only)
async def delete_classification(cls_id: UUID, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    obj = await db.get(Classification, cls_id)
    if obj is None:
        raise _not_found("Classification")
    value_ids = select(ClassificationValue.id).where(ClassificationValue.classification_id == cls_id)
    if await db.scalar(select(_referenced(value_ids))) or await db.scalar(
        select(exists().where(Classification.depends_on_id == cls_id))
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
        sort_order=order + 1, is_active=payload.is_active,
    )
    db.add(obj)
    await db.flush()
    await _set_links(db, obj, payload.parent_value_ids)
    await record_audit(db, user_id=current_user.id, action="classification_value.create", entity_type="classification_value",
                       entity_id=obj.id, details={"classification": cls.code, "code": obj.code,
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
