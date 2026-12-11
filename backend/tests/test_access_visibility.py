"""Functional acceptance scenarios of docs/user-access-data-visibility.md (section 15), through the API.

Fixture world (tests/conftest.py): Sales Organization GLOBAL headed by `head`; manager -> head,
seller -> manager, manager2 -> head, seller2 -> manager2, geohead -> head. Corporate Users: admin (EXEC team,
all data, read-only), presales and finance (no team)."""

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import delete

from app.core.db import AsyncSessionLocal
from app.models.access import CorporateTeam, CorporateTeamMember, VisibilityProfile, VisibilityProfileValue
from app.services.access import rebuild_effective_access
from tests.helpers import create_lead, create_opportunity, line

API = "/api/v1"
OPPS = f"{API}/opportunities"
LEADS = f"{API}/leads"
_NOW = datetime.now(UTC)


async def _profile(code, values=(), *, all_data=False):
    async with AsyncSessionLocal() as db:
        p = VisibilityProfile(id=uuid4(), code=code, name=code, hierarchy_visibility=False, all_data=all_data,
                              is_active=True, created_at=_NOW, updated_at=_NOW)
        db.add(p)
        await db.flush()
        for v in values:
            db.add(VisibilityProfileValue(id=uuid4(), profile_id=p.id, value_id=v))
        await db.commit()
        return p.id


async def _corporate_team(code, profile_id, members):
    async with AsyncSessionLocal() as db:
        t = CorporateTeam(id=uuid4(), code=code, name=code, visibility_profile_id=profile_id, is_active=True,
                          created_at=_NOW, updated_at=_NOW)
        db.add(t)
        await db.flush()
        for m in members:
            db.add(CorporateTeamMember(id=uuid4(), team_id=t.id, user_id=m))
        await rebuild_effective_access(db)
        await db.commit()
        return t.id


async def _leave_team(team_id, user_id) -> None:
    async with AsyncSessionLocal() as db:
        await db.execute(delete(CorporateTeamMember).where(CorporateTeamMember.team_id == team_id,
                                                           CorporateTeamMember.user_id == user_id))
        await rebuild_effective_access(db)
        await db.commit()


async def _ids(c, url=OPPS) -> set[str]:
    return {r["id"] for r in (await c.get(url, params={"limit": 200})).json()["items"]}


async def _product_opp(c, ids, product="MAXIMO") -> dict:
    return await create_opportunity(c, ids, line_items=[line(ids, 50_000, product=product)])


# --- Hierarchy ----------------------------------------------------------------------------------


async def test_hierarchy_scenarios(seller, seller2, manager, manager2, head, geohead, seeded_db):
    mine = await create_opportunity(seller, seeded_db)
    theirs = await create_opportunity(seller2, seeded_db)
    # Sales Executive: own records only.
    assert await _ids(seller) == {mine["id"]}
    # Sales Manager: own and reportees' records; a peer branch is denied (404, not probe-able).
    assert await _ids(manager) == {mine["id"]}
    assert (await manager.get(f"{OPPS}/{theirs['id']}")).status_code == 404
    assert (await manager2.get(f"{OPPS}/{mine['id']}")).status_code == 404
    # Global Sales Head: the entire organization; reporting managers see nothing of their managers or peers.
    assert await _ids(head) == {mine["id"], theirs["id"]}
    assert await _ids(geohead) == set()
    # The manager edits the reportee's record; the head too (own branch).
    assert (await manager.patch(f"{OPPS}/{mine['id']}", json={"description": "manager note"})).status_code == 200
    assert (await head.patch(f"{OPPS}/{theirs['id']}", json={"description": "head note"})).status_code == 200


async def test_reporting_manager_change_is_recalculated(seller, manager, manager2, admin, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    resp = await admin.put(f"{API}/users/{seeded_db['seller']}", json={"reports_to_id": str(seeded_db["manager2"])})
    assert resp.status_code == 200, resp.text
    assert (await manager.get(f"{OPPS}/{opp['id']}")).status_code == 404  # revoked immediately
    assert (await manager2.get(f"{OPPS}/{opp['id']}")).status_code == 200
    bad = await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"reports_to_id": str(seeded_db["seller"])})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "REPORTING_CYCLE"


# --- Data Visibility Profiles on Sales Users ------------------------------------------------------


