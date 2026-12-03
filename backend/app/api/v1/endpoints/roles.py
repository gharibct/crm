"""Role Management: roles are configuration. A role grants functional permissions only (menu entries, screens,
actions; catalog in core/permissions.py); it never decides which records a user sees (services/access.py)."""

from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_permission
from app.core.db import get_db
from app.core.permissions import PERMISSION_GROUPS, unknown_permissions
from app.crud.audit import diff, record_audit
from app.models.access import RolePermission
from app.models.users import Role, User
from app.schemas.roles import PermissionGroupInfo, PermissionInfo, RoleCreate, RoleDetail, RoleUpdate
from app.schemas.users import RoleRead
from app.services.reference import unprocessable

router = APIRouter(tags=["Roles"])

_admin_only = [Depends(require_permission("admin.roles"))]


# Every signed-in user may list roles (user pickers filter by role, the profile shows the role name).
@router.get("/roles", response_model=list[RoleRead])
async def list_roles(db: AsyncSession = Depends(get_db)):
    return list((await db.execute(select(Role).order_by(Role.name))).scalars())


@router.get("/roles/permissions", response_model=list[PermissionGroupInfo], dependencies=_admin_only)
async def permission_catalog():
    """The permissions a role can be given, grouped by screen (the Role Management matrix)."""
    return [
        PermissionGroupInfo(key=g.key, label=g.label, permissions=[PermissionInfo(code=p.code, label=p.label) for p in g.permissions])
        for g in PERMISSION_GROUPS
    ]


async def _permissions(db: AsyncSession, role_id: UUID) -> list[str]:
    rows = await db.execute(select(RolePermission.permission_code).where(RolePermission.role_id == role_id))
    return sorted(rows.scalars())


async def _detail(db: AsyncSession, role: Role) -> RoleDetail:
    users = (await db.execute(select(func.count()).select_from(User).where(User.role_id == role.id))).scalar_one()
    return RoleDetail.model_validate(role).model_copy(
        update={"permissions": await _permissions(db, role.id), "user_count": users}
    )


async def _get(db: AsyncSession, role_id: UUID) -> Role:
    role = await db.get(Role, role_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Role not found")
    return role


def _check_codes(codes: list[str]) -> list[str]:
    if unknown := unknown_permissions(set(codes)):
        raise unprocessable(f"Unknown permissions: {', '.join(sorted(unknown))}.", "UNKNOWN_PERMISSION")
    return sorted(set(codes))


async def _set_permissions(db: AsyncSession, role: Role, codes: list[str]) -> dict:
    before = set(await _permissions(db, role.id))
    after = set(codes)
    await db.execute(delete(RolePermission).where(RolePermission.role_id == role.id))
    for code in sorted(after):
        db.add(RolePermission(id=uuid4(), role_id=role.id, permission_code=code))
    await db.flush()
    return {"added": sorted(after - before), "removed": sorted(before - after)}


@router.get("/roles/{role_id}", response_model=RoleDetail, dependencies=_admin_only)
async def get_role(role_id: UUID, db: AsyncSession = Depends(get_db)):
    return await _detail(db, await _get(db, role_id))


@router.post("/roles", response_model=RoleDetail, status_code=status.HTTP_201_CREATED, dependencies=_admin_only)
async def create_role(payload: RoleCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    codes = _check_codes(payload.permissions)
    if (await db.execute(select(Role.id).where(func.upper(Role.code) == payload.code))).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "That role code already exists.")
    role = Role(id=uuid4(), code=payload.code, name=payload.name.strip(), description=payload.description,
                is_active=payload.is_active)
    db.add(role)
    await db.flush()
    await _set_permissions(db, role, codes)
    await record_audit(db, user_id=current_user.id, action="role.create", entity_type="role", entity_id=role.id,
                       details={"code": role.code, "permissions": codes})
    return await _detail(db, role)


@router.put("/roles/{role_id}", response_model=RoleDetail, dependencies=_admin_only)
async def update_role(
    role_id: UUID, payload: RoleUpdate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    role = await _get(db, role_id)
    changes = payload.model_dump(exclude_unset=True)
    codes = changes.pop("permissions", None)
    for required in ("name", "is_active"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    if codes is not None:
        codes = _check_codes(codes)
    # Whoever administers roles must not lock themselves out of this screen.
    if role.id == current_user.role_id and (
        changes.get("is_active") is False or (codes is not None and "admin.roles" not in codes)
    ):
        raise unprocessable("You cannot deactivate your own role or remove its Role Management permission.", "SELF_LOCKOUT")
    delta = diff(role, changes)
    for name, value in changes.items():
        setattr(role, name, value.strip() if name == "name" else value)
    await db.flush()
    permission_changes = await _set_permissions(db, role, codes) if codes is not None else {"added": [], "removed": []}
    if delta or permission_changes["added"] or permission_changes["removed"]:
        await record_audit(db, user_id=current_user.id, action="role.update", entity_type="role", entity_id=role.id,
                           details={"changes": delta, "permissions": permission_changes})
    return await _detail(db, role)
