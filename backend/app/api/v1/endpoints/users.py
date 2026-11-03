from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, get_current_user, pagination_params, require_role
from app.core.db import get_db
from app.core.security import hash_password
from app.crud.audit import record_audit
from app.crud.users import role_crud, user_crud
from app.models.users import Role, User
from app.schemas.common import Page
from app.schemas.enums import RoleCode
from app.schemas.users import PasswordSet, RoleRead, UserCreate, UserRead, UserUpdate

router = APIRouter()

_admin_only = [Depends(require_role(RoleCode.ADMIN))]

# Max ids resolvable in one `?ids=` call: a list page shows at most a few dozen
# rows, so this is a generous defensive cap, not a real limit.
_MAX_RESOLVE_IDS = 200


@router.get("/roles", response_model=list[RoleRead], tags=["Users"])
async def list_roles(db: AsyncSession = Depends(get_db)):
    items, _ = await role_crud.list(db, limit=200, order_by=Role.name)
    return items


# User list stays readable by every authenticated caller: owner/assignee pickers
# depend on it and are used by non-admin roles. Server-side `search` keeps the
# picker usable with thousands of users (never ship the whole list to the client).
@router.get("/users", response_model=Page[UserRead], tags=["Users"])
async def list_users(
    search: str | None = Query(default=None, description="ILIKE over full_name, email, ldap_username."),
    is_active: bool | None = Query(default=None),
    role_code: list[RoleCode] | None = Query(
        default=None, description="Repeatable; a user matches if their role is any of the given codes."
    ),
    ids: str | None = Query(
        default=None, description="Comma-separated user UUIDs; returns exactly those, ignoring search/paging."
    ),
    pagination: PaginationParams = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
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
        if role_code:
            conditions.append(User.role_id.in_(select(Role.id).where(Role.code.in_([c.value for c in role_code]))))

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


@router.post(
    "/users", response_model=UserRead, status_code=status.HTTP_201_CREATED, dependencies=_admin_only, tags=["Users"]
)
async def create_user(
    payload: UserCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await role_crud.get(db, payload.role_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown role_id")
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
    obj = await user_crud.create(db, payload)
    await record_audit(
        db, user_id=current_user.id, action="user.create", entity_type="user", entity_id=obj.id,
        details={"email": obj.email},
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
    if "role_id" in changes and await role_crud.get(db, changes["role_id"]) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown role_id")
    if "email" in changes:
        clash = await db.execute(
            select(User.id).where(func.lower(User.email) == changes["email"].lower(), User.id != obj.id)
        )
        if clash.first() is not None:
            raise HTTPException(status.HTTP_409_CONFLICT, "A user with that email already exists.")
    # An admin must not be able to lock themselves out of the admin screen.
    if obj.id == current_user.id and (
        changes.get("is_active") is False or changes.get("role_id", obj.role_id) != obj.role_id
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "You cannot deactivate yourself or change your own role."
        )
    # Role changes are the hook for side effects (e.g. clearing role-specific
    # allocations); add them here, not in the generic CRUD layer.
    obj = await user_crud.update(db, obj, UserUpdate(**changes))
    await record_audit(
        db, user_id=current_user.id, action="user.update", entity_type="user", entity_id=obj.id,
        details={"fields": sorted(changes)},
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
