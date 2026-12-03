from dataclasses import dataclass, field
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, status
from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.session import SESSION_COOKIE_NAME, decode_session_token
from app.models.access import (
    AccessAllData,
    AccessClassificationGrant,
    AccessValueGrant,
    AccessVisibleOwner,
    RolePermission,
    SalesOrganization,
)
from app.models.engagement import Activity, Task
from app.models.lead import Lead, LeadClassificationValue
from app.models.opportunity import Opportunity, OpportunityClassificationValue, OpportunityLineItem
from app.models.order import CustomerOrder
from app.models.sales_structure import ClassificationValue
from app.models.users import Role, User
from app.schemas.enums import ContextType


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


_FORBIDDEN = HTTPException(status.HTTP_403_FORBIDDEN, detail="Not authorized for this action.")


async def get_permissions(db: AsyncSession, user: User) -> frozenset[str]:
    """The permissions of the user's role (core/permissions.py); none when the role is inactive or missing."""
    role = await db.get(Role, user.role_id)
    if role is None or not role.is_active:
        return frozenset()
    rows = await db.execute(select(RolePermission.permission_code).where(RolePermission.role_id == role.id))
    return frozenset(rows.scalars())


def require_permission(*codes: str):
    """Raises 403 unless the user's role has ALL of `codes`.

    Put it in a route's (or router's) `dependencies=[...]` so it 403s before body validation. A permission says
    what a user may do; which records they may do it on is the Scope below."""

    async def dependency(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> User:
        granted = await get_permissions(db, current_user)
        if any(code not in granted for code in codes):
            raise _FORBIDDEN
        return current_user

    return dependency


def require_any_permission(*codes: str):
    """Raises 403 unless the user's role has at least one of `codes`."""

    async def dependency(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> User:
        if not set(codes) & await get_permissions(db, current_user):
            raise _FORBIDDEN
        return current_user

    return dependency


# --- Scope ---------------------------------------------------------------
#
# Permissions say *what* a caller may do; scope says *which rows* (docs/user-access-data-visibility.md).
# Every list query applies the scope conditions, and every by-id route calls the matching guard, so an id
# guessed from another user's data returns 404, not 200 or 403.
#
# Visibility comes only from the flattened access tables (services/access.py):
# - access_visible_owners: records owned by the caller and all their direct / indirect reportees. Only these
#   may be changed (with the role permission): the caller's own reporting branch.
# - access_all_data / access_value_grants: read-only extra visibility from Data Visibility Profiles (a Sales
#   User's own and reportees', within their Sales Organization) or Corporate Teams (any organization).
# No role sees everything by itself: an Administrator without a grant administers without sales data.
# Accounts, contacts, sales structure, targets and configuration stay shared reference data.


@dataclass
class Scope:
    user_id: UUID
    permissions: frozenset[str] = frozenset()
    user_type: str | None = None
    sales_org_id: UUID | None = None
    is_org_head: bool = False
    owner_ids: frozenset[UUID] = frozenset()  # self + all reportees (access_visible_owners)
    direct_reportee_ids: frozenset[UUID] = frozenset()
    all_data_orgs: frozenset[UUID | None] = frozenset()  # None = every organization
    value_grants: dict[UUID | None, frozenset[UUID]] = field(default_factory=dict)  # org (None = any) -> values

    def can(self, permission: str) -> bool:
        return permission in self.permissions

    def require(self, permission: str) -> None:
        if permission not in self.permissions:
            raise _FORBIDDEN

    @property
    def people(self) -> frozenset[UUID]:
        """The caller and every direct / indirect reportee."""
        return self.owner_ids or frozenset({self.user_id})

    @property
    def reportee_ids(self) -> frozenset[UUID]:
        return self.people - {self.user_id}

    @property
    def has_reportees(self) -> bool:
        return bool(self.reportee_ids)

    def edits_all(self, label: str) -> bool:
        """`<label>.edit_all` (leads, opportunities): sees and edits every record of that kind, whoever owns it.
        A role permission, so the Administrator can be given full sales access without a place in the hierarchy."""
        return self.can(f"{label}.edit_all")

    @property
    def sees_all(self) -> bool:
        """Read access to every sales record of every organization: an all-data Corporate Team grant, or the
        permission to see and edit all opportunities (the dashboards are built on opportunities)."""
        return None in self.all_data_orgs or self.edits_all("opportunity")

    @property
    def whole_org(self) -> bool:
        """Sees a whole organization: its Sales Head, or an all-data grant. Company-level figures apply."""
        return self.is_org_head or bool(self.all_data_orgs) or self.edits_all("opportunity")

    def can_manage_owner(self, owner_id: UUID | None) -> bool:
        """May change records owned by owner_id: own reporting branch only. Grants never allow changes."""
        return owner_id is not None and owner_id in self.people


async def build_scope(db: AsyncSession, user: User) -> Scope:
    owners = frozenset(
        (await db.execute(select(AccessVisibleOwner.owner_id).where(AccessVisibleOwner.user_id == user.id))).scalars()
    )
    direct = frozenset((await db.execute(select(User.id).where(User.reports_to_id == user.id))).scalars())
    head = (
        await db.execute(select(SalesOrganization.id).where(SalesOrganization.head_user_id == user.id))
    ).scalar_one_or_none()
    all_orgs = frozenset(
        (await db.execute(select(AccessAllData.sales_org_id).where(AccessAllData.user_id == user.id))).scalars()
    )
    grants: dict[UUID | None, set[UUID]] = {}
    rows = await db.execute(
        select(AccessValueGrant.sales_org_id, AccessValueGrant.value_id).where(AccessValueGrant.user_id == user.id)
    )
    for org, value in rows.tuples():
        grants.setdefault(org, set()).add(value)
    # "All values" of a classification (e.g. every Product) expands here, per request, so a value added to Sales
    # Structure later is covered without rebuilding the access tables.
    rows = await db.execute(
        select(AccessClassificationGrant.sales_org_id, ClassificationValue.id)
        .join(ClassificationValue, ClassificationValue.classification_id == AccessClassificationGrant.classification_id)
        .where(AccessClassificationGrant.user_id == user.id)
    )
    for org, value in rows.tuples():
        grants.setdefault(org, set()).add(value)
    return Scope(
        user_id=user.id,
        permissions=await get_permissions(db, user),
        user_type=user.user_type,
        sales_org_id=user.sales_org_id,
        is_org_head=head is not None,
        owner_ids=owners,
        direct_reportee_ids=direct & owners,
        all_data_orgs=all_orgs,
        value_grants={org: frozenset(v) for org, v in grants.items()},
    )


async def get_scope(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> Scope:
    return await build_scope(db, current_user)


def _owned_in_org(model, org_id: UUID) -> ColumnElement:
    return model.owner_id.in_(select(User.id).where(User.sales_org_id == org_id))


def _sales_visibility(scope: Scope, model, carries_values, label: str) -> list[ColumnElement]:
    """The shared visibility rule of Leads and Opportunities: own branch, plus read-only grants, or everything with
    the `<label>.edit_all` permission. IN subqueries (never joins), so a record reachable through several grants is
    returned once and totals are not inflated."""
    if None in scope.all_data_orgs or scope.edits_all(label):
        return []
    visible: list[ColumnElement] = [model.owner_id.in_(scope.people)]
    visible += [_owned_in_org(model, org) for org in scope.all_data_orgs]
    for org, values in scope.value_grants.items():
        match = carries_values(values)
        visible.append(match if org is None else and_(match, _owned_in_org(model, org)))
    return [or_(*visible)]


def _opportunity_carries(values: frozenset[UUID]) -> ColumnElement:
    on_lines = select(OpportunityLineItem.opportunity_id).where(
        or_(OpportunityLineItem.offering_value_id.in_(values), OpportunityLineItem.product_value_id.in_(values)),
        OpportunityLineItem.status == "Active",  # a dropped line (LineStatus) grants no visibility
    )
    on_header = select(OpportunityClassificationValue.opportunity_id).where(
        OpportunityClassificationValue.value_id.in_(values)
    )
    return or_(Opportunity.id.in_(on_lines), Opportunity.id.in_(on_header))


def _lead_carries(values: frozenset[UUID]) -> ColumnElement:
    return Lead.id.in_(select(LeadClassificationValue.lead_id).where(LeadClassificationValue.value_id.in_(values)))


def opportunity_scope_conditions(scope: Scope) -> list[ColumnElement]:
    return _sales_visibility(scope, Opportunity, _opportunity_carries, "opportunity")


def lead_scope_conditions(scope: Scope) -> list[ColumnElement]:
    return _sales_visibility(scope, Lead, _lead_carries, "lead")


def visible_opportunity_ids(scope: Scope):
    return select(Opportunity.id).where(*opportunity_scope_conditions(scope))


def visible_lead_ids(scope: Scope):
    return select(Lead.id).where(*lead_scope_conditions(scope))


# Tasks and activities keep interim rules until their own visibility phase (people = own reporting branch).
def task_scope_conditions(scope: Scope) -> list[ColumnElement]:
    people = scope.people
    return [or_(Task.assignee_id.in_(people), Task.assigned_by.in_(people), Task.created_by.in_(people))]


def activity_scope_conditions(scope: Scope) -> list[ColumnElement]:
    """Account-level activities are visible to everyone (accounts are shared); lead / opportunity activities
    follow that record; plus anything the caller's branch owns or the caller logged."""
    return [
        or_(
            Activity.owner_id.in_(scope.people),
            Activity.created_by == scope.user_id,
            Activity.context_type == ContextType.ACCOUNT.value,
            Activity.lead_id.in_(visible_lead_ids(scope)),
            Activity.opportunity_id.in_(visible_opportunity_ids(scope)),
        )
    ]


def order_scope_conditions(scope: Scope) -> list[ColumnElement]:
    if scope.can("order.view_all"):
        return []
    return [
        or_(
            CustomerOrder.salesperson_id.in_(scope.people),
            CustomerOrder.opportunity_id.in_(visible_opportunity_ids(scope)),
        )
    ]
