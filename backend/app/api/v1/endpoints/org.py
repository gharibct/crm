"""Sales organization tree. Readable by everyone (pickers, filters, planning);
changed only by Administrators."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import descendant_ids, get_current_user, require_role
from app.core.db import get_db
from app.crud.audit import record_audit
from app.models.org import OrgUnit, OrgUnitMember
from app.models.users import User
from app.schemas.enums import OrgMemberRole, RoleCode
from app.schemas.org import OrgUnitCreate, OrgUnitRead, OrgUnitUpdate, UserAssignment

router = APIRouter(prefix="/org-units", tags=["Sales organization"])

_admin_only = [Depends(require_role(RoleCode.ADMIN))]


async def _reads(db: AsyncSession, units: list[OrgUnit]) -> list[OrgUnitRead]:
    members = list((await db.execute(select(OrgUnitMember))).scalars())
    out = []
    for u in units:
        out.append(
            OrgUnitRead(
                id=u.id, name=u.name, code=u.code, parent_id=u.parent_id, description=u.description,
                is_active=u.is_active,
                manager_ids=[m.user_id for m in members if m.org_unit_id == u.id and m.member_role == OrgMemberRole.MANAGER.value],
                member_ids=[m.user_id for m in members if m.org_unit_id == u.id and m.member_role == OrgMemberRole.MEMBER.value],
            )
        )
    return out


async def _get(db: AsyncSession, unit_id: UUID) -> OrgUnit:
    unit = await db.get(OrgUnit, unit_id)
    if unit is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Organizational unit not found")
    return unit


async def _check_code(db: AsyncSession, code: str, exclude: UUID | None = None) -> None:
    stmt = select(OrgUnit.id).where(func.lower(OrgUnit.code) == code.lower())
    if exclude:
        stmt = stmt.where(OrgUnit.id != exclude)
    if await db.scalar(stmt):
        raise HTTPException(status.HTTP_409_CONFLICT, "Unit code must be unique.")


async def _check_users(db: AsyncSession, ids: list[UUID]) -> None:
    if ids and len(set(ids)) != await db.scalar(select(func.count()).select_from(User).where(User.id.in_(set(ids)))):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown user in managers or members.")


async def _set_members(db: AsyncSession, unit_id: UUID, role: OrgMemberRole, user_ids: list[UUID]) -> None:
    await db.execute(
        delete(OrgUnitMember).where(OrgUnitMember.org_unit_id == unit_id, OrgUnitMember.member_role == role.value)
    )
    for user_id in dict.fromkeys(user_ids):
        db.add(OrgUnitMember(id=uuid4(), org_unit_id=unit_id, user_id=user_id, member_role=role.value))
    await db.flush()


@router.get("", response_model=list[OrgUnitRead])
async def list_units(db: AsyncSession = Depends(get_db)):
    units = list((await db.execute(select(OrgUnit).order_by(OrgUnit.name))).scalars())
    return await _reads(db, units)


@router.post("", response_model=OrgUnitRead, status_code=status.HTTP_201_CREATED, dependencies=_admin_only)
async def create_unit(
    payload: OrgUnitCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    await _check_code(db, payload.code.strip())
    if payload.parent_id:
        parent = await _get(db, payload.parent_id)
        if not parent.is_active:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The parent unit is inactive.")
    await _check_users(db, payload.manager_ids + payload.member_ids)
    now = datetime.now(UTC)
    unit = OrgUnit(
        id=uuid4(), name=payload.name.strip(), code=payload.code.strip(), parent_id=payload.parent_id,
        description=payload.description, is_active=True, created_at=now, updated_at=now,
    )
    db.add(unit)
    await db.flush()
    await _set_members(db, unit.id, OrgMemberRole.MANAGER, payload.manager_ids)
    await _set_members(db, unit.id, OrgMemberRole.MEMBER, payload.member_ids)
    await record_audit(db, user_id=current_user.id, action="org_unit.create", entity_type="org_unit", entity_id=unit.id)
    return (await _reads(db, [unit]))[0]


@router.patch("/{unit_id}", response_model=OrgUnitRead, dependencies=_admin_only)
async def update_unit(
    unit_id: UUID,
    payload: OrgUnitUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    unit = await _get(db, unit_id)
    changes = payload.model_dump(exclude_unset=True)
    units = list((await db.execute(select(OrgUnit))).scalars())

    if "parent_id" in changes and changes["parent_id"] != unit.parent_id:
        new_parent = changes["parent_id"]
        if new_parent is not None:
            if new_parent in descendant_ids(units, {unit.id}):
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A unit cannot move under itself or its sub-units.")
            if not (await _get(db, new_parent)).is_active:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The parent unit is inactive.")
        unit.parent_id = new_parent
    if changes.get("code"):
        await _check_code(db, changes["code"].strip(), exclude=unit.id)
        unit.code = changes["code"].strip()
    if changes.get("name"):
        unit.name = changes["name"].strip()
    if "description" in changes:
        unit.description = changes["description"]
    if changes.get("is_active") is False and unit.is_active:
        # Deactivate bottom-up so no active unit is left under an inactive one.
        if any(u.parent_id == unit.id and u.is_active for u in units):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                {"code": "ORG_UNIT_HAS_ACTIVE_CHILDREN", "message": "Deactivate the child units first."},
            )
        unit.is_active = False
    elif changes.get("is_active") is True:
        unit.is_active = True
    if changes.get("manager_ids") is not None:
        await _check_users(db, changes["manager_ids"])
        await _set_members(db, unit.id, OrgMemberRole.MANAGER, changes["manager_ids"])
    if changes.get("member_ids") is not None:
        await _check_users(db, changes["member_ids"])
        await _set_members(db, unit.id, OrgMemberRole.MEMBER, changes["member_ids"])
    unit.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=current_user.id, action="org_unit.update", entity_type="org_unit", entity_id=unit.id,
        details={"fields": sorted(changes)},
    )
    return (await _reads(db, [unit]))[0]


@router.put("/assignments/{user_id}", response_model=list[OrgUnitRead], dependencies=_admin_only)
async def set_user_assignments(
    user_id: UUID,
    payload: UserAssignment,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Replaces one user's memberships across all units (user-assignment view)."""
    if await db.get(User, user_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    wanted = set(payload.member_unit_ids) | set(payload.managed_unit_ids)
    if wanted and await db.scalar(select(func.count()).select_from(OrgUnit).where(OrgUnit.id.in_(wanted))) != len(wanted):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown organizational unit.")
    await db.execute(delete(OrgUnitMember).where(OrgUnitMember.user_id == user_id))
    for unit_id in dict.fromkeys(payload.member_unit_ids):
        db.add(OrgUnitMember(id=uuid4(), org_unit_id=unit_id, user_id=user_id, member_role=OrgMemberRole.MEMBER.value))
    for unit_id in dict.fromkeys(payload.managed_unit_ids):
        db.add(OrgUnitMember(id=uuid4(), org_unit_id=unit_id, user_id=user_id, member_role=OrgMemberRole.MANAGER.value))
    await db.flush()
    await record_audit(db, user_id=current_user.id, action="org_unit.assign", entity_type="user", entity_id=user_id)
    units = list((await db.execute(select(OrgUnit).order_by(OrgUnit.name))).scalars())
    return await _reads(db, units)
