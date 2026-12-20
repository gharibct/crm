"""The Claude connector's tools (docs/MCP_SERVER.md 8.1): the same figures as Ask CRMpulse, visibility per role on every
tool, row caps, hidden contact details, and the call log."""

import json
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select, update

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.mcp_server import tools
from app.models.accounts import Account, Contact
from app.models.assistant import AssistantQuery
from app.models.config import LookupValue
from app.models.opportunity import Opportunity
from app.services import mcp_oauth as svc
from app.services.assistant.ratelimit import limiter as ask_limiter
from app.services.reference import get_settings
from tests.helpers import API, create_lead, create_opportunity, lose, opportunity_payload, win
from tests.mcp_helpers import BASE, browser, claude_of, grant_permission, rpc, running, switch

QUESTION_TOOLS = {"sales_performance": "sales_performance", "pipeline_summary": "pipeline",
                  "target_achievement": "target_achievement", "lead_summary": "lead_summary",
                  "account_snapshot": "account_snapshot", "my_summary": "my_summary"}
RECORD_TOOLS = {"get_reference_data", "search_accounts", "list_opportunities", "get_opportunity", "list_leads",
                "get_account", "list_activities"}


@pytest.fixture
async def mcp(monkeypatch, seeded_db):
    monkeypatch.setattr(settings, "mcp_enabled", True)
    monkeypatch.setattr(settings, "mcp_public_base_url", BASE)
    for limiter in (svc.register_limiter, svc.token_limiter, tools.limiter, ask_limiter):
        limiter.reset()
    await switch(True)
    await grant_permission("SALESPERSON", "SALES_MANAGER", "SALES_HEAD", "FINANCE", "PRESALES")
    return seeded_db


async def _activity(c, ids, opp: dict | None = None, subject: str = "Demo", at: datetime | None = None) -> None:
    body = {"type_id": str(ids["ACTIVITY_TYPE:Phone Call"]), "purpose_id": str(ids["ACTIVITY_PURPOSE:Introduction"]),
            "subject": subject, "context_type": "account", "account_id": str(ids["account"]),
            "activity_at": (at or datetime.now(UTC) - timedelta(hours=1)).isoformat(), "notes": "Private minutes"}
    if opp:
        body |= {"context_type": "opportunity", "opportunity_id": opp["id"], "account_id": None}
    resp = await c.post(f"{API}/activities", json=body)
    assert resp.status_code == 201, resp.text


# --- protocol -----------------------------------------------------------------------------------------------------

