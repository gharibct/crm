"""Effective access rebuild and configuration validations (services/access.py; spec sections 5-10, 14).

Fixture world (tests/conftest.py): Sales Organization GLOBAL headed by `head`; manager -> head,
seller -> manager, manager2 -> head, seller2 -> manager2, geohead -> head. admin, presales and finance are
Corporate Users; admin is in the EXEC team (all data). Endpoint enforcement: tests/test_access_visibility.py."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.core.permissions import DEFAULT_ROLE_PERMISSIONS, PERMISSION_GROUPS, PERMISSIONS, unknown_permissions
from app.models.access import (
    AccessAllData,
    AccessValueGrant,
    AccessVisibleOwner,
    CorporateTeam,
    CorporateTeamMember,
    SalesOrganization,
    VisibilityProfile,
    VisibilityProfileValue,
)
from app.models.users import User
from app.services import access

_NOW = datetime.now(UTC)


async def _org(db, code="GLOBAL", *, active=True) -> SalesOrganization:
    org = SalesOrganization(id=uuid4(), code=code, name=code.title(), is_active=active, created_at=_NOW, updated_at=_NOW)
    db.add(org)
    await db.flush()
    return org


async def _profile(db, code, values=(), *, all_data=False, hierarchy=False, active=True) -> VisibilityProfile:
    p = VisibilityProfile(id=uuid4(), code=code, name=code, hierarchy_visibility=hierarchy, all_data=all_data,
                          is_active=active, created_at=_NOW, updated_at=_NOW)
    db.add(p)
    await db.flush()
    for v in values:
        db.add(VisibilityProfileValue(id=uuid4(), profile_id=p.id, value_id=v))
    await db.flush()
    return p


async def _team(db, code, profile, members, *, active=True) -> CorporateTeam:
    t = CorporateTeam(id=uuid4(), code=code, name=code, visibility_profile_id=profile.id if profile else None,
                      is_active=active, created_at=_NOW, updated_at=_NOW)
    db.add(t)
    await db.flush()
    for m in members:
        db.add(CorporateTeamMember(id=uuid4(), team_id=t.id, user_id=m))
    await db.flush()
    return t


@pytest.fixture
async def world(seeded_db):
    """The conftest organization (GLOBAL headed by head); yields (ids, org id)."""
    return seeded_db, seeded_db["org"]


async def _owners(db, user_id) -> set:
    stmt = select(AccessVisibleOwner.owner_id).where(AccessVisibleOwner.user_id == user_id)
    return set((await db.execute(stmt)).scalars())


async def _grants(db, user_id) -> set:
    stmt = select(AccessValueGrant.value_id, AccessValueGrant.sales_org_id).where(AccessValueGrant.user_id == user_id)
    return set((await db.execute(stmt)).tuples())


async def _all(db, user_id) -> set:
    return set((await db.execute(select(AccessAllData.sales_org_id).where(AccessAllData.user_id == user_id))).scalars())


# --- Hierarchy -----------------------------------------------------------------------------------


async def test_hierarchy_visibility_flows_down_not_up_or_sideways(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        assert await _owners(db, ids["seller"]) == {ids["seller"]}
        assert await _owners(db, ids["manager"]) == {ids["manager"], ids["seller"]}
        assert await _owners(db, ids["manager2"]) == {ids["manager2"], ids["seller2"]}
        assert await _owners(db, ids["head"]) == {ids[k] for k in ("head", "manager", "seller", "manager2", "seller2", "geohead")}


async def test_unclassified_and_corporate_users_see_only_own_records(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        assert await _owners(db, ids["presales"]) == {ids["presales"]}
        assert await _grants(db, ids["presales"]) == set() and await _all(db, ids["presales"]) == set()
        assert await _all(db, ids["admin"]) == {None}  # through the EXEC team only
        (await db.get(User, ids["admin"])).user_type = None  # unclassified: own records, no team grant
        await access.rebuild_effective_access(db)
        assert await _owners(db, ids["admin"]) == {ids["admin"]} and await _all(db, ids["admin"]) == set()


async def test_reporting_manager_change_is_recalculated(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        (await db.get(User, ids["seller"])).reports_to_id = ids["manager2"]
        await access.rebuild_effective_access(db)
        assert ids["seller"] not in await _owners(db, ids["manager"])
        assert ids["seller"] in await _owners(db, ids["manager2"])


async def test_inactive_user_gets_no_access_but_branch_stays_visible_above(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        (await db.get(User, ids["manager"])).is_active = False
        await access.rebuild_effective_access(db)
        assert await _owners(db, ids["manager"]) == set()
        assert {ids["manager"], ids["seller"]} <= await _owners(db, ids["head"])


# --- Profiles on Sales Users ----------------------------------------------------------------------


async def test_profile_grant_flows_upwards_only(world):
    ids, org = world
    async with AsyncSessionLocal() as db:
        p = await _profile(db, "DV002", [ids["val:MAXIMO"], ids["val:SAPS4"]])
        (await db.get(User, ids["manager"])).visibility_profile_id = p.id
        await access.rebuild_effective_access(db)
        expected = {(ids["val:MAXIMO"], org), (ids["val:SAPS4"], org)}
        assert await _grants(db, ids["manager"]) == expected
        assert await _grants(db, ids["head"]) == expected  # reporting manager inherits
        assert await _grants(db, ids["seller"]) == set()  # reportee does not
        assert await _grants(db, ids["manager2"]) == set()  # peer does not


async def test_all_data_profile_on_sales_user_is_org_limited(world):
    ids, org = world
    async with AsyncSessionLocal() as db:
        p = await _profile(db, "DV-ALL2", all_data=True)
        (await db.get(User, ids["seller"])).visibility_profile_id = p.id
        await access.rebuild_effective_access(db)
        assert await _all(db, ids["seller"]) == {org}
        assert await _all(db, ids["manager"]) == {org} and await _all(db, ids["head"]) == {org}
        assert await _all(db, ids["manager2"]) == set()


async def test_inactive_profile_or_inactive_reportee_grants_nothing(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        p = await _profile(db, "DV-X", [ids["val:GENAI"]], active=False)
        (await db.get(User, ids["seller"])).visibility_profile_id = p.id
        await access.rebuild_effective_access(db)
        assert await _grants(db, ids["manager"]) == set()
        p.is_active = True
        (await db.get(User, ids["seller"])).is_active = False
        await access.rebuild_effective_access(db)
        assert await _grants(db, ids["manager"]) == set()


# --- Corporate Teams ------------------------------------------------------------------------------


async def test_corporate_teams_are_cumulative_and_removal_is_immediate(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        ai = await _profile(db, "DV003", [ids["val:GENAI"]])
        erp = await _profile(db, "DV004", [ids["val:SAPS4"], ids["val:GENAI"]])
        t1 = await _team(db, "AI", ai, [ids["presales"]])
        await _team(db, "ERP", erp, [ids["presales"]])
        await access.rebuild_effective_access(db)
        assert await _grants(db, ids["presales"]) == {(ids["val:GENAI"], None), (ids["val:SAPS4"], None)}

        # Leaving AI keeps GENAI, because the ERP team grants it too.
        await db.execute(CorporateTeamMember.__table__.delete().where(CorporateTeamMember.team_id == t1.id))
        await access.rebuild_effective_access(db)
        assert await _grants(db, ids["presales"]) == {(ids["val:GENAI"], None), (ids["val:SAPS4"], None)}

        erp.is_active = False
        await access.rebuild_effective_access(db)
        assert await _grants(db, ids["presales"]) == set()


async def test_inactive_team_and_all_data_team(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        exec_profile = await _profile(db, "DV005", all_data=True)
        team = await _team(db, "EXEC2", exec_profile, [ids["finance"]])
        await access.rebuild_effective_access(db)
        assert await _all(db, ids["finance"]) == {None}
        team.is_active = False
        await access.rebuild_effective_access(db)
        assert await _all(db, ids["finance"]) == set()


async def test_inactive_org_drops_hierarchy_access(world):
    ids, org = world
    async with AsyncSessionLocal() as db:
        (await db.get(SalesOrganization, org)).is_active = False
        await access.rebuild_effective_access(db)
        assert await _owners(db, ids["head"]) == {ids["head"]}


# --- Validations ----------------------------------------------------------------------------------


async def _expect(code, coro):
    with pytest.raises(HTTPException) as exc:
        await coro
    assert exc.value.status_code == 422 and exc.value.detail["code"] == code


async def test_user_validations(world):
    ids, org = world
    async with AsyncSessionLocal() as db:
        manager = await db.get(User, ids["manager"])
        seller = await db.get(User, ids["seller"])
        presales = await db.get(User, ids["presales"])

        async def check(user, **kw):
            args = {"user_type": "SALES", "sales_org_id": org, "reports_to_id": None, "visibility_profile_id": None}
            await access.validate_user_access(db, user, **{**args, **kw})

        await check(seller, reports_to_id=ids["manager2"])  # valid move
        await _expect("REPORTING_CYCLE", check(manager, reports_to_id=ids["seller"]))
        await _expect("REPORTING_CYCLE", check(manager, reports_to_id=ids["manager"]))
        await _expect("REPORTS_TO_REQUIRED", check(seller))
        await _expect("CROSS_ORG_MANAGER", check(seller, reports_to_id=ids["presales"]))
        await _expect("SALES_ORG_REQUIRED", check(seller, sales_org_id=None, reports_to_id=ids["manager"]))
        await _expect("NOT_SALES_USER", check(presales, user_type="CORPORATE", sales_org_id=org))
        await _expect("USER_TYPE_IN_USE", check(manager, user_type="CORPORATE", sales_org_id=None))
        await _expect("HEAD_OF_ORG", check(await db.get(User, ids["head"]), reports_to_id=ids["manager"]))

        other = await _org(db, "IP")
        await _expect("CROSS_ORG_MANAGER", check(manager, sales_org_id=other.id, reports_to_id=ids["head"]))
        await _expect("CROSS_ORG_MANAGER", check(seller, sales_org_id=other.id, reports_to_id=ids["manager"]))

        await _team(db, "AI", None, [ids["presales"]])
        await _expect("USER_TYPE_IN_USE", check(presales, reports_to_id=ids["manager"]))


async def test_team_member_and_profile_validations(world):
    ids, _ = world
    async with AsyncSessionLocal() as db:
        await access.validate_team_members(db, [ids["presales"], ids["finance"]])
        await _expect("NOT_CORPORATE_USER", access.validate_team_members(db, [ids["seller"]]))
        await _expect("DUPLICATE_MEMBER", access.validate_team_members(db, [ids["presales"], ids["presales"]]))

        hierarchical = await _profile(db, "DV001", hierarchy=True)
        await _expect("HIERARCHY_PROFILE", access.validate_team_profile(db, hierarchical.id))
        await _expect("INVALID_VALUE", access.validate_profile(db, None, hierarchy_visibility=False,
                                                                value_ids=[uuid4()]))
        await _expect("INVALID_VALUE", access.validate_profile(db, None, hierarchy_visibility=False, value_ids=[],
                                                                geography_ids=[uuid4()]))
        await _expect("DUPLICATE_VALUE", access.validate_profile(db, None, hierarchy_visibility=False, value_ids=[],
                                                                  region_ids=[ids["reg:UAE"], ids["reg:UAE"]]))
        # Any Sales Structure dimension: offerings, products, verticals, SBUs, geographies and regions.
        await access.validate_profile(db, None, hierarchy_visibility=False,
                                      value_ids=[ids["val:GENAI"], ids["val:MAXIMO"], ids["val:BANKING"]],
                                      geography_ids=[ids["geo:IN"]], region_ids=[ids["reg:UAE"]])

        flat = await _profile(db, "DV003")
        await _team(db, "AI", flat, [])
        await _expect("HIERARCHY_PROFILE", access.validate_profile(db, flat, hierarchy_visibility=True, value_ids=[]))


async def test_assign_org_head_moves_previous_head_under_new_one(world):
    ids, org_id = world
    async with AsyncSessionLocal() as db:
        org = await db.get(SalesOrganization, org_id)
        changed = await access.assign_org_head(db, org, ids["manager"])
        org.head_user_id = ids["manager"]
        assert {u.id for u in changed} == {ids["manager"], ids["head"]}
        assert (await db.get(User, ids["manager"])).reports_to_id is None
        assert (await db.get(User, ids["head"])).reports_to_id == ids["manager"]
        await access.rebuild_effective_access(db)
        assert ids["head"] in await _owners(db, ids["manager"])

        await _expect("NOT_SALES_USER", access.assign_org_head(db, org, ids["presales"]))
        other = await _org(db, "IP")
        await _expect("CROSS_ORG_MANAGER", access.assign_org_head(db, other, ids["seller"]))


# --- Permission catalog ---------------------------------------------------------------------------


def test_permission_catalog_is_consistent():
    codes = [p.code for g in PERMISSION_GROUPS for p in g.permissions]
    assert len(codes) == len(set(codes)) == len(PERMISSIONS)
    assert len({g.key for g in PERMISSION_GROUPS}) == len(PERMISSION_GROUPS)
    for role, granted in DEFAULT_ROLE_PERMISSIONS.items():
        assert not unknown_permissions(granted), role
    # Everything except the Claude connector, which sends CRM data to Claude: nobody gets it without a decision.
    assert DEFAULT_ROLE_PERMISSIONS["ADMIN"] == PERMISSIONS - {"assistant.mcp", "agent.capture", "agent.review"}
    assert not any("assistant.mcp" in granted for granted in DEFAULT_ROLE_PERMISSIONS.values())
