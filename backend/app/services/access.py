"""Effective data visibility (docs/user-access-data-visibility.md, sections 5-10 and 14).

Authoritative rules: users.user_type / sales_org_id / reports_to_id / visibility_profile_id, Sales Organizations,
Data Visibility Profiles and Corporate Teams. Queries never walk the hierarchy; they read the flattened
access_* tables, which rebuild_effective_access() regenerates in the caller's transaction whenever one of those
rules changes. A full rebuild (rather than incremental patching) keeps removal immediate and leaves no stale row:
the commit that removes a grant also removes the access, and access kept through another grant is simply
re-derived. User counts are small, so this is one users query plus a few small ones.

Ordinary sales writes (owner change, new line items) never rebuild: records are matched by their current owner
and values at query time.

Effective visibility:
- Sales User: records owned by self and all direct/indirect reportees (editable, subject to role permissions),
  plus read-only grants from the profiles of self and all reportees (flowing upwards only), limited to the
  user's Sales Organization.
- Corporate User: read-only grants from the profiles of all active Corporate Teams they belong to (any org).
A profile grants, read-only and cumulatively, any Sales Structure dimension: single classification values (SBU,
Practice, Service Offering, Product, Vertical, ...), "all values" of a classification (expanded per request so later
values are covered), geographies (every region in them) or "all geographies", single regions, or all sales data. Seeing and editing every lead / opportunity is a role permission
(`lead.edit_all`, `opportunity.edit_all`), not a grant: see api/deps.Scope.edits_all.
- Unclassified user: own records only, until the Administrator classifies them.
Inactive users get no rows; inactive profiles and teams grant nothing.
"""

from collections import defaultdict
from dataclasses import dataclass
from uuid import UUID, uuid4

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.access import (
    AccessAllData,
    AccessClassificationGrant,
    AccessGeographyGrant,
    AccessRegionGrant,
    AccessValueGrant,
    AccessVisibleOwner,
    CorporateTeam,
    CorporateTeamMember,
    RolePermission,
    SalesOrganization,
    VisibilityProfile,
    VisibilityProfileClassification,
    VisibilityProfileGeography,
    VisibilityProfileRegion,
    VisibilityProfileValue,
)
from app.models.sales_structure import Classification, ClassificationValue, Geography, Region
from app.models.users import Role, User
from app.schemas.enums import UserType
from app.services.reference import unprocessable

# --- Rebuild ---------------------------------------------------------------------------------------


@dataclass(frozen=True)
class _Person:
    id: UUID
    user_type: str | None
    sales_org_id: UUID | None
    reports_to_id: UUID | None
    profile_id: UUID | None
    is_active: bool


def _subtree(root: UUID, children: dict[UUID, list[UUID]]) -> list[UUID]:
    """root and every direct and indirect reportee. Guarded against cycles, which validation already rejects."""
    seen = {root}
    order = [root]
    stack = [root]
    while stack:
        for child in children.get(stack.pop(), ()):
            if child not in seen:
                seen.add(child)
                order.append(child)
                stack.append(child)
    return order


