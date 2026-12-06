"""Sales Organizations, Data Visibility Profiles and Corporate Teams administration (endpoints/access_admin.py)."""

from uuid import UUID, uuid4

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.models.opportunity import OpportunityLineItem
from app.models.sales_structure import ClassificationValue
from tests.helpers import create_opportunity, line

API = "/api/v1"


def _code(resp) -> str | None:
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


async def test_admin_only(seller, manager):
    for c in (seller, manager):
        assert (await c.get(f"{API}/sales-organizations")).status_code == 403
        assert (await c.post(f"{API}/visibility-profiles", json={"code": "X", "name": "X"})).status_code == 403
        assert (await c.get(f"{API}/corporate-teams")).status_code == 403


async def test_sales_organization_hierarchy_and_head_change(admin, seeded_db):
    orgs = (await admin.get(f"{API}/sales-organizations")).json()
    assert [(o["code"], o["head_name"], o["member_count"]) for o in orgs] == [("GLOBAL", "Head", 6)]
    detail = (await admin.get(f"{API}/sales-organizations/{seeded_db['org']}")).json()
    tree = {m["full_name"]: m["reports_to_id"] for m in detail["members"]}
    assert tree["Seller"] == str(seeded_db["manager"]) and tree["Head"] is None

    # A new head: the previous one now reports to them; audited.
    resp = await admin.patch(f"{API}/sales-organizations/{seeded_db['org']}", json={"head_user_id": str(seeded_db["manager"])})
    assert resp.status_code == 200 and resp.json()["head_name"] == "Manager"
    tree = {m["full_name"]: m["reports_to_id"] for m in resp.json()["members"]}
    assert tree["Manager"] is None and tree["Head"] == str(seeded_db["manager"])
    history = (await admin.get(f"{API}/history/admin/sales_org/{seeded_db['org']}")).json()
    assert history[0]["changes"]["head_user_id"] == [str(seeded_db["head"]), str(seeded_db["manager"])]

    # A corporate user cannot head an organization; a second org with a new head works.
    bad = await admin.post(f"{API}/sales-organizations", json={"code": "ip", "name": "IP", "head_user_id": str(seeded_db["presales"])})
    assert bad.status_code == 422 and _code(bad) == "NOT_SALES_USER"
    assert (await admin.post(f"{API}/sales-organizations", json={"code": "GLOBAL", "name": "x"})).status_code == 409
    ip = await admin.post(f"{API}/sales-organizations", json={"code": "ip", "name": "IP Sales"})
    assert ip.status_code == 201 and ip.json()["code"] == "IP" and ip.json()["head_user_id"] is None


async def test_visibility_profile_crud(admin, manager2, seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db, line_items=[line(seeded_db, 10_000, product="MAXIMO")])
    bad = await admin.post(f"{API}/visibility-profiles", json={"code": "DV9", "name": "x", "value_ids": [str(uuid4())]})
    assert bad.status_code == 422 and _code(bad) == "INVALID_VALUE"
    created = await admin.post(f"{API}/visibility-profiles", json={
        "code": "dv002", "name": "IP Sales", "hierarchy_visibility": True, "value_ids": [str(seeded_db["val:SAPS4"])]})
    assert created.status_code == 201, created.text
    profile = created.json()
    assert profile["code"] == "DV002" and [v["value_name"] for v in profile["values"]] == ["SAP S/4HANA"]
    await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"visibility_profile_id": profile["id"]})
    assert (await manager2.get(f"{API}/opportunities/{opp['id']}")).status_code == 404
    # Changing the values extends visibility at once; the change is audited.
    resp = await admin.patch(f"{API}/visibility-profiles/{profile['id']}", json={"value_ids": [str(seeded_db["val:MAXIMO"])]})
    assert resp.status_code == 200 and resp.json()["user_count"] == 1
    assert (await manager2.get(f"{API}/opportunities/{opp['id']}")).status_code == 200
    # Deactivating it removes the visibility immediately.
    await admin.patch(f"{API}/visibility-profiles/{profile['id']}", json={"is_active": False})
    assert (await manager2.get(f"{API}/opportunities/{opp['id']}")).status_code == 404
    history = (await admin.get(f"{API}/history/admin/visibility_profile/{profile['id']}")).json()
    assert any(h.get("changes", {}).get("is_active") == [True, False] for h in history)


