"""Home page summary: one call, role-aware sections, scope, and the existing definitions reused."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import update

from app.core.db import AsyncSessionLocal
from app.models.accounts import Account

from tests.helpers import API, create_opportunity, win


async def _task(c, ids, title: str, assignee: str, due_in: int) -> dict:
    resp = await c.post(f"{API}/tasks", json={"title": title, "assignee_id": str(ids[assignee]),
                                              "due_date": (date.today() + timedelta(days=due_in)).isoformat()})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_home_available_to_selling_roles_only(presales, finance, seller, manager, head, admin):
    for blocked in (presales, finance):
        assert (await blocked.get(f"{API}/home")).status_code == 403
    views = {k: (await c.get(f"{API}/home")).json()["view"]
             for k, c in (("seller", seller), ("manager", manager), ("head", head), ("admin", admin))}
    assert views == {"seller": "salesperson", "manager": "manager", "head": "head", "admin": "head"}


async def test_salesperson_home(seller, seller2, seeded_db):
    await _task(seller, seeded_db, "Overdue one", "seller", -3)
    await _task(seller, seeded_db, "Due today", "seller", 0)
    await _task(seller, seeded_db, "Later", "seller", 5)
    await _task(seller2, seeded_db, "Someone else's", "seller2", -2)
    today = date.today().isoformat()
    won = await create_opportunity(seller, seeded_db, provisional_value=300_000, expected_close_date=today)
    await win(seller, won["id"], seeded_db)
    # No next step -> needs attention; a close date in the past is the most urgent.
    await create_opportunity(seller, seeded_db, next_step=None, provisional_value=50_000)

    body = (await seller.get(f"{API}/home")).json()
    assert body["tasks"]["overdue"] == 1 and body["tasks"]["due_today"] == 1 and body["tasks"]["open_total"] == 3
    # Overdue, due today and due within the coming week (UX Home 2026-11-30), soonest first.
    assert [r["title"] for r in body["tasks"]["rows"]] == ["Overdue one", "Due today", "Later"]
    assert body["tasks"]["rows"][2]["days_overdue"] == -5
    assert body["tasks"]["rows"][0]["days_overdue"] == 3 and body["tasks"]["rows"][0]["can_progress"]
    q = body["quarter"]
    assert q["won"] == 300_000 and q["forecast"] == 300_000 and q["target"] is None and q["gap"] is None
    assert q["scope_label"] == "your quota"
    assert body["deals"]["attention_count"] == 1 and body["deals"]["open_count"] == 1
    assert body["deals"]["rows"][0]["attention_flags"][0] == "no_next_step"
    orders = body["waiting"]["draft_orders"]
    assert orders["count"] == 1 and orders["rows"][0]["value"] > 0 and body["waiting"]["fresh_accounts"] is None
    assert body["people"] is None and body["activity"]["colleagues"] == []
    assert 1 <= body["week"] <= body["weeks"]
    # Other people's deals and tasks never show.
    other = (await seller2.get(f"{API}/home")).json()
    assert other["tasks"]["open_total"] == 1 and other["deals"]["open_count"] == 0
    assert other["waiting"]["draft_orders"]["count"] == 0


async def test_follow_up_and_quiet_accounts(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db)
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    resp = await seller.patch(f"{API}/opportunities/{opp['id']}", json={"next_follow_up_date": yesterday})
    assert resp.status_code == 200, resp.text
    # Never contacted counts from the creation date, so age the account past the 60-day threshold.
    async with AsyncSessionLocal() as db:
        await db.execute(update(Account).where(Account.id == seeded_db["account"]).values(
            created_at=datetime.now(UTC) - timedelta(days=90)))
        await db.commit()
    body = (await seller.get(f"{API}/home")).json()
    follow = [r for r in body["tasks"]["rows"] if r["kind"] == "follow_up"]
    assert len(follow) == 1 and follow[0]["next_step"] and follow[0]["days_overdue"] == 1
    # ABC Bank is Approved and never contacted; Fresh Co is not Approved.
    quiet = body["quiet"]
    assert quiet["count"] == 1 and quiet["rows"][0]["name"] == "ABC Bank" and quiet["rows"][0]["never_contacted"]
    assert quiet["rows"][0]["open_value"] > 0


async def test_manager_home(manager, seller, seller2, seeded_db):
    await _task(seller, seeded_db, "Team overdue", "seller", -4)
    await _task(seller2, seeded_db, "Other team", "seller2", -4)
    await create_opportunity(seller, seeded_db, next_step=None)

    body = (await manager.get(f"{API}/home")).json()
    assert body["view"] == "manager" and body["quarter"]["scope_label"] == "team"
    assert [r["title"] for r in body["tasks"]["rows"]] == ["Team overdue"]
    assert body["tasks"]["rows"][0]["assignee_name"] == "Seller" and body["tasks"]["overdue"] == 1
    assert [r["label"] for r in body["people"]["rows"]] == ["Seller"]
    assert body["people"]["rows"][0]["open_count"] == 1 and body["people"]["rows"][0]["attention_count"] == 1
    assert body["waiting"]["draft_orders"] is None
    fresh = body["waiting"]["fresh_accounts"]
    assert fresh["count"] == 1 and fresh["rows"][0]["name"] == "Fresh Co" and body["waiting"]["can_approve"]
    assert [m["name"] for m in body["activity"]["members"]] == ["Seller"]


async def test_head_home_sees_company(head, seller, seller2, seeded_db):
    await create_opportunity(seller, seeded_db, provisional_value=100_000)
    won = await create_opportunity(seller, seeded_db, provisional_value=200_000)
    await win(seller, won["id"], seeded_db)

    body = (await head.get(f"{API}/home")).json()
    assert body["view"] == "head" and body["tasks"] is None and body["activity"] is None
    assert body["quarter"]["scope_label"] == "company" and body["quarter"]["won"] == 200_000
    assert {r["label"] for r in body["people"]["rows"]} == {"Manager", "Manager2", "Geohead"}
    assert body["people"]["group_label"] == "By direct report" and body["people"]["total"]["label"] == "Company"
    assert body["waiting"]["draft_orders"]["count"] == 1 and body["waiting"]["fresh_accounts"]["count"] == 1
    # Quiet accounts: Strategic only, and ABC Bank is not strategic.
    assert body["quiet"]["strategic_only"] and body["quiet"]["count"] == 0


async def test_admin_works_as_another_role(admin, seller, seller2, manager, seeded_db):
    """The Administrator keeps their own identity: no user of the role is needed, and nothing is borrowed from one."""
    await _task(seller, seeded_db, "Seller task", "seller", -1)
    await _task(admin, seeded_db, "Admin own task", "admin", -2)
    await create_opportunity(seller, seeded_db, next_step=None)

    # Only the layout changes; the data stays the Administrator's own visibility (here: the EXEC all-data grant).
    own = (await admin.get(f"{API}/home", params={"as_view": "salesperson"})).json()
    assert own["view"] == "salesperson" and [r["title"] for r in own["tasks"]["rows"]] == ["Admin own task"]
    assert own["deals"]["open_count"] == 0
    team = (await admin.get(f"{API}/home", params={"as_view": "manager"})).json()
    assert team["view"] == "manager" and {r["label"] for r in team["people"]["rows"]} == {"Manager", "Manager2", "Geohead"}
    assert sum(r["open_count"] for r in team["people"]["rows"]) == 1
    assert (await admin.get(f"{API}/home")).json()["view"] == "head"
    # Without Role Management nobody previews another layout.
    assert (await manager.get(f"{API}/home", params={"as_view": "salesperson"})).status_code == 403
    assert (await admin.get(f"{API}/home", params={"as_view": "PRESALES"})).status_code == 422


async def test_team_activity_counts_customer_facing_only(manager, seller, seeded_db):
    """UX Home (2026-11-30): Team activity this week counts customer-facing activities; internal meetings don't."""
    def body(kind: str, subject: str) -> dict:
        return {"type_id": str(seeded_db[f"ACTIVITY_TYPE:{kind}"]), "subject": subject, "context_type": "account",
                "account_id": str(seeded_db["account"]), "activity_at": datetime.now(UTC).isoformat()}

    assert (await seller.post(f"{API}/activities", json=body("Internal Meeting", "Prep"))).status_code == 201
    [member] = (await manager.get(f"{API}/home")).json()["activity"]["members"]
    assert member["activities"] == 0 and member["last_activity"] is None
    assert (await seller.post(f"{API}/activities", json=body("Phone Call", "Call"))).status_code == 201
    [member] = (await manager.get(f"{API}/home")).json()["activity"]["members"]
    assert member["activities"] == 1 and member["accounts"] == 1
