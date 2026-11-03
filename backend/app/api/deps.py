from dataclasses import dataclass, field
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, status
from sqlalchemy import ColumnElement, and_, false, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.session import SESSION_COOKIE_NAME, decode_session_token
from app.models.customers import Lead, SalesInterest
from app.models.engagement import Activity, Task
from app.models.opportunity import Opportunity, OpportunityContributor
from app.models.org import OrgUnit, OrgUnitMember
from app.models.users import Role, User
from app.schemas.enums import ContextType, OrgMemberRole, RoleCode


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


# --- Scope --------------------------------------------------------------
#
# Roles say *what* a caller may do; scope says *which rows*. Every list query
# applies the scope conditions, and every by-id route calls the matching guard,
# so an id guessed from another user's data returns 404, not 200 or 403.
#
# CRM rules (docs/REQUIREMENTS.md, "Visibility"):
# - ADMIN and SALES_HEAD see everything.
# - SALES_MANAGER sees records owned by their team (everyone in the units they
#   manage, sub-units included) and opportunities assigned to those units.
# - Everyone else sees what they own, and opportunities they contribute to.
# - Accounts, contacts, org units, targets and configuration are shared reference
#   data, readable by every signed-in user.

OVERSIGHT_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD)
SELLING_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER, RoleCode.SALESPERSON)
# May hand a record to another owner.
ASSIGNING_ROLES = (RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER)


def descendant_ids(units: list[OrgUnit], root_ids: set[UUID]) -> set[UUID]:
    """root_ids plus every unit below them (cycle-safe)."""
    children: dict[UUID | None, list[UUID]] = {}
    for unit in units:
        children.setdefault(unit.parent_id, []).append(unit.id)
    out: set[UUID] = set()
    stack = list(root_ids)
    while stack:
        current = stack.pop()
        if current in out:
            continue
        out.add(current)
        stack.extend(children.get(current, []))
    return out


@dataclass
class Scope:
    user_id: UUID
    role: RoleCode | None
    # Only filled for SALES_MANAGER.
    managed_unit_ids: set[UUID] = field(default_factory=set)
    team_user_ids: set[UUID] = field(default_factory=set)

    @property
    def is_oversight(self) -> bool:
        return self.role in OVERSIGHT_ROLES

    @property
    def is_manager(self) -> bool:
        return self.role == RoleCode.SALES_MANAGER

    def owner_conditions(self, owner_column) -> list[ColumnElement]:
        """Rows owned by the caller, or by their team for a manager."""
        if self.is_oversight:
            return []
        if self.is_manager:
            return [owner_column.in_(self.team_user_ids | {self.user_id})]
        return [owner_column == self.user_id]

    def can_manage_owner(self, owner_id: UUID) -> bool:
        """May change records owned by owner_id (oversight, the owner, or their manager)."""
        return self.is_oversight or owner_id == self.user_id or (self.is_manager and owner_id in self.team_user_ids)


async def build_scope(db: AsyncSession, user: User) -> Scope:
    scope = Scope(user_id=user.id, role=await get_role_code(db, user))
    if scope.is_manager:
        managed_roots = set(
            (
                await db.execute(
                    select(OrgUnitMember.org_unit_id).where(
                        OrgUnitMember.user_id == user.id, OrgUnitMember.member_role == OrgMemberRole.MANAGER.value
                    )
                )
            ).scalars()
        )
        units = list((await db.execute(select(OrgUnit))).scalars())
        scope.managed_unit_ids = descendant_ids(units, managed_roots)
        if scope.managed_unit_ids:
            scope.team_user_ids = set(
                (
                    await db.execute(
                        select(OrgUnitMember.user_id).where(OrgUnitMember.org_unit_id.in_(scope.managed_unit_ids))
                    )
                ).scalars()
            )
    return scope


async def get_scope(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> Scope:
    return await build_scope(db, current_user)


def opportunity_scope_conditions(scope: Scope) -> list[ColumnElement]:
    if scope.is_oversight:
        return []
    contributed = select(OpportunityContributor.opportunity_id).where(OpportunityContributor.user_id == scope.user_id)
    visible = [Opportunity.owner_id == scope.user_id, Opportunity.id.in_(contributed)]
    if scope.is_manager:
        if scope.managed_unit_ids:
            visible.append(Opportunity.org_unit_id.in_(scope.managed_unit_ids))
        if scope.team_user_ids:
            visible.append(Opportunity.owner_id.in_(scope.team_user_ids))
    elif scope.role is None:
        return [false()]
    return [or_(*visible)]


def lead_scope_conditions(scope: Scope) -> list[ColumnElement]:
    return scope.owner_conditions(Lead.owner_id) if scope.role else [false()]


def interest_scope_conditions(scope: Scope) -> list[ColumnElement]:
    return scope.owner_conditions(SalesInterest.owner_id) if scope.role else [false()]


def task_scope_conditions(scope: Scope) -> list[ColumnElement]:
    if scope.is_oversight:
        return []
    people = scope.team_user_ids | {scope.user_id} if scope.is_manager else {scope.user_id}
    return [or_(Task.assignee_id.in_(people), Task.created_by.in_(people))]


def activity_scope_conditions(scope: Scope) -> list[ColumnElement]:
    """Activities on a record the caller can see, plus any they logged."""
    if scope.is_oversight:
        return []

    def on(context: ContextType, model, conditions: list[ColumnElement]) -> ColumnElement:
        if not conditions:
            return Activity.context_type == context.value
        return and_(
            Activity.context_type == context.value,
            Activity.context_id.in_(select(model.id).where(*conditions)),
        )

    return [
        or_(
            Activity.created_by == scope.user_id,
            Activity.context_type == ContextType.ACCOUNT.value,
            on(ContextType.OPPORTUNITY, Opportunity, opportunity_scope_conditions(scope)),
            on(ContextType.LEAD, Lead, lead_scope_conditions(scope)),
            on(ContextType.INTEREST, SalesInterest, interest_scope_conditions(scope)),
        )
    ]


def require_selling_role(scope: Scope) -> None:
    if scope.role not in SELLING_ROLES:
        raise _FORBIDDEN
