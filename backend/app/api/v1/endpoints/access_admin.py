"""Administration of data visibility (docs/user-access-data-visibility.md): Sales Organizations, Data Visibility
Profiles and Corporate Teams. Rules and validations live in services/access.py; every write rebuilds the effective
access in the same transaction (removal is immediate) and is audited with previous / new values."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_any_permission, require_permission
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.access import (
    CorporateTeam,
    CorporateTeamMember,
    SalesOrganization,
    VisibilityProfile,
    VisibilityProfileClassification,
    VisibilityProfileGeography,
    VisibilityProfileRegion,
    VisibilityProfileValue,
)
from app.models.sales_structure import Classification, ClassificationValue, Geography, Region
from app.models.users import Role, User
from app.schemas.access import (
    CorporateTeamCreate,
    CorporateTeamRead,
    CorporateTeamUpdate,
    HierarchyNode,
    OrgMemberAdd,
    OrgMemberUpdate,
    ProfilePlaceRead,
    ProfileValueRead,
    SalesOrganizationCreate,
    SalesOrganizationDetail,
    SalesOrganizationRead,
    SalesOrganizationUpdate,
    TeamMemberRead,
    VisibilityProfileCreate,
    VisibilityProfileRead,
    VisibilityProfileUpdate,
)
from app.schemas.enums import UserType
from app.services import access as svc
from app.services.reference import unprocessable, user_names

router = APIRouter(tags=["Access administration"])

_org_admin = [Depends(require_permission("admin.sales_org"))]
_profile_admin = [Depends(require_permission("admin.visibility_profiles"))]
_team_admin = [Depends(require_permission("admin.corporate_teams"))]
# The User Management screen picks organizations and profiles too; the Sales Organization screen picks profiles.
_org_readers = [Depends(require_any_permission("admin.sales_org", "admin.users"))]
_profile_readers = [Depends(require_any_permission(
    "admin.visibility_profiles", "admin.users", "admin.corporate_teams", "admin.sales_org",
))]


def _now() -> datetime:
    return datetime.now(UTC)


def _not_found(what: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found")


async def _code_taken(db: AsyncSession, model, code: str, exclude: UUID | None = None) -> bool:
    stmt = select(model.id).where(func.upper(model.code) == code.upper())
    if exclude:
        stmt = stmt.where(model.id != exclude)
    return await db.scalar(stmt) is not None


async def _audit(db: AsyncSession, user: User, action: str, entity_type: str, entity_id: UUID, details: dict) -> None:
    await record_audit(db, user_id=user.id, action=action, entity_type=entity_type, entity_id=entity_id, details=details)


def _apply(obj, changes: dict) -> None:
    for name, value in changes.items():
        setattr(obj, name, value.strip() if name == "name" and isinstance(value, str) else value)
    obj.updated_at = _now()


def _drop_null_required(changes: dict, required: tuple[str, ...]) -> dict:
    return {k: v for k, v in changes.items() if not (k in required and v is None)}


# --- Sales Organizations -----------------------------------------------------------------------


async def _org_reads(db: AsyncSession, orgs: list[SalesOrganization]) -> list[SalesOrganizationRead]:
    names = await user_names(db, [o.head_user_id for o in orgs])
    counts = dict((await db.execute(
        select(User.sales_org_id, func.count()).where(User.user_type == UserType.SALES.value).group_by(User.sales_org_id)
    )).tuples().all())
    return [
        SalesOrganizationRead.model_validate(o).model_copy(
            update={"head_name": names.get(o.head_user_id, ""), "member_count": counts.get(o.id, 0)}
        )
        for o in orgs
    ]


async def _org_detail(db: AsyncSession, org: SalesOrganization) -> SalesOrganizationDetail:
    read = (await _org_reads(db, [org]))[0]
    rows = (await db.execute(
        select(User, Role.name, VisibilityProfile.name)
        .join(Role, Role.id == User.role_id)
        .outerjoin(VisibilityProfile, VisibilityProfile.id == User.visibility_profile_id)
        .where(User.sales_org_id == org.id, User.user_type == UserType.SALES.value)
        .order_by(User.full_name)
    )).tuples().all()
    members = [
        HierarchyNode(user_id=u.id, full_name=u.full_name, job_title=u.job_title, role_name=role or "",
                      reports_to_id=u.reports_to_id, is_active=u.is_active, visibility_profile_id=u.visibility_profile_id,
                      visibility_profile_name=profile or "")
        for u, role, profile in rows
    ]
    return SalesOrganizationDetail(**read.model_dump(), members=members)


async def _get_org(db: AsyncSession, org_id: UUID) -> SalesOrganization:
    org = await db.get(SalesOrganization, org_id)
    if org is None:
        raise _not_found("Sales Organization")
    return org


@router.get("/sales-organizations", response_model=list[SalesOrganizationRead], dependencies=_org_readers)
async def list_sales_organizations(db: AsyncSession = Depends(get_db)):
    orgs = list((await db.execute(select(SalesOrganization).order_by(SalesOrganization.name))).scalars())
    return await _org_reads(db, orgs)


@router.get("/sales-organizations/{org_id}", response_model=SalesOrganizationDetail, dependencies=_org_readers)
async def get_sales_organization(org_id: UUID, db: AsyncSession = Depends(get_db)):
    return await _org_detail(db, await _get_org(db, org_id))


@router.post("/sales-organizations", response_model=SalesOrganizationDetail, status_code=201, dependencies=_org_admin)
async def create_sales_organization(
    payload: SalesOrganizationCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, SalesOrganization, payload.code):
        raise HTTPException(status.HTTP_409_CONFLICT, "That organization code already exists.")
    now = _now()
    org = SalesOrganization(id=uuid4(), code=payload.code, name=payload.name.strip(), description=payload.description,
                            head_user_id=None, is_active=payload.is_active, created_at=now, updated_at=now)
    db.add(org)
    await db.flush()
    changed = await svc.assign_org_head(db, org, payload.head_user_id) if payload.head_user_id else []
    org.head_user_id = payload.head_user_id
    await db.flush()
    await svc.rebuild_effective_access(db)
    await _audit(db, current_user, "sales_org.create", "sales_org", org.id,
                 {"code": org.code, "head_user_id": str(org.head_user_id) if org.head_user_id else None,
                  "users_changed": [str(u.id) for u in changed]})
    return await _org_detail(db, org)


@router.patch("/sales-organizations/{org_id}", response_model=SalesOrganizationDetail, dependencies=_org_admin)
async def update_sales_organization(
    org_id: UUID, payload: SalesOrganizationUpdate, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    org = await _get_org(db, org_id)
    changes = _drop_null_required(payload.model_dump(exclude_unset=True), ("code", "name", "is_active"))
    if changes.get("code") and await _code_taken(db, SalesOrganization, changes["code"], org.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "That organization code already exists.")
    delta = diff(org, changes)
    changed: list[User] = []
    if "head_user_id" in delta:
        changed = await svc.assign_org_head(db, org, changes["head_user_id"])
    _apply(org, changes)
    await db.flush()
    if delta:
        await svc.rebuild_effective_access(db)
        await _audit(db, current_user, "sales_org.update", "sales_org", org.id,
                     {"changes": delta, "users_changed": [str(u.id) for u in changed]})
    return await _org_detail(db, org)


# Hierarchy members: the same rules as User Management (services/access.validate_user_access), edited in place on
# the Sales Organization screen. Audited on the user, like a User Management change.


async def _get_member(db: AsyncSession, org: SalesOrganization, user_id: UUID) -> User:
    user = await db.get(User, user_id)
    if user is None or user.sales_org_id != org.id or user.user_type != UserType.SALES:
        raise _not_found("Member")
    return user


async def _member_changed(db: AsyncSession, current_user: User, org: SalesOrganization, user: User, action: str,
                          delta: dict) -> SalesOrganizationDetail:
    await db.flush()
    if delta:
        await svc.rebuild_effective_access(db)
        await _audit(db, current_user, action, "user", user.id, {"sales_org_id": str(org.id), "changes": delta})
    return await _org_detail(db, org)


@router.post("/sales-organizations/{org_id}/members", response_model=SalesOrganizationDetail, status_code=201,
             dependencies=_org_admin)
async def add_org_member(
    org_id: UUID, payload: OrgMemberAdd, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    org = await _get_org(db, org_id)
    user = await db.get(User, payload.user_id)
    if user is None or not user.is_active:
        raise unprocessable("Select an active user.", "USER_INACTIVE")
    if user.sales_org_id == org.id and user.user_type == UserType.SALES:
        raise HTTPException(status.HTTP_409_CONFLICT, f"{user.full_name} is already in this organization.")
    delta = await svc.place_in_org(db, org, user, reports_to_id=payload.reports_to_id,
                                   visibility_profile_id=payload.visibility_profile_id)
    return await _member_changed(db, current_user, org, user, "sales_org.member_add", delta)


@router.patch("/sales-organizations/{org_id}/members/{user_id}", response_model=SalesOrganizationDetail,
              dependencies=_org_admin)
async def update_org_member(
    org_id: UUID, user_id: UUID, payload: OrgMemberUpdate, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    org = await _get_org(db, org_id)
    user = await _get_member(db, org, user_id)
    changes = payload.model_dump(exclude_unset=True)
    delta = await svc.place_in_org(
        db, org, user, reports_to_id=changes.get("reports_to_id", user.reports_to_id),
        visibility_profile_id=changes.get("visibility_profile_id", user.visibility_profile_id),
    )
    return await _member_changed(db, current_user, org, user, "sales_org.member_update", delta)


@router.delete("/sales-organizations/{org_id}/members/{user_id}", response_model=SalesOrganizationDetail,
               dependencies=_org_admin)
async def remove_org_member(
    org_id: UUID, user_id: UUID, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    org = await _get_org(db, org_id)
    user = await _get_member(db, org, user_id)
    delta = await svc.remove_from_org(db, org, user)
    return await _member_changed(db, current_user, org, user, "sales_org.member_remove", delta)


# --- Data Visibility Profiles --------------------------------------------------------------------


async def _profile_reads(db: AsyncSession, profiles: list[VisibilityProfile]) -> list[VisibilityProfileRead]:
    ids = [p.id for p in profiles]
    values: dict[UUID, list[ProfileValueRead]] = {i: [] for i in ids}
    if ids:
        rows = await db.execute(
            select(VisibilityProfileValue.profile_id, ClassificationValue.id, ClassificationValue.name,
                   Classification.code, Classification.name)
            .join(ClassificationValue, ClassificationValue.id == VisibilityProfileValue.value_id)
            .join(Classification, Classification.id == ClassificationValue.classification_id)
            .where(VisibilityProfileValue.profile_id.in_(ids))
            .order_by(Classification.sort_order, ClassificationValue.sort_order, ClassificationValue.name)
        )
        for pid, vid, vname, ccode, cname in rows.tuples():
            values[pid].append(ProfileValueRead(value_id=vid, value_name=vname, classification_code=ccode,
                                                classification_name=cname))
    whole: dict[UUID, list[str]] = {i: [] for i in ids}
    if ids:
        rows = await db.execute(
            select(VisibilityProfileClassification.profile_id, Classification.code)
            .join(Classification, Classification.id == VisibilityProfileClassification.classification_id)
            .where(VisibilityProfileClassification.profile_id.in_(ids)).order_by(Classification.sort_order)
        )
        for pid, ccode in rows.tuples():
            whole[pid].append(ccode)
    geos: dict[UUID, list[ProfilePlaceRead]] = {i: [] for i in ids}
    regions: dict[UUID, list[ProfilePlaceRead]] = {i: [] for i in ids}
    if ids:
        rows = await db.execute(
            select(VisibilityProfileGeography.profile_id, Geography.id, Geography.name)
            .join(Geography, Geography.id == VisibilityProfileGeography.geography_id)
            .where(VisibilityProfileGeography.profile_id.in_(ids)).order_by(Geography.name)
        )
        for pid, gid, name in rows.tuples():
            geos[pid].append(ProfilePlaceRead(id=gid, name=name))
        rows = await db.execute(
            select(VisibilityProfileRegion.profile_id, Region.id, Region.name, Region.geography_id)
            .join(Region, Region.id == VisibilityProfileRegion.region_id)
            .where(VisibilityProfileRegion.profile_id.in_(ids)).order_by(Region.name)
        )
        for pid, rid, name, gid in rows.tuples():
            regions[pid].append(ProfilePlaceRead(id=rid, name=name, geography_id=gid))
    users = dict((await db.execute(
        select(User.visibility_profile_id, func.count()).where(User.visibility_profile_id.is_not(None))
        .group_by(User.visibility_profile_id)
    )).tuples().all())
    teams = dict((await db.execute(
        select(CorporateTeam.visibility_profile_id, func.count()).where(CorporateTeam.visibility_profile_id.is_not(None))
        .group_by(CorporateTeam.visibility_profile_id)
    )).tuples().all())
    return [
        VisibilityProfileRead.model_validate(p).model_copy(
            update={"values": values[p.id], "all_value_classifications": whole[p.id], "geographies": geos[p.id],
                    "regions": regions[p.id], "user_count": users.get(p.id, 0), "team_count": teams.get(p.id, 0)}
        )
        for p in profiles
    ]


async def _get_profile(db: AsyncSession, profile_id: UUID) -> VisibilityProfile:
    profile = await db.get(VisibilityProfile, profile_id)
    if profile is None:
        raise _not_found("Data Visibility Profile")
    return profile


async def _set_values(db: AsyncSession, profile: VisibilityProfile, value_ids: list[UUID]) -> dict:
    before = set((await db.execute(
        select(VisibilityProfileValue.value_id).where(VisibilityProfileValue.profile_id == profile.id)
    )).scalars())
    after = set(value_ids)
    await db.execute(delete(VisibilityProfileValue).where(VisibilityProfileValue.profile_id == profile.id))
    for vid in sorted(after):
        db.add(VisibilityProfileValue(id=uuid4(), profile_id=profile.id, value_id=vid))
    await db.flush()
    return {"added": sorted(str(v) for v in after - before), "removed": sorted(str(v) for v in before - after)}


async def _set_links(db: AsyncSession, profile: VisibilityProfile, model, column: str, ids: list[UUID]) -> dict:
    """Replaces the profile's geographies or regions; returns the added / removed ids for audit."""
    col = getattr(model, column)
    before = set((await db.execute(select(col).where(model.profile_id == profile.id))).scalars())
    after = set(ids)
    await db.execute(delete(model).where(model.profile_id == profile.id))
    for i in sorted(after):
        db.add(model(id=uuid4(), profile_id=profile.id, **{column: i}))
    await db.flush()
    return {"added": sorted(str(v) for v in after - before), "removed": sorted(str(v) for v in before - after)}


