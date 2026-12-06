from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, status
from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.session import SESSION_COOKIE_NAME, decode_session_token
from app.models.access import (
    AccessAllData,
    AccessClassificationGrant,
    AccessGeographyGrant,
    AccessRegionGrant,
    AccessValueGrant,
    AccessVisibleOwner,
    RolePermission,
    SalesOrganization,
)
from app.models.engagement import Activity, Task
from app.models.lead import Lead, LeadClassificationValue
from app.models.opportunity import (
    Opportunity,
    OpportunityClassificationValue,
    OpportunityLineClassificationValue,
    OpportunityLineItem,
)
from app.models.order import CustomerOrder
from app.models.sales_structure import ClassificationValue, Geography, Region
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


# User Access History: how fresh users.last_seen_at is kept. One write per user per window, not one per request.
LAST_SEEN_EVERY = timedelta(minutes=5)


def _touch_last_seen(user: User) -> None:
    now = datetime.now(UTC)
    seen = user.last_seen_at
    if seen is not None and seen.tzinfo is None:  # SQLite returns naive UTC
        seen = seen.replace(tzinfo=UTC)
    if seen is None or now - seen >= LAST_SEEN_EVERY:
        user.last_seen_at = now


# Who may "Work as" another user (testing and simulating issues; not a sales feature): role administrators.
WORK_AS_PERMISSION = "admin.roles"


async def get_signed_in_user(request: Request, db: AsyncSession = Depends(get_db)) -> User:
    """The person who signed in, whoever they are working as. Only the Work as endpoints need this."""
    token = request.cookies.get(SESSION_COOKIE_NAME)
    claims = decode_session_token(token) if token else None
    if claims is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")

    user = await db.get(User, claims.user_id)
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")
    request.state.signed_in_user = user
    request.state.acting_as_id = claims.acting_as
    # The person at the keyboard was active, whoever they work as (get_db commits it with the request).
    _touch_last_seen(user)
    return user


async def get_current_user(
    request: Request,
    signed_in: User = Depends(get_signed_in_user),
    db: AsyncSession = Depends(get_db),
) -> User:
    """The user the request runs as: the signed-in user, or the user they "Work as". Working as someone is full
    impersonation (their permissions, data visibility, Home), so every screen behaves as it does for them.

    Checked on every request: if the signed-in user lost the Work as permission, or the target was deactivated,
    the request quietly runs as the signed-in user again."""
    acting_as = request.state.acting_as_id
    if acting_as is None or acting_as == signed_in.id:
        return signed_in
    if WORK_AS_PERMISSION not in await get_permissions(db, signed_in):
        return signed_in
    target = await db.get(User, acting_as)
    if target is None or not target.is_active:
        return signed_in
    return target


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
    geography_grants: dict[UUID | None, frozenset[UUID]] = field(default_factory=dict)  # org -> geographies
    region_grants: dict[UUID | None, frozenset[UUID]] = field(default_factory=dict)  # org -> regions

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
    # A geography covers every region in it; "every geography" (NULL) expands to the current ones, like "all values".
    geos: dict[UUID | None, set[UUID]] = {}
    regions: dict[UUID | None, set[UUID]] = {}
    rows = await db.execute(
        select(AccessGeographyGrant.sales_org_id, AccessGeographyGrant.geography_id)
        .where(AccessGeographyGrant.user_id == user.id)
    )
    geo_rows = rows.tuples().all()
    every: set[UUID] = set()
    if any(g is None for _, g in geo_rows):
        every = set((await db.execute(select(Geography.id))).scalars())
    for org, geo in geo_rows:
        geos.setdefault(org, set()).update(every if geo is None else {geo})
    for org, ids in geos.items():
        regions.setdefault(org, set()).update(
            (await db.execute(select(Region.id).where(Region.geography_id.in_(ids)))).scalars()
        )
    rows = await db.execute(
        select(AccessRegionGrant.sales_org_id, AccessRegionGrant.region_id).where(AccessRegionGrant.user_id == user.id)
    )
    for org, region in rows.tuples():
        regions.setdefault(org, set()).add(region)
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
        geography_grants={org: frozenset(v) for org, v in geos.items()},
        region_grants={org: frozenset(v) for org, v in regions.items()},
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
    def add(match: ColumnElement, org: UUID | None) -> None:
        visible.append(match if org is None else and_(match, _owned_in_org(model, org)))

    for org, values in scope.value_grants.items():
        add(carries_values(values), org)
    # Geography and region grants match the record's own location (a geography grant also lists its regions, so a
    # record with only a region set is covered too).
    for org, geos in scope.geography_grants.items():
        add(model.geography_id.in_(geos), org)
    for org, regions in scope.region_grants.items():
        add(model.region_id.in_(regions), org)
    return [or_(*visible)]


def _opportunity_carries(values: frozenset[UUID]) -> ColumnElement:
    """Any classification value: on the header, or on an active line (SBU, offering, product, or another line-level
    classification). A dropped line (LineStatus) grants no visibility."""
    on_line_values = select(OpportunityLineClassificationValue.line_item_id).where(
        OpportunityLineClassificationValue.value_id.in_(values)
    )
    on_lines = select(OpportunityLineItem.opportunity_id).where(
        or_(
            OpportunityLineItem.sbu_value_id.in_(values),
            OpportunityLineItem.offering_value_id.in_(values),
            OpportunityLineItem.product_value_id.in_(values),
            OpportunityLineItem.id.in_(on_line_values),
        ),
        OpportunityLineItem.status == "Active",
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