async def rebuild_effective_access(db: AsyncSession) -> None:
    people = [
        _Person(*row)
        for row in (
            await db.execute(
                select(
                    User.id, User.user_type, User.sales_org_id, User.reports_to_id, User.visibility_profile_id,
                    User.is_active,
                )
            )
        ).tuples()
    ]
    active_orgs = set((await db.execute(select(SalesOrganization.id).where(SalesOrganization.is_active))).scalars())
    profiles: dict[UUID, bool] = {}  # active profile -> all sales data
    all_geo_profiles: set[UUID] = set()
    for pid, everything, all_geos in (
        await db.execute(
            select(VisibilityProfile.id, VisibilityProfile.all_data, VisibilityProfile.all_geographies)
            .where(VisibilityProfile.is_active)
        )
    ).tuples():
        profiles[pid] = everything
        if all_geos:
            all_geo_profiles.add(pid)
    profile_values: dict[UUID, set[UUID]] = defaultdict(set)
    value_rows = await db.execute(select(VisibilityProfileValue.profile_id, VisibilityProfileValue.value_id))
    for pid, vid in value_rows.tuples():
        if pid in profiles:
            profile_values[pid].add(vid)
    profile_classes: dict[UUID, set[UUID]] = defaultdict(set)  # "all values" of these classifications
    class_rows = await db.execute(
        select(VisibilityProfileClassification.profile_id, VisibilityProfileClassification.classification_id)
    )
    for pid, cid in class_rows.tuples():
        if pid in profiles:
            profile_classes[pid].add(cid)
    profile_geos: dict[UUID, set[UUID | None]] = defaultdict(set)  # None = every geography
    for pid in all_geo_profiles:
        profile_geos[pid].add(None)
    for pid, gid in (
        await db.execute(select(VisibilityProfileGeography.profile_id, VisibilityProfileGeography.geography_id))
    ).tuples():
        if pid in profiles:
            profile_geos[pid].add(gid)
    profile_regions: dict[UUID, set[UUID]] = defaultdict(set)
    for pid, rid in (
        await db.execute(select(VisibilityProfileRegion.profile_id, VisibilityProfileRegion.region_id))
    ).tuples():
        if pid in profiles:
            profile_regions[pid].add(rid)
    team_profiles: dict[UUID, set[UUID]] = defaultdict(set)  # corporate user -> active profiles of active teams
    for uid, pid in (
        await db.execute(
            select(CorporateTeamMember.user_id, CorporateTeam.visibility_profile_id)
            .join(CorporateTeam, CorporateTeam.id == CorporateTeamMember.team_id)
            .where(CorporateTeam.is_active, CorporateTeam.visibility_profile_id.is_not(None))
        )
    ).tuples():
        if pid in profiles:
            team_profiles[uid].add(pid)

    by_id = {p.id: p for p in people}
    children: dict[UUID, list[UUID]] = defaultdict(list)
    for p in people:
        # The hierarchy is walked through inactive managers too, so deactivating a manager doesn't cut the
        # managers above them off from that branch. Only sales users of the same org form the hierarchy.
        boss = by_id.get(p.reports_to_id) if p.reports_to_id else None
        if (
            p.user_type == UserType.SALES
            and boss is not None
            and boss.user_type == UserType.SALES
            and boss.sales_org_id == p.sales_org_id
        ):
            children[boss.id].append(p.id)

    owners: list[dict] = []
    grants: list[dict] = []
    class_grants: list[dict] = []
    geo_grants: list[dict] = []
    region_grants: list[dict] = []
    all_data: list[dict] = []
    for p in people:
        if not p.is_active:
            continue
        if p.user_type == UserType.SALES and p.sales_org_id in active_orgs:
            subtree = _subtree(p.id, children)
            owners.extend({"id": uuid4(), "user_id": p.id, "owner_id": o} for o in subtree)
            # Additional visibility flows upwards from active reportees' profiles, never down or sideways.
            granted = {by_id[o].profile_id for o in subtree if by_id[o].is_active and by_id[o].profile_id in profiles}
            org = p.sales_org_id
        else:
            # Unclassified, Corporate, or a Sales User whose organization is inactive: own records only.
            owners.append({"id": uuid4(), "user_id": p.id, "owner_id": p.id})
            granted = team_profiles.get(p.id, set()) if p.user_type == UserType.CORPORATE else set()
            org = None  # Corporate Team visibility is not limited to one Sales Organization.
        values = set().union(*(profile_values[g] for g in granted)) if granted else set()
        grants.extend({"id": uuid4(), "user_id": p.id, "value_id": v, "sales_org_id": org} for v in values)
        classes = set().union(*(profile_classes[g] for g in granted)) if granted else set()
        class_grants.extend(
            {"id": uuid4(), "user_id": p.id, "classification_id": c, "sales_org_id": org} for c in classes
        )
        geos = set().union(*(profile_geos[g] for g in granted)) if granted else set()
        if None in geos:
            geos = {None}  # every geography covers the single ones
        geo_grants.extend({"id": uuid4(), "user_id": p.id, "geography_id": g, "sales_org_id": org} for g in geos)
        regions = set().union(*(profile_regions[g] for g in granted)) if granted else set()
        region_grants.extend({"id": uuid4(), "user_id": p.id, "region_id": r, "sales_org_id": org} for r in regions)
        if any(profiles[g] for g in granted):
            all_data.append({"id": uuid4(), "user_id": p.id, "sales_org_id": org})

    for model in (
        AccessVisibleOwner, AccessValueGrant, AccessClassificationGrant, AccessGeographyGrant, AccessRegionGrant,
        AccessAllData,
    ):
        await db.execute(delete(model))
    for model, rows in (
        (AccessVisibleOwner, owners), (AccessValueGrant, grants), (AccessClassificationGrant, class_grants),
        (AccessGeographyGrant, geo_grants), (AccessRegionGrant, region_grants), (AccessAllData, all_data),
    ):
        if rows:
            await db.execute(insert(model), rows)
    await db.flush()


# --- Configuration validations (section 14) ----------------------------------------------------------