async def test_product_visibility_flows_up_not_down_and_is_read_only(
    seller, seller2, manager2, head, geohead, admin, seeded_db
):
    product = await _product_opp(seller, seeded_db)
    services = await create_opportunity(seller, seeded_db)  # GenAI services line, no product
    profile = await _profile("DV002", [seeded_db["val:MAXIMO"]])
    assert (await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"visibility_profile_id": str(profile)})).status_code == 200

    # The assigned branch head sees matching product records of another branch, nothing else extra.
    assert await _ids(manager2) == {product["id"]}
    seen = (await manager2.get(f"{OPPS}/{product['id']}")).json()
    assert seen["can_edit"] is False
    assert (await manager2.patch(f"{OPPS}/{product['id']}", json={"description": "x"})).status_code == 403
    assert (await manager2.get(f"{OPPS}/{services['id']}")).status_code == 404
    # The reportee of the assigned head does not inherit it; neither does a peer.
    assert await _ids(seller2) == set()
    assert await _ids(geohead) == set()
    # The reporting manager above keeps (and inherits) it.
    assert product["id"] in await _ids(head)


# --- Corporate Teams ----------------------------------------------------------------------------


async def test_corporate_team_visibility(seller, presales, seeded_db):
    genai = await create_opportunity(seller, seeded_db)  # GenAI offering line
    product = await _product_opp(seller, seeded_db)
    lead = await create_lead(seller, seeded_db, classifications={
        str(seeded_db["cls:SBU"]): str(seeded_db["val:DIGITAL"]), str(seeded_db["cls:OFFERING"]): str(seeded_db["val:GENAI"]),
    })
    # No team: no sales data.
    assert await _ids(presales) == set() and await _ids(presales, LEADS) == set()
    ai = await _corporate_team("AI", await _profile("DV003", [seeded_db["val:GENAI"]]), [seeded_db["presales"]])
    assert await _ids(presales) == {genai["id"]}
    assert await _ids(presales, LEADS) == {lead["id"]}
    assert (await presales.patch(f"{OPPS}/{genai['id']}", json={"description": "x"})).status_code == 403
    # Several teams: combined visibility.
    erp = await _corporate_team("ERP", await _profile("DV004", [seeded_db["val:MAXIMO"]]), [seeded_db["presales"]])
    assert await _ids(presales) == {genai["id"], product["id"]}
    # Removed from a team: revoked immediately, unless another grant covers it.
    await _leave_team(ai, seeded_db["presales"])
    assert await _ids(presales) == {product["id"]}
    assert (await presales.get(f"{OPPS}/{genai['id']}")).status_code == 404
    await _leave_team(erp, seeded_db["presales"])
    assert await _ids(presales) == set()


async def test_all_data_grant_is_read_only(seller, seller2, finance, seeded_db):
    a = await create_opportunity(seller, seeded_db)
    b = await create_opportunity(seller2, seeded_db)
    assert await _ids(finance) == set()
    await _corporate_team("ALLFIN", seeded_db["profile:all"], [seeded_db["finance"]])
    assert await _ids(finance) == {a["id"], b["id"]}
    assert (await finance.get(f"{OPPS}/{a['id']}")).json()["can_edit"] is False
    assert (await finance.patch(f"{OPPS}/{a['id']}", json={"description": "x"})).status_code == 403


async def test_edit_all_permission_sees_and_edits_every_record(seller, seller2, admin, seeded_db):
    """The Administrator role has lead.edit_all / opportunity.edit_all: every lead and opportunity, editable and
    reassignable, without a Corporate Team or a place in the hierarchy (decision 2026-11-29)."""
    await _leave_team(seeded_db["team:exec"], seeded_db["admin"])
    a = await create_opportunity(seller, seeded_db)
    b = await create_opportunity(seller2, seeded_db)
    lead = await create_lead(seller2, seeded_db)
    assert await _ids(admin) == {a["id"], b["id"]}
    assert await _ids(admin, LEADS) == {lead["id"]}
    assert (await admin.get(f"{OPPS}/{a['id']}")).json()["can_edit"] is True
    assert (await admin.patch(f"{OPPS}/{a['id']}", json={"description": "admin fix"})).status_code == 200
    assert (await admin.patch(f"{LEADS}/{lead['id']}", json={"description": "admin fix"})).status_code == 200
    moved = await admin.patch(f"{OPPS}/{b['id']}", json={"owner_id": str(seeded_db["seller"]), "owner_change_reason": "cover"})
    assert moved.status_code == 200, moved.text
    # Company-level figures, like a Sales Head.
    assert (await admin.get(f"{API}/auth/me")).json()["whole_org"] is True

    # A role without the permission keeps the branch rule; with only opportunity.edit_all, leads stay branch-only.
    role = (await admin.post(f"{API}/roles", json={"code": "OPPFIX", "name": "Opportunity fixer", "permissions": [
        "lead.view", "lead.edit", "opportunity.view", "opportunity.edit_all"]})).json()
    assert (await admin.put(f"{API}/users/{seeded_db['seller']}", json={"role_id": role["id"]})).status_code == 200
    assert await _ids(seller) == {a["id"], b["id"]}
    assert (await seller.patch(f"{OPPS}/{a['id']}", json={"description": "y"})).status_code == 200
    assert await _ids(seller, LEADS) == set()
    assert (await seller.get(f"{LEADS}/{lead['id']}")).status_code == 404