async def _set_whole_classifications(db: AsyncSession, profile: VisibilityProfile, codes: list[str]) -> dict:
    """Replaces the profile's "all values" classifications; returns the added / removed codes for audit."""
    ids = await svc.visibility_classifications(db, codes)
    before = set((await db.execute(
        select(Classification.code)
        .join(VisibilityProfileClassification, VisibilityProfileClassification.classification_id == Classification.id)
        .where(VisibilityProfileClassification.profile_id == profile.id)
    )).scalars())
    after = set(codes)
    await db.execute(delete(VisibilityProfileClassification).where(VisibilityProfileClassification.profile_id == profile.id))
    for code in sorted(after):
        db.add(VisibilityProfileClassification(id=uuid4(), profile_id=profile.id, classification_id=ids[code]))
    await db.flush()
    return {"added": sorted(after - before), "removed": sorted(before - after)}


@router.get("/visibility-profiles", response_model=list[VisibilityProfileRead], dependencies=_profile_readers)
async def list_visibility_profiles(db: AsyncSession = Depends(get_db)):
    profiles = list((await db.execute(select(VisibilityProfile).order_by(VisibilityProfile.code))).scalars())
    return await _profile_reads(db, profiles)


@router.get("/visibility-profiles/{profile_id}", response_model=VisibilityProfileRead, dependencies=_profile_readers)
async def get_visibility_profile(profile_id: UUID, db: AsyncSession = Depends(get_db)):
    return (await _profile_reads(db, [await _get_profile(db, profile_id)]))[0]