async def _reportee_ids(db: AsyncSession, user_id: UUID) -> list[UUID]:
    return list((await db.execute(select(User.id).where(User.reports_to_id == user_id))).scalars())


async def _headed_org(db: AsyncSession, user_id: UUID) -> SalesOrganization | None:
    return (
        await db.execute(select(SalesOrganization).where(SalesOrganization.head_user_id == user_id))
    ).scalar_one_or_none()


async def _team_count(db: AsyncSession, user_id: UUID) -> int:
    return len((await db.execute(select(CorporateTeamMember.id).where(CorporateTeamMember.user_id == user_id))).all())


async def _creates_cycle(db: AsyncSession, user_id: UUID, manager_id: UUID) -> bool:
    """True when user_id appears in manager_id's chain of managers (or is the manager itself)."""
    seen: set[UUID] = set()
    current: UUID | None = manager_id
    while current is not None and current not in seen:
        if current == user_id:
            return True
        seen.add(current)
        current = (await db.execute(select(User.reports_to_id).where(User.id == current))).scalar_one_or_none()
    return False


async def validate_user_access(
    db: AsyncSession,
    user: User | None,
    *,
    user_type: str | None,
    sales_org_id: UUID | None,
    reports_to_id: UUID | None,
    visibility_profile_id: UUID | None,
) -> None:
    """Checks a user's proposed classification. `user` is None on create. Raises 422 with a code."""
    user_id = user.id if user else None
    reportees = await _reportee_ids(db, user_id) if user_id else []
    headed = await _headed_org(db, user_id) if user_id else None
    teams = await _team_count(db, user_id) if user_id else 0

    if user_type != UserType.SALES:
        if sales_org_id or reports_to_id or visibility_profile_id:
            raise unprocessable(
                "Only Sales Users have a Sales Organization, a reporting manager or a Data Visibility Profile. "
                "Corporate Users get visibility through Corporate Teams.",
                "NOT_SALES_USER",
            )
        if reportees or headed:
            raise unprocessable(
                "This user heads a Sales Organization or has reportees: reassign them before changing the user type.",
                "USER_TYPE_IN_USE",
            )
        if user_type != UserType.CORPORATE and teams:
            raise unprocessable(
                "This user is a Corporate Team member: remove them from their teams first.", "USER_TYPE_IN_USE"
            )
        return

    if teams:
        raise unprocessable(
            "A Sales User cannot be a Corporate Team member: remove them from their teams first.", "USER_TYPE_IN_USE"
        )
    if sales_org_id is None:
        raise unprocessable("Select the user's Sales Organization.", "SALES_ORG_REQUIRED")
    org = await db.get(SalesOrganization, sales_org_id)
    if org is None or (not org.is_active and (user is None or user.sales_org_id != sales_org_id)):
        raise unprocessable("Select an active Sales Organization.", "SALES_ORG_REQUIRED")
    if headed and headed.id != sales_org_id:
        raise unprocessable(
            f"This user is the Sales Head of {headed.name}: assign another Sales Head there first.", "HEAD_OF_ORG"
        )
    if reportees and user is not None and user.sales_org_id != sales_org_id:
        raise unprocessable(
            "This user has reportees: reassign them before moving the user to another Sales Organization.",
            "CROSS_ORG_MANAGER",
        )

    if headed:
        if reports_to_id is not None:
            raise unprocessable("The Sales Head of an organization has no reporting manager.", "HEAD_OF_ORG")
    else:
        if reports_to_id is None:
            raise unprocessable(
                "Select the reporting manager (only the organization's Sales Head has none).", "REPORTS_TO_REQUIRED"
            )
        manager = await db.get(User, reports_to_id)
        if manager is None or not manager.is_active:
            raise unprocessable("The reporting manager must be an active user.", "REPORTS_TO_REQUIRED")
        if manager.user_type != UserType.SALES or manager.sales_org_id != sales_org_id:
            raise unprocessable(
                "The reporting manager must be a Sales User of the same Sales Organization.", "CROSS_ORG_MANAGER"
            )
        if user_id is not None and await _creates_cycle(db, user_id, reports_to_id):
            raise unprocessable("This reporting manager would create a circular reporting line.", "REPORTING_CYCLE")

    if visibility_profile_id is not None:
        profile = await db.get(VisibilityProfile, visibility_profile_id)
        kept = user is not None and user.visibility_profile_id == visibility_profile_id
        if profile is None or (not profile.is_active and not kept):
            raise unprocessable("Select an active Data Visibility Profile.", "PROFILE_INACTIVE")