async def test_initialize_and_tool_list(mcp, monkeypatch):
    async with running() as app, claude_of(app, mcp["seller"]) as claude:
        resp = await rpc(claude.client, claude.token, "initialize", {
            "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}})
        result = resp.json()["result"]
        assert resp.headers["content-type"].startswith("application/json") and "mcp-session-id" not in resp.headers
        assert result["serverInfo"]["name"] == "CRMpulse" and "not the live CRM" in result["instructions"]
        listed = (await rpc(claude.client, claude.token, "tools/list")).json()["result"]["tools"]
    assert {t["name"] for t in listed} == set(QUESTION_TOOLS) | RECORD_TOOLS
    for tool in listed:
        assert tool["annotations"]["readOnlyHint"] is True and len(tool["description"]) > 100
        assert tool["inputSchema"]["type"] == "object" and tool["inputSchema"]["additionalProperties"] is False
    from app.mcp_server.app import instructions

    monkeypatch.setattr(settings, "mcp_environment_label", "LIVE")
    assert "not the live CRM" not in instructions()


# --- question tools: the assistant's own figures -------------------------------------------------------------------

@pytest.mark.parametrize("who", ["seller", "manager", "head"])
async def test_question_tools_return_the_assistants_figures(mcp, monkeypatch, seller, seller2, who):
    ids = mcp
    await win(seller, (await create_opportunity(seller, ids, provisional_value=250_000))["id"], ids)
    await win(seller2, (await create_opportunity(seller2, ids, provisional_value=70_000))["id"], ids)
    await create_opportunity(seller, ids, provisional_value=40_000)
    await create_opportunity(seller2, ids, provisional_value=30_000)
    await create_lead(seller, ids)
    await create_lead(seller2, ids)
    monkeypatch.setattr(settings, "ai_enabled", True)
    monkeypatch.setattr(settings, "ai_provider", "stub")
    async with AsyncSessionLocal() as db:
        (await get_settings(db)).assistant_enabled = True
        await db.commit()

    cases = [("sales_performance", {"group_by": "salesperson", "period": {"relative": "this_fy"}}),
             ("sales_performance", {"measure": "revenue"}), ("pipeline_summary", {}),
             ("target_achievement", {"period": {"relative": "this_fy"}}), ("lead_summary", {}),
             ("account_snapshot", {"account": "ABC Bank"}), ("my_summary", {})]
    async with running() as app, claude_of(app, ids[who]) as claude, browser(app, ids[who]) as web:
        for tool, arguments in cases:
            resp = await web.post(f"{API}/assistant/run", json={"route": {"type": QUESTION_TOOLS[tool], "params": arguments}})
            assert resp.status_code == 200, (tool, resp.text)
            ask = resp.json()
            result = await claude.raw(tool, **arguments)
            got = result["structuredContent"]
            assert got["status"] == ask["status"], (tool, got, ask)
            if ask["status"] != "answered":
                continue
            assert got["title"] == ask["title"] and got["summary"] == ask["summary"]
            assert [(t["label"], t["value"]) for t in got["tiles"]] == [(t["label"], t["value"]) for t in ask["tiles"]]
            assert [f["value"] for f in got["filters"]] == [f["value"] for f in ask["filters"]]
            if ask["table"]:
                keys = [c["key"] for c in ask["table"]["columns"]]
                assert got["table"]["rows"] == [{k: r.get(k) for k in keys} for r in ask["table"]["rows"]]
                assert got["table"]["total_rows"] == ask["table"]["total_rows"]
            assert [[p["label"] for p in c["points"]] for c in got["charts"]] == [
                [p["label"] for p in c["points"]] for c in ask["charts"]]
            text = json.dumps(result)
            assert '"token"' not in text and "href" not in text
            assert got["link"] is None or got["link"].startswith(f"{BASE}/")


async def test_a_tool_never_shows_another_branch(mcp, seller, seller2):
    ids = mcp
    await win(seller2, (await create_opportunity(seller2, ids, provisional_value=777_000, name="Secret deal"))["id"], ids)
    async with running() as app, claude_of(app, ids["seller"]) as claude:
        for tool, arguments in (("sales_performance", {"group_by": "salesperson"}), ("pipeline_summary", {}),
                                ("account_snapshot", {"account": "ABC Bank"}), ("my_summary", {})):
            text = json.dumps(await claude.raw(tool, **arguments))
            assert "Secret deal" not in text, tool
        assert "777" not in json.dumps(await claude.raw("sales_performance", group_by="salesperson"))


# --- records: visibility per role ---------------------------------------------------------------------------------

async def test_opportunities_per_role(mcp, seller, seller2):
    ids = mcp
    mine = await create_opportunity(seller, ids, name="Mine", provisional_value=50_000)
    theirs = await create_opportunity(seller2, ids, name="Theirs", provisional_value=90_000)
    await _activity(seller, ids, mine, "My meeting")
    await _activity(seller2, ids, theirs, "Their meeting")
    visible = {"seller": {mine["code"]}, "manager": {mine["code"]}, "manager2": {theirs["code"]},
               "head": {mine["code"], theirs["code"]}}
    async with running() as app:
        for who, codes in visible.items():
            async with claude_of(app, ids[who]) as claude, browser(app, ids[who]) as web:
                data = await claude.call("list_opportunities")
                assert {r["code"] for r in data["rows"]} == codes and data["total"] == len(codes), who
                screen = (await web.get(f"{API}/opportunities", params={"state": "open"})).json()
                assert {r["code"] for r in screen["items"]} == codes
                activities = await claude.call("list_activities")
                assert {r["subject"] for r in activities["rows"]} == {
                    s for o, s in ((mine, "My meeting"), (theirs, "Their meeting")) if o["code"] in codes}, who
                account = await claude.call("get_account", code="ACC-T-1")
                assert {r["code"] for r in account["open_opportunities"]} == codes
                for opp in (mine, theirs):
                    for key in ("code", "id"):
                        result = await claude.raw("get_opportunity", **{key: opp[key]})
                        if opp["code"] in codes:
                            assert result["structuredContent"]["name"] == opp["name"]
                        else:  # exactly like a code that does not exist
                            unknown = await claude.raw("get_opportunity", code="OPP-NOPE")
                            assert result["content"] == unknown["content"]
                            assert result["structuredContent"] == unknown["structuredContent"]
                            hidden = await claude.raw("list_activities", opportunity=opp["code"])
                            assert hidden["structuredContent"]["status"] == "no_data"


async def test_leads_per_role(mcp, seller, seller2):
    ids = mcp
    mine, theirs = await create_lead(seller, ids, name="Mine"), await create_lead(seller2, ids, name="Theirs")
    async with running() as app:
        for who, codes in (("seller", {mine["code"]}), ("manager2", {theirs["code"]}),
                           ("head", {mine["code"], theirs["code"]})):
            async with claude_of(app, ids[who]) as claude:
                data = await claude.call("list_leads", status="any")
                assert {r["code"] for r in data["rows"]} == codes
                assert (await claude.call("get_account", code="ACC-T-1"))["open_leads_visible"] == len(codes)
        async with claude_of(app, ids["seller"]) as claude:
            row = (await claude.call("list_leads", owner="me"))["rows"][0]
            assert row["company"] == "ABC Bank" and row["value"] == 100_000 and row["status"] == "open"
            assert row["created"] == datetime.now(UTC).date().isoformat()


async def test_another_branch_person_is_not_a_valid_owner(mcp, seller, seller2, admin):
    ids = mcp
    await create_opportunity(seller2, ids)
    name = (await seller2.get(f"{API}/auth/me")).json()["full_name"]
    async with running() as app, claude_of(app, ids["seller"]) as claude:
        result = await claude.raw("list_opportunities", owner=name)
        assert result["structuredContent"]["status"] in ("clarify", "no_data")
        assert str(ids["seller2"]) not in json.dumps(result)


async def test_no_screen_permission_no_tool(mcp):
    """The screen's permission decides, as in the app: without it the tool answers no_access and returns nothing."""
    from sqlalchemy import delete

    from app.models.access import RolePermission

    async with running() as app, claude_of(app, mcp["seller"]) as claude:
        async with AsyncSessionLocal() as db:
            await db.execute(delete(RolePermission).where(RolePermission.permission_code != "assistant.mcp"))
            await db.commit()
        for name in tools.BY_NAME:
            result = await claude.raw(name)
            assert result["structuredContent"]["status"] == "no_access", name
            assert set(result["structuredContent"]) == {"status", "message"}


# --- filters and paging -------------------------------------------------------------------------------------------

async def test_opportunity_filters_sorting_and_paging(mcp, monkeypatch, seller):
    ids = mcp
    for i, value in enumerate((10_000, 30_000, 20_000)):
        await create_opportunity(seller, ids, name=f"Deal {i}", provisional_value=value,
                                 expected_close_date=(date.today() + timedelta(days=i)).isoformat())
    won = await create_opportunity(seller, ids, name="Won", provisional_value=5_000)
    await win(seller, won["id"], ids)
    lost = await create_opportunity(seller, ids, name="Lost", provisional_value=6_000)
    await lose(seller, lost["id"], ids)
    async with running() as app, claude_of(app, ids["seller"]) as claude:
        async def names(**arguments) -> list[str]:
            return [r["name"] for r in (await claude.call("list_opportunities", **arguments))["rows"]]

        assert await names() == ["Deal 1", "Deal 2", "Deal 0"]
        assert await names(sort="close_date") == ["Deal 0", "Deal 1", "Deal 2"]
        assert await names(min_value=20_000) == ["Deal 1", "Deal 2"]
        assert await names(state="won") == ["Won"] and await names(state="lost") == ["Lost"]
        assert len(await names(state="any")) == 5
        assert await names(state="won", close_period={"relative": "this_fy"}) == ["Won"]
        earlier = await claude.raw("list_opportunities", close_period={"relative": "last_fy"})
        assert earlier["structuredContent"]["status"] == "clarify"  # only one financial year is configured
        assert await names(account="ABC Bank", owner="me", min_value=25_000) == ["Deal 1"]
        assert await names(account="ACC-T-2") == []
        page = await claude.call("list_opportunities", limit=2)
        assert (page["total"], page["returned"], page["next_offset"]) == (3, 2, 2)
        page = await claude.call("list_opportunities", limit=2, offset=2)
        assert [r["name"] for r in page["rows"]] == ["Deal 0"] and page["next_offset"] is None
        monkeypatch.setattr(settings, "mcp_max_rows", 1)
        for tool in ("list_opportunities", "list_leads", "list_activities", "search_accounts"):
            extra = {"query": "a"} if tool == "search_accounts" else {"limit": 1000}
            assert len((await claude.call(tool, **extra))["rows"]) <= 1, tool
        assert len((await claude.call("get_account", code="ACC-T-1"))["open_opportunities"]) == 1


async def test_opportunity_detail_matches_the_screen(mcp, seller):
    ids = mcp
    opp = await create_opportunity(seller, ids, provisional_value=120_000)
    async with AsyncSessionLocal() as db:  # old enough for a history of activities
        await db.execute(update(Opportunity).where(Opportunity.code == opp["code"]).values(
            origin_at=datetime.now(UTC) - timedelta(days=30), created_at=datetime.now(UTC) - timedelta(days=30)))
        await db.commit()
    for i in range(12):
        await _activity(seller, ids, opp, f"Call {i}", datetime.now(UTC) - timedelta(days=i, hours=1))
    await _activity(seller, ids, opp, "Planned", datetime.now(UTC) + timedelta(days=3))
    screen = (await seller.get(f"{API}/opportunities/{opp['id']}")).json()
    async with running() as app, claude_of(app, ids["seller"]) as claude:
        data = await claude.call("get_opportunity", code=opp["code"].lower())
    assert data["value"] == screen["estimated_value_usd"] and data["weighted_value"] == screen["weighted_value_usd"]
    assert data["stage"] == screen["sub_stage_name"] and data["probability"] == screen["probability"]
    assert data["line_items"][0]["value"] == 120_000 and data["line_items"][0]["classifications"] is not None
    assert data["revenue_total"] == 120_000 == sum(r["value"] for r in data["revenue"])
    assert data["stage_history"][-1]["current"] and data["journey"]["total_days"] is not None
    assert [a["subject"] for a in data["recent_activities"]] == [f"Call {i}" for i in range(10)]
    assert "Private minutes" not in json.dumps(data)


async def test_accounts_search_details_and_contacts(mcp, monkeypatch, seller):
    ids = mcp
    async with AsyncSessionLocal() as db:
        role = (await db.execute(select(LookupValue).where(LookupValue.category == "CONTACT_ROLE"))).scalars().first()
        role.is_key_role = True
        await db.execute(update(Contact).where(Contact.id == ids["contact"]).values(account_role_id=role.id, mobile="+971555"))
        await db.commit()
    async with running() as app, claude_of(app, ids["seller"]) as claude:
        rows = (await claude.call("search_accounts", query="abc"))["rows"]
        assert [(r["code"], r["name"]) for r in rows] == [("ACC-T-1", "ABC Bank")]
        for key, value in (("code", "acc-t-1"), ("id", str(ids["account"])), ("name", "abc bank")):
            result = await claude.raw("get_account", **{key: value})
            assert result["structuredContent"]["code"] == "ACC-T-1"
            assert result["structuredContent"]["account_status"] == "Approved"
            contact, = result["structuredContent"]["key_contacts"]
            assert contact["name"] == "Asha Rao" and "email" not in contact
            assert "asha@abc.example" not in json.dumps(result) and "+971555" not in json.dumps(result)
        monkeypatch.setattr(settings, "mcp_include_contact_details", True)
        contact, = (await claude.call("get_account", code="ACC-T-1"))["key_contacts"]
        assert contact["email"] == "asha@abc.example" and contact["phone"] == "+971555"

        async with AsyncSessionLocal() as db:  # two accounts may share a name
            await db.execute(update(Account).where(Account.id == ids["fresh_account"]).values(name="ABC Bank"))
            await db.commit()
        result = (await claude.raw("get_account", name="ABC Bank"))["structuredContent"]
        assert result["status"] == "clarify" and len(result["options"]) == 2
        async with AsyncSessionLocal() as db:
            await db.execute(update(Account).where(Account.id == ids["fresh_account"]).values(is_hidden=True))
            await db.commit()
        assert (await claude.raw("get_account", code="ACC-T-2"))["structuredContent"]["status"] == "no_data"
        assert len((await claude.call("search_accounts", query="abc"))["rows"]) == 1


async def test_reference_data(mcp):
    async with running() as app, claude_of(app, mcp["seller"]) as claude:
        data = await claude.call("get_reference_data")
    assert data["current_financial_year"] in [fy["label"] for fy in data["financial_years"]]
    assert all(len(fy["quarters"]) == 4 for fy in data["financial_years"])
    assert {"name": "UAE", "geography": "Middle East"} in data["regions"] or data["regions"]
    assert any(c["code"] == "SBU" and c["values"] for c in data["classifications"])
    assert data["lead_sources"] and data["opportunity_stages"] and data["lead_stages"]


# --- errors, limits, log ------------------------------------------------------------------------------------------

async def test_invalid_input_is_an_error_claude_can_act_on(mcp, seller):
    await create_opportunity(seller, mcp)
    async with running() as app, claude_of(app, mcp["seller"]) as claude:
        for tool, arguments, expected in (
            ("list_opportunities", {"region": "UAE"}, "region"), ("list_opportunities", {"state": "closed"}, "state"),
            ("list_opportunities", {"limit": 0}, "limit"), ("get_opportunity", {}, "Give either code or id"),
            ("get_account", {"code": "x", "name": "y"}, "Give one of"), ("sales_performance", {"group_by": "planet"}, "group_by"),
            ("search_accounts", {}, "query")):
            result = await claude.raw(tool, **arguments)
            assert result["isError"] and expected in result["content"][0]["text"], (tool, result)
        result = await claude.raw("no_such_tool")
        assert result["isError"]
        # A nested object sent as a JSON string is understood.
        assert (await claude.call("list_opportunities", close_period='{"relative": "this_fy"}'))["total"] == 1


async def test_internal_errors_stay_internal(mcp, monkeypatch):
    async def boom(*_):
        raise RuntimeError("SELECT secret FROM users")

    async with running() as app, claude_of(app, mcp["seller"]) as claude:
        monkeypatch.setattr(tools, "_records", boom)
        result = await claude.raw("list_leads")
    assert result["isError"] and "secret" not in json.dumps(result)
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(AssistantQuery))).scalar_one()
    assert (row.status, row.error_code) == ("failed", "INTERNAL")