async def test_profile_all_values_of_a_classification(admin, manager2, seller, seeded_db):
    product = await create_opportunity(seller, seeded_db, line_items=[line(seeded_db, 10_000, product="MAXIMO")])
    services = await create_opportunity(seller, seeded_db)  # offering line, no product
    bad = await admin.post(f"{API}/visibility-profiles", json={"code": "DV8", "name": "x",
                                                               "all_value_classifications": ["NOPE"]})
    assert bad.status_code == 422 and _code(bad) == "INVALID_VALUE"
    created = await admin.post(f"{API}/visibility-profiles", json={
        "code": "DV-PROD", "name": "All products", "all_value_classifications": ["PRODUCT"]})
    assert created.status_code == 201, created.text
    profile = created.json()
    assert profile["all_value_classifications"] == ["PRODUCT"] and profile["values"] == []
    await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"visibility_profile_id": profile["id"]})
    seen = await manager2.get(f"{API}/opportunities/{product['id']}")
    assert seen.status_code == 200 and seen.json()["can_edit"] is False  # still read-only
    assert (await manager2.get(f"{API}/opportunities/{services['id']}")).status_code == 404
    # A product added later is covered without touching the profile.
    async with AsyncSessionLocal() as db:
        value = ClassificationValue(id=uuid4(), classification_id=seeded_db["cls:PRODUCT"], code="NEWPROD",
                                    name="New product", description=None, sort_order=99, is_active=True)
        db.add(value)
        await db.commit()
    later = await create_opportunity(seller, seeded_db, line_items=[line(seeded_db, 5_000, product="MAXIMO")])
    async with AsyncSessionLocal() as db:
        item = (await db.execute(select(OpportunityLineItem).where(
            OpportunityLineItem.opportunity_id == UUID(later["id"])))).scalar_one()
        item.product_value_id = value.id
        await db.commit()
    assert (await manager2.get(f"{API}/opportunities/{later['id']}")).status_code == 200
    # "All services" too; then clearing both removes the visibility at once.
    both = await admin.patch(f"{API}/visibility-profiles/{profile['id']}",
                             json={"all_value_classifications": ["OFFERING", "PRODUCT"]})
    assert both.status_code == 200 and sorted(both.json()["all_value_classifications"]) == ["OFFERING", "PRODUCT"]
    assert (await manager2.get(f"{API}/opportunities/{services['id']}")).status_code == 200
    await admin.patch(f"{API}/visibility-profiles/{profile['id']}", json={"all_value_classifications": []})
    assert (await manager2.get(f"{API}/opportunities/{product['id']}")).status_code == 404