async def assign_org_head(db: AsyncSession, org: SalesOrganization, head_user_id: UUID | None) -> list[User]:
    """Makes head_user_id the organization's Sales Head. The new head becomes a Sales User of the org with no
    reporting manager; the previous head (if any) now reports to the new head, so nobody is left without a
    manager. Returns the users changed (for audit). The caller sets org.head_user_id and rebuilds access."""
    if head_user_id == org.head_user_id:
        return []
    changed: list[User] = []
    if head_user_id is None:
        if org.head_user_id is not None and await _reportee_ids(db, org.head_user_id):
            raise unprocessable("The Sales Head has reportees: assign a new Sales Head instead.", "HEAD_OF_ORG")
        return changed
    head = await db.get(User, head_user_id)
    if head is None or not head.is_active:
        raise unprocessable("The Sales Head must be an active user.", "HEAD_OF_ORG")
    if head.user_type == UserType.CORPORATE:
        raise unprocessable("A Corporate User cannot head a Sales Organization.", "NOT_SALES_USER")
    if head.sales_org_id not in (None, org.id):
        raise unprocessable("The Sales Head must belong to this Sales Organization.", "CROSS_ORG_MANAGER")
    other = await _headed_org(db, head.id)
    if other is not None and other.id != org.id:
        raise unprocessable(f"This user already heads {other.name}.", "HEAD_OF_ORG")
    if head.user_type is None and await _team_count(db, head.id):
        raise unprocessable(
            "This user is a Corporate Team member: remove them from their teams first.", "USER_TYPE_IN_USE"
        )
    head.user_type, head.sales_org_id, head.reports_to_id = UserType.SALES.value, org.id, None
    changed.append(head)
    if org.head_user_id is not None:
        previous = await db.get(User, org.head_user_id)
        if previous is not None:
            previous.reports_to_id = head.id
            changed.append(previous)
    return changed


_PLACEMENT_FIELDS = ("user_type", "sales_org_id", "reports_to_id", "visibility_profile_id")


async def place_in_org(
    db: AsyncSession, org: SalesOrganization, user: User, *, reports_to_id: UUID | None, visibility_profile_id: UUID | None
) -> dict[str, list]:
    """Adds `user` to the organization's hierarchy (or moves them within it) as a Sales User. Only unclassified
    users and Sales Users can be placed: a Corporate User is moved in User Management, where their team memberships
    are visible. Returns the {field: [old, new]} changes for audit. The caller rebuilds access."""
    if user.user_type == UserType.CORPORATE:
        raise unprocessable(f"{user.full_name} is a Corporate User: change the user type in User Management first.",
                            "NOT_SALES_USER")
    await validate_user_access(db, user, user_type=UserType.SALES.value, sales_org_id=org.id,
                               reports_to_id=reports_to_id, visibility_profile_id=visibility_profile_id)
    return _set_placement(user, UserType.SALES.value, org.id, reports_to_id, visibility_profile_id)


async def remove_from_org(db: AsyncSession, org: SalesOrganization, user: User) -> dict[str, list]:
    """Takes `user` out of the organization's hierarchy: they become unclassified (own records only) and lose their
    Data Visibility Profile. The Sales Head and anyone with reportees must be replaced / reassigned first so the
    hierarchy never has a gap."""
    if org.head_user_id == user.id:
        raise unprocessable("This user is the Sales Head: assign another Sales Head before removing them.",
                            "HEAD_OF_ORG")
    if await _reportee_ids(db, user.id):
        raise unprocessable("This user has reportees: move them to another manager before removing this user.",
                            "HAS_REPORTEES")
    return _set_placement(user, None, None, None, None)


def _set_placement(user: User, user_type, sales_org_id, reports_to_id, profile_id) -> dict[str, list]:
    new = dict(zip(_PLACEMENT_FIELDS, (user_type, sales_org_id, reports_to_id, profile_id), strict=True))
    delta = {}
    for name, value in new.items():
        old = getattr(user, name)
        if old != value:
            delta[name] = [str(old) if old is not None else None, str(value) if value is not None else None]
            setattr(user, name, value)
    return delta