async def test_record_matching_several_rules_is_returned_once(seller, manager2, admin, seeded_db):
    both = await create_opportunity(seller, seeded_db, line_items=[
        line(seeded_db, 60_000), line(seeded_db, 40_000, product="MAXIMO"),
    ])
    profile = await _profile("DV-BOTH", [seeded_db["val:GENAI"], seeded_db["val:MAXIMO"]])
    await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"visibility_profile_id": str(profile)})
    listed = (await manager2.get(OPPS)).json()
    assert listed["total"] == 1 and [r["id"] for r in listed["items"]] == [both["id"]]
    summary = (await manager2.get(f"{OPPS}/summary")).json()
    assert summary["total"]["count"] == 1 and summary["total"]["value_usd"] == 100_000
    pipeline = (await manager2.get(f"{API}/dashboards/pipeline")).json()
    kpis = {k["key"]: k["value"] for k in pipeline["kpis"]}
    assert kpis["open"] == 1 and kpis["pipeline"] == 100_000


async def test_dashboard_and_list_agree(seller, seller2, manager, head, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=70_000)
    await create_opportunity(seller2, seeded_db, provisional_value=30_000)
    for client, expected in ((manager, 70_000), (head, 100_000)):
        listed = (await client.get(f"{OPPS}/summary")).json()["total"]["value_usd"]
        kpis = {k["key"]: k["value"] for k in (await client.get(f"{API}/dashboards/pipeline")).json()["kpis"]}
        assert listed == kpis["pipeline"] == expected


# --- Functional permissions ---------------------------------------------------------------------