async def test_profile_geography_region_and_any_classification(admin, manager2, seller, seeded_db):
    """Every Sales Structure dimension can be granted (2026-12-04): geographies (with their regions), regions, any
    classification's values, each with an "All" option. Grants stay read-only and cumulative."""
    uae = await create_opportunity(seller, seeded_db)  # Middle East / UAE, SBU Digital, GenAI line
    india = await create_opportunity(seller, seeded_db, geography_id=str(seeded_db["geo:IN"]),
                                     region_id=str(seeded_db["reg:SOUTH"]),
                                     line_items=[line(seeded_db, 10_000, sbu="INFRA")])
    created = await admin.post(f"{API}/visibility-profiles", json={
        "code": "DV-ME", "name": "Middle East", "geography_ids": [str(seeded_db["geo:ME"])]})
    assert created.status_code == 201, created.text
    profile = created.json()
    assert [g["name"] for g in profile["geographies"]] == ["Middle East"] and profile["all_geographies"] is False
    await admin.put(f"{API}/users/{seeded_db['manager2']}", json={"visibility_profile_id": profile["id"]})

    async def sees(opp) -> bool:
        resp = await manager2.get(f"{API}/opportunities/{opp['id']}")
        assert resp.status_code in (200, 404)
        return resp.status_code == 200 and resp.json()["can_edit"] is False

    assert await sees(uae) and not await sees(india)
    # A single region.
    resp = await admin.patch(f"{API}/visibility-profiles/{profile['id']}",
                             json={"geography_ids": [], "region_ids": [str(seeded_db["reg:SOUTH"])]})
    assert resp.status_code == 200 and [r["name"] for r in resp.json()["regions"]] == ["India South"]
    assert not await sees(uae) and await sees(india)
    # All geographies covers both.
    await admin.patch(f"{API}/visibility-profiles/{profile['id']}", json={"region_ids": [], "all_geographies": True})
    assert await sees(uae) and await sees(india)
    # An SBU on the opportunity line, then "All SBUs".
    await admin.patch(f"{API}/visibility-profiles/{profile['id']}",
                      json={"all_geographies": False, "value_ids": [str(seeded_db["val:INFRA"])]})
    assert not await sees(uae) and await sees(india)
    await admin.patch(f"{API}/visibility-profiles/{profile['id']}",
                      json={"value_ids": [], "all_value_classifications": ["SBU"]})
    assert await sees(uae) and await sees(india)
    history = (await admin.get(f"{API}/history/admin/visibility_profile/{profile['id']}")).json()
    assert len(history) >= 5

    # A value or classification in use by a profile can't be deleted.
    assert (await admin.delete(f"{API}/sales-structure/classifications/{seeded_db['cls:SBU']}")).status_code in (409, 422)
    await admin.patch(f"{API}/visibility-profiles/{profile['id']}", json={"value_ids": [str(seeded_db["val:ENERGY"])]})
    assert (await admin.delete(f"{API}/sales-structure/values/{seeded_db['val:ENERGY']}")).status_code == 409


async def test_corporate_team_crud(admin, presales, seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)  # GenAI line
    profile = (await admin.post(f"{API}/visibility-profiles", json={
        "code": "DV003", "name": "AI Delivery", "value_ids": [str(seeded_db["val:GENAI"])]})).json()
    hierarchical = (await admin.post(f"{API}/visibility-profiles", json={"code": "DV001", "name": "Standard",
                                                                          "hierarchy_visibility": True})).json()
    bad = await admin.post(f"{API}/corporate-teams", json={"code": "x", "name": "x", "visibility_profile_id": hierarchical["id"]})
    assert bad.status_code == 422 and _code(bad) == "HIERARCHY_PROFILE"
    bad = await admin.post(f"{API}/corporate-teams", json={"code": "x", "name": "x", "member_ids": [str(seeded_db["seller"])]})
    assert bad.status_code == 422 and _code(bad) == "NOT_CORPORATE_USER"

    team = await admin.post(f"{API}/corporate-teams", json={
        "code": "ai", "name": "AI Delivery", "visibility_profile_id": profile["id"], "member_ids": [str(seeded_db["presales"])]})
    assert team.status_code == 201, team.text
    team = team.json()
    assert [m["full_name"] for m in team["members"]] == ["Presales"] and team["visibility_profile_name"] == "AI Delivery"
    assert (await presales.get(f"{API}/opportunities/{opp['id']}")).status_code == 200
    dup = await admin.patch(f"{API}/corporate-teams/{team['id']}", json={"member_ids": [str(seeded_db["finance"])] * 2})
    assert dup.status_code == 422 and _code(dup) == "DUPLICATE_MEMBER"
    resp = await admin.patch(f"{API}/corporate-teams/{team['id']}", json={"member_ids": [str(seeded_db["finance"])]})
    assert resp.status_code == 200
    assert (await presales.get(f"{API}/opportunities/{opp['id']}")).status_code == 404
    history = (await admin.get(f"{API}/history/admin/corporate_team/{team['id']}")).json()
    assert history[0]["action"] == "corporate_team.update"