async def validate_team_members(db: AsyncSession, user_ids: list[UUID]) -> None:
    if len(set(user_ids)) != len(user_ids):
        raise unprocessable("A user is listed twice in the team.", "DUPLICATE_MEMBER")
    if not user_ids:
        return
    users = {u.id: u for u in (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars()}
    for uid in user_ids:
        user = users.get(uid)
        if user is None or not user.is_active:
            raise unprocessable("Team members must be active users.", "NOT_CORPORATE_USER")
        if user.user_type != UserType.CORPORATE:
            raise unprocessable(f"{user.full_name} is not a Corporate User.", "NOT_CORPORATE_USER")


async def validate_team_profile(db: AsyncSession, profile_id: UUID | None, *, current: UUID | None = None) -> None:
    if profile_id is None:
        return
    profile = await db.get(VisibilityProfile, profile_id)
    if profile is None or (not profile.is_active and profile_id != current):
        raise unprocessable("Select an active Data Visibility Profile.", "PROFILE_INACTIVE")
    if profile.hierarchy_visibility:
        raise unprocessable(
            "Hierarchy visibility does not apply to Corporate Teams: select a profile without it.", "HIERARCHY_PROFILE"
        )


async def visibility_classifications(db: AsyncSession, codes: list[str]) -> dict[str, UUID]:
    """Classification code -> id for "all values" grants. Raises 422 for an unknown code."""
    if len(set(codes)) != len(codes):
        raise unprocessable("A classification is listed twice.", "DUPLICATE_VALUE")
    rows = await db.execute(select(Classification.code, Classification.id).where(Classification.code.in_(codes)))
    found = dict(rows.tuples().all())
    if any(c not in found for c in codes):
        raise unprocessable("Additional visibility can only list Sales Structure classifications.", "INVALID_VALUE")
    return found


async def _check_ids(db: AsyncSession, model, ids: list[UUID], what: str) -> None:
    if len(set(ids)) != len(ids):
        raise unprocessable(f"A {what} is listed twice.", "DUPLICATE_VALUE")
    if ids and len((await db.execute(select(model.id).where(model.id.in_(ids)))).all()) != len(ids):
        raise unprocessable(f"Additional visibility lists an unknown {what}.", "INVALID_VALUE")


async def validate_profile(
    db: AsyncSession,
    profile: VisibilityProfile | None,
    *,
    hierarchy_visibility: bool,
    value_ids: list[UUID],
    geography_ids: list[UUID] = (),
    region_ids: list[UUID] = (),
) -> None:
    await _check_ids(db, ClassificationValue, list(value_ids), "value")
    await _check_ids(db, Geography, list(geography_ids), "geography")
    await _check_ids(db, Region, list(region_ids), "region")
    if profile is not None and hierarchy_visibility:
        used = (
            await db.execute(
                select(CorporateTeam.name).where(CorporateTeam.visibility_profile_id == profile.id).limit(1)
            )
        ).scalar_one_or_none()
        if used:
            raise unprocessable(
                f"Corporate Team {used} uses this profile, and hierarchy visibility does not apply to Corporate Teams.",
                "HIERARCHY_PROFILE",
            )


# --- Hierarchy helpers (read side) ------------------------------------------------------------------


async def managers_above(db: AsyncSession, user_id: UUID) -> list[UUID]:
    """The user's reporting managers, direct first, up to the Sales Head (active ones only)."""
    out: list[UUID] = []
    seen = {user_id}
    current = (await db.execute(select(User.reports_to_id).where(User.id == user_id))).scalar_one_or_none()
    while current is not None and current not in seen:
        seen.add(current)
        manager_id, active = (await db.execute(select(User.reports_to_id, User.is_active).where(User.id == current))).one()
        if active:
            out.append(current)
        current = manager_id
    return out


async def manager_names(db: AsyncSession, user_ids) -> dict[UUID, str]:
    """user id -> their direct reporting manager's name ("" when none)."""
    wanted = {u for u in user_ids if u}
    if not wanted:
        return {}
    boss = User.__table__.alias("boss")
    rows = await db.execute(
        select(User.id, boss.c.full_name).join(boss, boss.c.id == User.reports_to_id).where(User.id.in_(wanted))
    )
    return dict(rows.tuples().all())


async def branches(db: AsyncSession) -> dict[UUID, set[UUID]]:
    """Every Sales User -> themselves and all their direct / indirect reportees (inactive ones included, so a
    branch keeps its history). Used to roll figures up by reporting manager."""
    rows = (
        await db.execute(select(User.id, User.reports_to_id).where(User.user_type == UserType.SALES.value))
    ).tuples().all()
    children: dict[UUID, list[UUID]] = defaultdict(list)
    for uid, boss in rows:
        if boss:
            children[boss].append(uid)
    return {uid: set(_subtree(uid, children)) for uid, _ in rows}


async def users_with_permission(db: AsyncSession, permission: str) -> list[UUID]:
    """Active users whose (active) role has the permission: the recipient resolver for role-addressed notices."""
    rows = await db.execute(
        select(User.id)
        .join(Role, Role.id == User.role_id)
        .join(RolePermission, RolePermission.role_id == Role.id)
        .where(RolePermission.permission_code == permission, Role.is_active, User.is_active)
    )
    return list(rows.scalars())
