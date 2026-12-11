from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope, get_current_user, get_scope, pagination_params, require_permission
from app.core.db import get_db
from app.core.security import hash_password
from app.crud.audit import diff, record_audit
from app.crud.users import role_crud, user_crud
from app.core.permissions import PERMISSIONS
from app.models.access import RolePermission
from app.models.users import Role, User
from app.schemas.common import Page
from app.schemas.enums import UserType
from app.schemas.users import PasswordSet, UserCreate, UserRead, UserUpdate
from app.services import access as access_svc
from app.services import opportunities as opp_svc

router = APIRouter()

_admin_only = [Depends(require_permission("admin.users"))]

# Max ids resolvable in one `?ids=` call: a list page shows at most a few dozen
# rows, so this is a generous defensive cap, not a real limit.
_MAX_RESOLVE_IDS = 200

# Fields that decide data visibility: a change rebuilds effective access (services/access.py) and is audited
# with previous / new values.
_ACCESS_FIELDS = ("role_id", "is_active", "user_type", "sales_org_id", "reports_to_id", "visibility_profile_id")


# User list stays readable by every authenticated caller: owner/assignee pickers
# depend on it and are used by non-admin roles. Server-side `search` keeps the
# picker usable with thousands of users (never ship the whole list to the client).
@router.get("/users", response_model=Page[UserRead], tags=["Users"])
async def list_users(
    search: str | None = Query(default=None, description="ILIKE over full_name, email, ldap_username."),
    is_active: bool | None = Query(default=None),
    role_code: list[str] | None = Query(
        default=None, description="Repeatable; a user matches if their role is any of the given codes."
    ),
    user_type: UserType | None = Query(default=None),
    permission: str | None = Query(
        default=None,
        description="Users whose role grants this permission, e.g. opportunity.create: who can own opportunities, "
        "whatever their user type (a CRM Admin creating opportunities is an owner too).",
    ),
    sales_org_id: UUID | None = Query(default=None, description="Sales Users of this organization."),
    hierarchy_candidate_for: UUID | None = Query(
        default=None,
        description="Users who can be added to this organization's hierarchy: unclassified users and Sales Users "
        "of other organizations (Corporate Users are reclassified in User Management).",
    ),
    ids: str | None = Query(
        default=None, description="Comma-separated user UUIDs; returns exactly those, ignoring search/paging."
    ),
    team: Literal["members", "managers"] | None = Query(
        default=None,
        description="Dashboard people filters: only the caller and their reportees (managers: those of them who have "
        "reportees). Not restricted for a caller who sees and edits all opportunities (Administrator).",
    ),
    pagination: PaginationParams = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
    scope: Scope = Depends(get_scope),
):
    conditions = []
    if ids:
        try:
            id_list = [UUID(part) for part in ids.split(",") if part.strip()][:_MAX_RESOLVE_IDS]
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "ids must be comma-separated UUIDs") from exc
        conditions.append(User.id.in_(id_list))
    else:
        if search and search.strip():
            pattern = f"%{search.strip()}%"
            conditions.append(
                or_(User.full_name.ilike(pattern), User.email.ilike(pattern), User.ldap_username.ilike(pattern))
            )
        if is_active is not None:
            conditions.append(User.is_active.is_(is_active))
        if team is not None and not scope.edits_all("opportunity"):
            conditions.append(User.id.in_(scope.people))
            if team == "managers":
                conditions.append(User.id.in_(
                    select(User.reports_to_id).where(User.reports_to_id.is_not(None), User.is_active.is_(True))
                ))
        if role_code:
            conditions.append(User.role_id.in_(select(Role.id).where(Role.code.in_(role_code))))
        if user_type is not None:
            conditions.append(User.user_type == user_type.value)
        if permission is not None:
            if permission not in PERMISSIONS:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown permission: {permission}")
            conditions.append(
                User.role_id.in_(select(RolePermission.role_id).where(RolePermission.permission_code == permission))
            )
        if sales_org_id is not None:
            conditions.append(User.sales_org_id == sales_org_id)
        if hierarchy_candidate_for is not None:
            conditions.append(or_(
                User.user_type.is_(None),
                (User.user_type == UserType.SALES.value)
                & or_(User.sales_org_id.is_(None), User.sales_org_id != hierarchy_candidate_for),
            ))

    total = (await db.execute(select(func.count()).select_from(User).where(*conditions))).scalar_one()
    stmt = select(User).where(*conditions).order_by(User.full_name)
    if not ids:
        stmt = stmt.offset(pagination.skip).limit(pagination.limit)
    items = (await db.execute(stmt)).scalars().all()
    return Page(items=list(items), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/users/{user_id}", response_model=UserRead, tags=["Users"])
async def get_user(user_id: UUID, db: AsyncSession = Depends(get_db)):
    obj = await user_crud.get(db, user_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return obj


async def _check_role(db: AsyncSession, role_id: UUID, current: UUID | None = None) -> None:
    role = await role_crud.get(db, role_id)
    if role is None or (not role.is_active and role_id != current):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Select an active role.")


@router.post(
    "/users", response_model=UserRead, status_code=status.HTTP_201_CREATED, dependencies=_admin_only, tags=["Users"]
)
async def create_user(
    payload: UserCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    await _check_role(db, payload.role_id)
    duplicate = await db.execute(
        select(User.id).where(
            or_(
                func.lower(User.email) == payload.email.lower(),
                func.lower(User.ldap_username) == payload.ldap_username.lower(),
            )
        )
    )
    if duplicate.first() is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "A user with that email or username already exists.")
    await access_svc.validate_user_access(
        db, None, user_type=payload.user_type, sales_org_id=payload.sales_org_id,
        reports_to_id=payload.reports_to_id, visibility_profile_id=payload.visibility_profile_id,
    )
    obj = await user_crud.create(db, payload)
    await access_svc.rebuild_effective_access(db)
    await record_audit(
        db, user_id=current_user.id, action="user.create", entity_type="user", entity_id=obj.id,
        details={"email": obj.email, **{f: str(getattr(obj, f)) for f in _ACCESS_FIELDS if getattr(obj, f) is not None}},
    )
    return obj


@router.put("/users/{user_id}", response_model=UserRead, dependencies=_admin_only, tags=["Users"])
async def update_user(
    user_id: UUID,
    payload: UserUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    obj = await user_crud.get(db, user_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    changes = payload.model_dump(exclude_unset=True)
    # NOT NULL columns: an explicit null means "no change".
    for required in ("full_name", "email", "role_id", "is_active"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    if "role_id" in changes:
        await _check_role(db, changes["role_id"], obj.role_id)
    if "email" in changes:
        clash = await db.execute(
            select(User.id).where(func.lower(User.email) == changes["email"].lower(), User.id != obj.id)
        )
        if clash.first() is not None:
            raise HTTPException(status.HTTP_409_CONFLICT, "A user with that email already exists.")
    # An administrator must not be able to lock themselves out of the user screen.
    if obj.id == current_user.id and (
        changes.get("is_active") is False or changes.get("role_id", obj.role_id) != obj.role_id
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "You cannot deactivate yourself or change your own role."
        )
    proposed = {f: changes.get(f, getattr(obj, f)) for f in ("user_type", "sales_org_id", "reports_to_id", "visibility_profile_id")}
    if any(f in changes for f in proposed):
        await access_svc.validate_user_access(db, obj, **proposed)
    delta = diff(obj, changes)
    obj = await user_crud.update(db, obj, UserUpdate(**changes))
    if set(delta) & set(_ACCESS_FIELDS):
        # Same transaction as the change: access removal takes effect when this request commits.
        await access_svc.rebuild_effective_access(db)
    if changes.get("is_active") is False and delta.get("is_active"):
        # Their open opportunities go on hold in the same transaction (no live deal without an active owner).
        await opp_svc.park_for_inactive_owner(db, obj.id, current_user.id)
    await record_audit(
        db, user_id=current_user.id, action="user.update", entity_type="user", entity_id=obj.id,
        details={"changes": delta},
    )
    return obj


# Admin reset of a user's local password (AUTH_TYPE=password). The plaintext is
# hashed here and never stored or logged.
@router.put(
    "/users/{user_id}/password",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=_admin_only,
    tags=["Users"],
)
async def set_user_password(
    user_id: UUID,
    payload: PasswordSet,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    obj = await user_crud.get(db, user_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    obj.password_hash = hash_password(payload.password)
    await db.flush()
    await record_audit(db, user_id=current_user.id, action="user.password_set", entity_type="user", entity_id=obj.id)