@router.post("/visibility-profiles", response_model=VisibilityProfileRead, status_code=201, dependencies=_profile_admin)
async def create_visibility_profile(
    payload: VisibilityProfileCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, VisibilityProfile, payload.code):
        raise HTTPException(status.HTTP_409_CONFLICT, "That visibility code already exists.")
    await svc.validate_profile(db, None, hierarchy_visibility=payload.hierarchy_visibility, value_ids=payload.value_ids,
                               geography_ids=payload.geography_ids, region_ids=payload.region_ids)
    await svc.visibility_classifications(db, payload.all_value_classifications)
    now = _now()
    profile = VisibilityProfile(
        id=uuid4(), code=payload.code, name=payload.name.strip(), description=payload.description,
        hierarchy_visibility=payload.hierarchy_visibility, all_data=payload.all_data,
        all_geographies=payload.all_geographies, is_active=payload.is_active, created_at=now, updated_at=now,
    )
    db.add(profile)
    await db.flush()
    await _set_values(db, profile, payload.value_ids)
    await _set_whole_classifications(db, profile, payload.all_value_classifications)
    await _set_links(db, profile, VisibilityProfileGeography, "geography_id", payload.geography_ids)
    await _set_links(db, profile, VisibilityProfileRegion, "region_id", payload.region_ids)
    await _audit(db, current_user, "visibility_profile.create", "visibility_profile", profile.id,
                 {"code": profile.code, "all_data": profile.all_data, "values": [str(v) for v in payload.value_ids],
                  "all_values_of": payload.all_value_classifications, "all_geographies": profile.all_geographies,
                  "geographies": [str(v) for v in payload.geography_ids],
                  "regions": [str(v) for v in payload.region_ids]})
    return (await _profile_reads(db, [profile]))[0]