async def test_screen_access_without_record_visibility_and_vice_versa(seller, presales, admin, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    # Presales can open the Opportunities screen but has no visibility of the record.
    assert (await presales.get(OPPS)).status_code == 200
    assert (await presales.get(f"{OPPS}/{opp['id']}")).status_code == 404
    # A role without the screen permission is refused even with visibility.
    role = (await admin.post(f"{API}/roles", json={"code": "VIEWER", "name": "Viewer", "permissions": ["lead.view"]})).json()
    resp = await admin.put(f"{API}/users/{seeded_db['seller']}", json={"role_id": role["id"]})
    assert resp.status_code == 200
    assert (await seller.get(OPPS)).status_code == 403
    assert (await seller.get(f"{OPPS}/{opp['id']}")).status_code == 403
    assert (await seller.get(LEADS)).status_code == 200


async def test_session_carries_permissions_and_hierarchy(manager, seller):
    me = (await manager.get(f"{API}/auth/me")).json()
    assert "opportunity.reassign" in me["permissions"] and me["has_reportees"] is True
    me = (await seller.get(f"{API}/auth/me")).json()
    assert "opportunity.reassign" not in me["permissions"] and me["has_reportees"] is False


# --- Role Management ----------------------------------------------------------------------------


async def test_role_management(admin, seller, seeded_db):
    catalog = (await admin.get(f"{API}/roles/permissions")).json()
    assert any(g["key"] == "leads" for g in catalog)
    assert (await seller.get(f"{API}/roles/permissions")).status_code == 403
    assert (await seller.post(f"{API}/roles", json={"code": "X1", "name": "X"})).status_code == 403

    bad = await admin.post(f"{API}/roles", json={"code": "QA", "name": "QA", "permissions": ["lead.fly"]})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "UNKNOWN_PERMISSION"
    created = await admin.post(f"{API}/roles", json={"code": "qa_lead", "name": "QA Lead", "permissions": ["lead.view"]})
    assert created.status_code == 201 and created.json()["code"] == "QA_LEAD"
    role_id = created.json()["id"]
    assert (await admin.post(f"{API}/roles", json={"code": "QA_LEAD", "name": "Dup"})).status_code == 409
    updated = await admin.put(f"{API}/roles/{role_id}", json={"permissions": ["lead.view", "lead.create"], "name": "QA"})
    assert updated.status_code == 200 and updated.json()["permissions"] == ["lead.create", "lead.view"]

    # The role administrator cannot lock themselves out.
    me = (await admin.get(f"{API}/auth/me")).json()
    lockout = await admin.put(f"{API}/roles/{me['role_id']}", json={"permissions": ["lead.view"]})
    assert lockout.status_code == 422 and lockout.json()["detail"]["code"] == "SELF_LOCKOUT"
    assert (await admin.put(f"{API}/roles/{me['role_id']}", json={"is_active": False})).status_code == 422


async def test_user_classification_validations(admin, seeded_db):
    resp = await admin.put(f"{API}/users/{seeded_db['presales']}", json={"sales_org_id": str(seeded_db["org"])})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "NOT_SALES_USER"
    resp = await admin.put(f"{API}/users/{seeded_db['manager']}", json={"user_type": "CORPORATE", "sales_org_id": None,
                                                                       "reports_to_id": None})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "USER_TYPE_IN_USE"
    resp = await admin.put(f"{API}/users/{seeded_db['finance']}", json={
        "user_type": "SALES", "sales_org_id": str(seeded_db["org"]), "reports_to_id": str(seeded_db["manager"])})
    assert resp.status_code == 200 and resp.json()["user_type"] == "SALES"


# --- Every path respects the same visibility (spec section 11) -------------------------------------


async def test_reports_exports_and_search_follow_grants(seller, seller2, finance, presales, seeded_db):
    genai = await create_opportunity(seller, seeded_db, name="GenAI deal")  # GenAI line
    await create_opportunity(seller, seeded_db, name="Maximo deal", line_items=[line(seeded_db, 10_000, product="MAXIMO")])
    await _corporate_team("AI", await _profile("DV003", [seeded_db["val:GENAI"]]),
                          [seeded_db["finance"], seeded_db["presales"]])
    # Reports and exports return exactly what the list shows (Finance has Reports; Presales doesn't).
    rows = (await finance.get(f"{API}/reports/opportunity-register")).json()["rows"]
    assert [r["code"] for r in rows] == [genai["code"]]
    assert (await presales.get(f"{API}/reports/opportunity-register")).status_code == 403
    assert (await finance.get(f"{OPPS}/export")).status_code == 200
    # Searching for another branch's record by name or code never reveals it.
    for term in ("Maximo deal", genai["code"]):
        assert (await seller2.get(OPPS, params={"search": term})).json()["total"] == 0
    assert (await finance.get(OPPS, params={"search": "Maximo"})).json()["total"] == 0


async def test_record_detail_paths_follow_visibility(seller, seller2, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    for path in ("", "/history", "/line-items", "/contacts"):
        assert (await seller2.get(f"{OPPS}/{opp['id']}{path}")).status_code == 404
    assert (await seller2.get(f"{API}/history/opportunity/{opp['id']}")).status_code == 404
    assert (await seller2.get(f"{API}/attachments/opportunity/{opp['id']}")).status_code == 404


async def test_deactivated_user_and_inactive_profile_lose_access(admin, seller, manager2, seeded_db):
    product = await create_opportunity(seller, seeded_db, line_items=[line(seeded_db, 10_000, product="MAXIMO")])
    profile = await _profile("DV-IP", [seeded_db["val:MAXIMO"]])
    await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"visibility_profile_id": str(profile)})
    assert (await manager2.get(f"{OPPS}/{product['id']}")).status_code == 200
    # Deactivating the profile removes the visibility at once.
    resp = await admin.patch(f"{API}/visibility-profiles/{profile}", json={"is_active": False})
    assert resp.status_code == 200
    assert (await manager2.get(f"{OPPS}/{product['id']}")).status_code == 404
    # A deactivated user cannot sign in at all.
    await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"is_active": False})
    assert (await manager2.get(OPPS)).status_code == 401


async def test_account_approval_request_goes_to_the_regions_approvers(seller, manager, manager2, head, seeded_db):
    """Region approvers, not the owner's managers (decision 2026-12-11): UAE's are manager and head."""
    acc = (await seller.post(f"{API}/accounts", json={"name": "Vista Telecom", "currency": "USD"})).json()
    resp = await seller.post(f"{API}/accounts/{acc['id']}/submit")
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "REGION_REQUIRED"
    await seller.patch(f"{API}/accounts/{acc['id']}", json={"geography_id": str(seeded_db["geo:ME"]),
                                                             "region_id": str(seeded_db["reg:UAE"])})
    assert (await seller.post(f"{API}/accounts/{acc['id']}/submit")).status_code == 200
    for c, expected in ((manager, 1), (head, 1), (manager2, 0)):
        items = (await c.get(f"{API}/notifications")).json()["items"]
        assert sum(n["type"] == "account_approval_requested" for n in items) == expected