async def test_rate_limit_per_user(mcp, monkeypatch):
    monkeypatch.setattr(settings, "mcp_rate_limit_per_minute", 2)
    async with running() as app, claude_of(app, mcp["seller"]) as one, claude_of(app, mcp["manager"]) as two:
        await one.call("list_leads")
        await one.call("list_leads")
        result = await one.raw("list_leads")
        assert result["isError"] and "Too many" in result["content"][0]["text"]
        await two.call("list_leads")


async def test_every_call_is_logged_without_its_result(mcp, seller, admin, monkeypatch):
    ids = mcp
    await create_opportunity(seller, ids, name="Very private deal")
    async with running() as app, claude_of(app, ids["seller"]) as claude, browser(app, ids["seller"]) as web:
        await claude.call("list_opportunities", owner="me")
        await claude.raw("get_opportunity", code="OPP-NOPE")
        await claude.raw("list_opportunities", bogus=1)
        assert (await web.get(f"{API}/assistant/history")).json() == []
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(AssistantQuery).order_by(AssistantQuery.created_at))).scalars())
    assert [(r.channel, r.question_type, r.status) for r in rows] == [
        ("mcp", "list_opportunities", "answered"), ("mcp", "get_opportunity", "no_data"), ("mcp", "list_opportunities", "failed")]
    assert all(r.acting_user_id == r.signed_in_user_id == ids["seller"] and r.question is None for r in rows)
    assert rows[0].params["owner"] == "me" and rows[2].params == {"bogus": 1}
    assert "Very private deal" not in str([vars(r) for r in rows])

    log = (await admin.get(f"{API}/assistant/admin/queries", params={"channel": "mcp"})).json()
    assert log["total"] == 3 and {r["channel"] for r in log["items"]} == {"mcp"}
    assert (await admin.get(f"{API}/assistant/admin/queries", params={"channel": "web"})).json()["total"] == 0
    assert (await admin.get(f"{API}/assistant/admin")).json()["stats_7d"]["questions"] == 0