@router.patch("/visibility-profiles/{profile_id}", response_model=VisibilityProfileRead, dependencies=_profile_admin)
async def update_visibility_profile(
    profile_id: UUID, payload: VisibilityProfileUpdate, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await _get_profile(db, profile_id)
    changes = _drop_null_required(payload.model_dump(exclude_unset=True),
                                  ("code", "name", "hierarchy_visibility", "all_data", "all_geographies", "is_active"))
    value_ids = changes.pop("value_ids", None)
    whole = changes.pop("all_value_classifications", None)
    geography_ids = changes.pop("geography_ids", None)
    region_ids = changes.pop("region_ids", None)
    if changes.get("code") and await _code_taken(db, VisibilityProfile, changes["code"], profile.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "That visibility code already exists.")
    await svc.validate_profile(
        db, profile, hierarchy_visibility=changes.get("hierarchy_visibility", profile.hierarchy_visibility),
        value_ids=value_ids if value_ids is not None else [],
        geography_ids=geography_ids if geography_ids is not None else [],
        region_ids=region_ids if region_ids is not None else [],
    )
    delta = diff(profile, changes)
    _apply(profile, changes)
    await db.flush()
    none = {"added": [], "removed": []}
    value_changes = await _set_values(db, profile, value_ids) if value_ids is not None else none
    whole_changes = await _set_whole_classifications(db, profile, whole) if whole is not None else none
    geo_changes = (await _set_links(db, profile, VisibilityProfileGeography, "geography_id", geography_ids)
                   if geography_ids is not None else none)
    region_changes = (await _set_links(db, profile, VisibilityProfileRegion, "region_id", region_ids)
                      if region_ids is not None else none)
    links = {"values": value_changes, "all_values_of": whole_changes, "geographies": geo_changes,
             "regions": region_changes}
    if delta or any(any(c.values()) for c in links.values()):
        await svc.rebuild_effective_access(db)
        await _audit(db, current_user, "visibility_profile.update", "visibility_profile", profile.id,
                     {"changes": delta, **links})
    return (await _profile_reads(db, [profile]))[0]


# --- Corporate Teams ---------------------------------------------------------------------------


async def _team_reads(db: AsyncSession, teams: list[CorporateTeam]) -> list[CorporateTeamRead]:
    ids = [t.id for t in teams]
    members: dict[UUID, list[TeamMemberRead]] = {i: [] for i in ids}
    if ids:
        rows = await db.execute(
            select(CorporateTeamMember.team_id, User.id, User.full_name, User.is_active)
            .join(User, User.id == CorporateTeamMember.user_id)
            .where(CorporateTeamMember.team_id.in_(ids)).order_by(User.full_name)
        )
        for tid, uid, name, active in rows.tuples():
            members[tid].append(TeamMemberRead(user_id=uid, full_name=name, is_active=active))
    profiles = dict((await db.execute(select(VisibilityProfile.id, VisibilityProfile.name))).tuples().all())
    return [
        CorporateTeamRead.model_validate(t).model_copy(
            update={"members": members[t.id], "visibility_profile_name": profiles.get(t.visibility_profile_id, "")}
        )
        for t in teams
    ]


async def _get_team(db: AsyncSession, team_id: UUID) -> CorporateTeam:
    team = await db.get(CorporateTeam, team_id)
    if team is None:
        raise _not_found("Corporate Team")
    return team


async def _set_members(db: AsyncSession, team: CorporateTeam, member_ids: list[UUID]) -> dict:
    current = set((await db.execute(
        select(CorporateTeamMember.user_id).where(CorporateTeamMember.team_id == team.id)
    )).scalars())
    wanted = list(member_ids)
    # Members who stay are not re-validated (e.g. a member deactivated later can still be removed alone).
    await svc.validate_team_members(db, [u for u in wanted if u not in current])
    if len(set(wanted)) != len(wanted):
        await svc.validate_team_members(db, wanted)  # raises DUPLICATE_MEMBER
    for uid in current - set(wanted):
        await db.execute(delete(CorporateTeamMember).where(CorporateTeamMember.team_id == team.id,
                                                           CorporateTeamMember.user_id == uid))
    for uid in set(wanted) - current:
        db.add(CorporateTeamMember(id=uuid4(), team_id=team.id, user_id=uid))
    await db.flush()
    return {"added": sorted(str(u) for u in set(wanted) - current), "removed": sorted(str(u) for u in current - set(wanted))}


@router.get("/corporate-teams", response_model=list[CorporateTeamRead], dependencies=_team_admin)
async def list_corporate_teams(db: AsyncSession = Depends(get_db)):
    teams = list((await db.execute(select(CorporateTeam).order_by(CorporateTeam.name))).scalars())
    return await _team_reads(db, teams)


@router.get("/corporate-teams/{team_id}", response_model=CorporateTeamRead, dependencies=_team_admin)
async def get_corporate_team(team_id: UUID, db: AsyncSession = Depends(get_db)):
    return (await _team_reads(db, [await _get_team(db, team_id)]))[0]


@router.post("/corporate-teams", response_model=CorporateTeamRead, status_code=201, dependencies=_team_admin)
async def create_corporate_team(
    payload: CorporateTeamCreate, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if await _code_taken(db, CorporateTeam, payload.code):
        raise HTTPException(status.HTTP_409_CONFLICT, "That team code already exists.")
    await svc.validate_team_profile(db, payload.visibility_profile_id)
    now = _now()
    team = CorporateTeam(id=uuid4(), code=payload.code, name=payload.name.strip(), description=payload.description,
                         visibility_profile_id=payload.visibility_profile_id, is_active=payload.is_active,
                         created_at=now, updated_at=now)
    db.add(team)
    await db.flush()
    members = await _set_members(db, team, payload.member_ids)
    await svc.rebuild_effective_access(db)
    await _audit(db, current_user, "corporate_team.create", "corporate_team", team.id,
                 {"code": team.code, "visibility_profile_id": str(team.visibility_profile_id), "members": members})
    return (await _team_reads(db, [team]))[0]


@router.patch("/corporate-teams/{team_id}", response_model=CorporateTeamRead, dependencies=_team_admin)
async def update_corporate_team(
    team_id: UUID, payload: CorporateTeamUpdate, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    team = await _get_team(db, team_id)
    changes = _drop_null_required(payload.model_dump(exclude_unset=True), ("code", "name", "is_active"))
    member_ids = changes.pop("member_ids", None)
    if changes.get("code") and await _code_taken(db, CorporateTeam, changes["code"], team.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "That team code already exists.")
    if "visibility_profile_id" in changes:
        await svc.validate_team_profile(db, changes["visibility_profile_id"], current=team.visibility_profile_id)
    delta = diff(team, changes)
    _apply(team, changes)
    await db.flush()
    members = await _set_members(db, team, member_ids) if member_ids is not None else {"added": [], "removed": []}
    if delta or members["added"] or members["removed"]:
        await svc.rebuild_effective_access(db)
        await _audit(db, current_user, "corporate_team.update", "corporate_team", team.id,
                     {"changes": delta, "members": members})
    return (await _team_reads(db, [team]))[0]