async def test_org_members_add_update_remove(admin, seller, seeded_db):
    org, base = seeded_db["org"], f"{API}/sales-organizations/{seeded_db['org']}/members"
    seller_user = (await admin.get(f"{API}/users/{seeded_db['seller']}")).json()
    newbie = (await admin.post(f"{API}/users", json={
        "ldap_username": "newbie", "full_name": "Newbie", "email": "newbie@example.com",
        "role_id": seller_user["role_id"]})).json()

    # Candidates: unclassified users (and Sales Users of other orgs), never Corporate Users or current members.
    found = (await admin.get(f"{API}/users?hierarchy_candidate_for={org}&limit=200")).json()["items"]
    assert {u["full_name"] for u in found} == {"Newbie"}

    # Placing needs a manager (only the head has none); Corporate Users are refused.
    bad = await admin.post(base, json={"user_id": newbie["id"]})
    assert bad.status_code == 422 and _code(bad) == "REPORTS_TO_REQUIRED"
    bad = await admin.post(base, json={"user_id": str(seeded_db["presales"]), "reports_to_id": str(seeded_db["head"])})
    assert bad.status_code == 422 and _code(bad) == "NOT_SALES_USER"
    added = await admin.post(base, json={"user_id": newbie["id"], "reports_to_id": str(seeded_db["seller"]),
                                         "visibility_profile_id": str(seeded_db["profile:all"])})
    assert added.status_code == 201, added.text
    node = next(m for m in added.json()["members"] if m["user_id"] == newbie["id"])
    assert node["reports_to_id"] == str(seeded_db["seller"]) and node["visibility_profile_name"] == "Executive Management"
    assert (await admin.post(base, json={"user_id": newbie["id"], "reports_to_id": str(seeded_db["seller"])})).status_code == 409

    # Data visibility can be changed or cleared; a cycle is refused.
    resp = await admin.patch(f"{base}/{newbie['id']}", json={"visibility_profile_id": None})
    assert resp.status_code == 200
    assert next(m for m in resp.json()["members"] if m["user_id"] == newbie["id"])["visibility_profile_name"] == ""
    bad = await admin.patch(f"{base}/{seeded_db['seller']}", json={"reports_to_id": newbie["id"]})
    assert bad.status_code == 422 and _code(bad) == "REPORTING_CYCLE"

    # Removal: not the head, not someone with reportees; the removed user becomes unclassified.
    bad = await admin.delete(f"{base}/{seeded_db['head']}")
    assert bad.status_code == 422 and _code(bad) == "HEAD_OF_ORG"
    bad = await admin.delete(f"{base}/{seeded_db['seller']}")
    assert bad.status_code == 422 and _code(bad) == "HAS_REPORTEES"
    resp = await admin.delete(f"{base}/{newbie['id']}")
    assert resp.status_code == 200 and newbie["id"] not in {m["user_id"] for m in resp.json()["members"]}
    user = (await admin.get(f"{API}/users/{newbie['id']}")).json()
    assert (user["user_type"], user["sales_org_id"], user["reports_to_id"], user["visibility_profile_id"]) == (None,) * 4
    assert (await admin.delete(f"{base}/{newbie['id']}")).status_code == 404
    history = (await admin.get(f"{API}/history/admin/user/{newbie['id']}")).json()
    assert [h["action"] for h in history][:3] == ["sales_org.member_remove", "sales_org.member_update", "sales_org.member_add"]

    # Admin permission required.
    assert (await seller.post(base, json={"user_id": newbie["id"]})).status_code == 403
