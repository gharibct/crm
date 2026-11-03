from dataclasses import dataclass, field
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, status
from sqlalchemy import ColumnElement, false, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.session import SESSION_COOKIE_NAME, decode_session_token
from app.models.engagement import Activity, Task
from app.models.initiative import InitiativeContributor, SalesInitiative
from app.models.order import CustomerOrder
from app.models.sales_structure import Geography, Region, SalesTeam, SalesTeamMember
from app.models.users import Role, User
from app.schemas.enums import ContextType, RoleCode


@dataclass
class PaginationParams:
    skip: int = 0
    limit: int = 50


def pagination_params(
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> PaginationParams:
    return PaginationParams(skip=skip, limit=limit)


async def get_current_user(request: Request, db: AsyncSession = Depends(get_db)) -> User:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    user_id = decode_session_token(token) if token else None
    if user_id is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")

    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")

    return user


async def get_role_code(db: AsyncSession, user: User) -> RoleCode | None:
    role = await db.get(Role, user.role_id)
    if role is None:
        return None
    try:
        return RoleCode(role.code)
    except ValueError:
        return None


_FORBIDDEN = HTTPException(status.HTTP_403_FORBIDDEN, detail="Not authorized for this action.")


def require_role(*allowed_roles: RoleCode):
    """Raises 403 unless current_user.role.code is one of allowed_roles.

    Put it in a route's `dependencies=[...]` so it 403s before body validation.
    """

    async def dependency(
        current_user: User = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        if await get_role_code(db, current_user) not in allowed_roles:
            raise _FORBIDDEN
        return current_user

    return dependency


# --- Scope ---------------------------------------------------------------
#
# Roles say *what* a caller may do; scope says *which rows*. Every list query
# applies the scope conditions, and every by-id route calls the matching guard,
# so an id guessed from another user's data returns 404, not 200 or 403.
#
# CRM V1 rules (docs/REQUIREMENTS.md, "Visibility"):
# - ADMIN and SALES_HEAD see everything.
# - Everyone sees initiatives they own or contribute to, plus every initiative in a
#   geography / region they head (decision A2).
# - SALES_MANAGER also sees initiatives owned by members of the teams they manage
#   and initiatives attributed to those teams.
# - Accounts, contacts, sales structure, targets and configuration are shared
#   reference data, readable by every signed-in user.

OVERSIGHT_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD)
SELLING_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER, RoleCode.SALESPERSON)
# May hand a record to another owner, change Account Status / ownership / Strategic flag.
ASSIGNING_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER)
# Maintain Customer Orders (confirm / complete / cancel) besides the initiative owner.
ORDER_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER, RoleCode.FINANCE)
# Register Historical orders and see every order.
ORDER_OVERSIGHT_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.FINANCE)


@dataclass
class Scope:
    user_id: UUID
    role: RoleCode | None
    managed_team_ids: set[UUID] = field(default_factory=set)
    team_user_ids: set[UUID] = field(default_factory=set)  # members of managed teams
    headed_geography_ids: set[UUID] = field(default_factory=set)
    headed_region_ids: set[UUID] = field(default_factory=set)

    @property
    def is_oversight(self) -> bool:
        return self.role in OVERSIGHT_ROLES

    @property
    def is_manager(self) -> bool:
        return self.role == RoleCode.SALES_MANAGER

    @property
    def people(self) -> set[UUID]:
        """The caller plus, for a manager, their teams' members."""
        return self.team_user_ids | {self.user_id} if self.is_manager else {self.user_id}

    def can_manage_owner(self, owner_id: UUID) -> bool:
        """May change records owned by owner_id (oversight, the owner, or their manager)."""
        return self.is_oversight or owner_id == self.user_id or (self.is_manager and owner_id in self.team_user_ids)


async def build_scope(db: AsyncSession, user: User) -> Scope:
    scope = Scope(user_id=user.id, role=await get_role_code(db, user))
    if scope.is_oversight:
        return scope
    if scope.is_manager:
        scope.managed_team_ids = set(
            (await db.execute(select(SalesTeam.id).where(SalesTeam.manager_id == user.id))).scalars()
        )
        if scope.managed_team_ids:
            scope.team_user_ids = set(
                (
                    await db.execute(
                        select(SalesTeamMember.user_id).where(SalesTeamMember.team_id.in_(scope.managed_team_ids))
                    )
                ).scalars()
            )
    scope.headed_geography_ids = set((await db.execute(select(Geography.id).where(Geography.head_id == user.id))).scalars())
    scope.headed_region_ids = set((await db.execute(select(Region.id).where(Region.head_id == user.id))).scalars())
    return scope


async def get_scope(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> Scope:
    return await build_scope(db, current_user)


def initiative_scope_conditions(scope: Scope) -> list[ColumnElement]:
    if scope.is_oversight:
        return []
    if scope.role is None:
        return [false()]
    contributed = select(InitiativeContributor.initiative_id).where(InitiativeContributor.user_id == scope.user_id)
    visible = [SalesInitiative.owner_id == scope.user_id, SalesInitiative.id.in_(contributed)]
    if scope.headed_geography_ids:
        visible.append(SalesInitiative.geography_id.in_(scope.headed_geography_ids))
    if scope.headed_region_ids:
        visible.append(SalesInitiative.region_id.in_(scope.headed_region_ids))
    if scope.is_manager:
        if scope.managed_team_ids:
            visible.append(SalesInitiative.sales_team_id.in_(scope.managed_team_ids))
        if scope.team_user_ids:
            visible.append(SalesInitiative.owner_id.in_(scope.team_user_ids))
    return [or_(*visible)]


def visible_initiative_ids(scope: Scope):
    return select(SalesInitiative.id).where(*initiative_scope_conditions(scope))


def task_scope_conditions(scope: Scope) -> list[ColumnElement]:
    if scope.is_oversight:
        return []
    people = scope.people
    return [or_(Task.assignee_id.in_(people), Task.assigned_by.in_(people), Task.created_by.in_(people))]


def activity_scope_conditions(scope: Scope) -> list[ColumnElement]:
    """Account-level activities are visible to everyone (accounts are shared);
    initiative activities follow the initiative; plus anything the caller logged."""
    if scope.is_oversight:
        return []
    return [
        or_(
            Activity.owner_id.in_(scope.people),
            Activity.created_by == scope.user_id,
            Activity.context_type == ContextType.ACCOUNT.value,
            Activity.initiative_id.in_(visible_initiative_ids(scope)),
        )
    ]


def order_scope_conditions(scope: Scope) -> list[ColumnElement]:
    if scope.role in ORDER_OVERSIGHT_ROLES:
        return []
    if scope.role is None:
        return [false()]
    return [
        or_(
            CustomerOrder.salesperson_id.in_(scope.people),
            CustomerOrder.initiative_id.in_(visible_initiative_ids(scope)),
        )
    ]


def require_selling_role(scope: Scope) -> None:
    if scope.role not in SELLING_ROLES:
        raise _FORBIDDEN
