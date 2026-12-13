"""Ask CRMpulse endpoints (docs/AI_ASSISTANT.md section 10): switches, guards, every Phase 1 question type against the
service it comes from, authorization per role and scope, clarification, LLM failures, feedback, admin and the query
log. AI_PROVIDER=stub (keyword router): no network."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.api.deps import build_scope
from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.models.accounts import Account
from app.models.access import RolePermission
from app.models.assistant import AssistantQuery
from app.models.audit import UserActivityLog
from app.models.users import Role, User
from app.schemas.enums import AnalysisOutput, Measure, PipelineSort
from app.services import analysis, analysis_cache, analytics, home, lead_analysis, reports
from app.services.assistant import engine
from app.services.assistant.llm import factory
from app.services.assistant.llm.base import AssistantError, Health, RouteResult
from app.services.assistant.ratelimit import limiter
from app.services.reference import get_settings, load_config
from tests.helpers import API, create_lead, create_opportunity, current_month, current_quarter, win

URL = f"{API}/assistant"


@pytest.fixture
def ai(monkeypatch, seeded_db):
    """AI on (stub router) and the Administration switch on; fresh rate limit, health and analysis caches."""
    monkeypatch.setattr(settings, "ai_enabled", True)
    monkeypatch.setattr(settings, "ai_provider", "stub")
    monkeypatch.setattr(settings, "ai_api_key", "sk-very-secret")
    factory.get_llm_client.cache_clear()
    limiter.reset()
    engine.reset_health()
    analysis_cache.clear()

    async def switch(on: bool = True) -> None:
        async with AsyncSessionLocal() as db:
            (await get_settings(db)).assistant_enabled = on
            await db.commit()

    yield switch
    factory.get_llm_client.cache_clear()
    engine.reset_health()


async def _on(ai) -> None:
    await ai(True)


async def ask(c, question: str, expect: int = 200) -> dict:
    resp = await c.post(f"{URL}/ask", json={"question": question})
    assert resp.status_code == expect, resp.text
    return resp.json()


def tiles(answer: dict) -> dict:
    return {t["key"]: t["value"] for t in answer["tiles"]}


async def _scope(user_id):
    db = AsyncSessionLocal()
    scope = await build_scope(db, await db.get(User, user_id))
    return db, scope


async def _grant(role_code: str, permission: str) -> None:
    async with AsyncSessionLocal() as db:
        role = (await db.execute(select(Role).where(Role.code == role_code))).scalar_one()
        db.add(RolePermission(id=uuid4(), role_id=role.id, permission_code=permission))
        await db.commit()


# --- switches and guards ------------------------------------------------------------------------------------------

async def test_switches_and_status(ai, seller, presales, monkeypatch):
    monkeypatch.setattr(settings, "ai_enabled", False)
    status = (await seller.get(f"{URL}/status")).json()
    assert not status["available"] and status["reason"] == "not_configured"
    assert (await ask(seller, "How am I doing?", 503))["detail"]["code"] == "ASSISTANT_UNAVAILABLE"
    assert (await seller.post(f"{URL}/run", json={"route": {"type": "my_summary"}})).status_code == 503

    monkeypatch.setattr(settings, "ai_enabled", True)
    status = (await seller.get(f"{URL}/status")).json()
    assert status["available"] and not status["enabled"] and status["reason"] == "off"
    assert (await ask(seller, "How am I doing?", 503))["detail"]["code"] == "ASSISTANT_OFF"

    await _on(ai)
    status = (await seller.get(f"{URL}/status")).json()
    assert status["enabled"] and status["healthy"] and status["can_ask"] and status["reason"] is None
    assert "How much did we win this quarter?" in status["examples"]
    # No assistant.ask: 403 before the body is even validated; status says so (and offers nothing).
    assert (await presales.post(f"{URL}/ask", json={"wrong": 1})).status_code == 403
    assert (await presales.post(f"{URL}/run", json={})).status_code == 403
    assert (await presales.get(f"{URL}/history")).status_code == 403
    status = (await presales.get(f"{URL}/status")).json()
    assert not status["can_ask"] and status["reason"] == "no_permission" and status["examples"] == []


async def test_limits(ai, seller, monkeypatch):
    await _on(ai)
    long = "x" * (settings.ai_max_question_chars + 1)
    assert (await ask(seller, long, 422))["detail"]["code"] == "QUESTION_TOO_LONG"
    assert (await ask(seller, "   ", 422))["detail"]["code"] == "QUESTION_EMPTY"
    limiter.reset()
    monkeypatch.setattr(settings, "ai_rate_limit_per_minute", 2)
    await ask(seller, "How am I doing?")
    await ask(seller, "How am I doing?")
    assert (await ask(seller, "How am I doing?", 429))["detail"]["code"] == "ASSISTANT_RATE_LIMIT"


# --- the question types against their services -----------------------------------------------------------------

async def test_s1_sales_performance_equals_sales_insights(ai, seller, seller2, manager, seeded_db):
    ids = seeded_db
    await _on(ai)
    deal = await create_opportunity(seller, ids, name="Won deal", provisional_value=120_000)
    await win(seller, deal["id"], ids)
    other = await create_opportunity(seller2, ids, name="Other branch", provisional_value=70_000)
    await win(seller2, other["id"], ids)

    answer = await ask(seller, "How much have I won this quarter?")
    assert answer["status"] == "answered" and answer["question_type"] == "sales_performance"
    chips = {f["key"]: f["value"] for f in answer["filters"]}
    assert chips["who"] == "You" and chips["measure"] == "Sales value" and chips["period"].startswith(f"Q{current_quarter()}")
    db, scope = await _scope(ids["seller"])
    try:
        cfg = await load_config(db)
        expected = await analysis.summary(db, cfg, scope, analysis.AnalysisQuery(
            output=AnalysisOutput.SALES_VALUE, group_by="month",
            selected={"fy": frozenset({str(ids["fy"])}), "quarter": frozenset({str(current_quarter())}),
                      "outcome": frozenset({"won"}), "owner": frozenset({str(ids["seller"])})}))
    finally:
        await db.close()
    assert tiles(answer)["total"] == expected.total == 120_000 and tiles(answer)["deals"] == 1
    assert answer["summary"].startswith("You won USD 120K in Q")
    assert answer["charts"] and answer["table"]["rows"]
    assert answer["link"]["href"].startswith("/analysis?output=sales_value") and f"owner={ids['seller']}" in answer["link"]["href"]
    assert answer["route"]["type"] == "sales_performance"

    # A manager's team figure: their branch only (seller), never seller2's deal.
    team = await ask(manager, "Revenue by region this year")
    assert team["status"] == "answered" and tiles(team)["total"] == 120_000
    assert {f["key"]: f["value"] for f in team["filters"]}["measure"] == "Revenue"
    assert [c["id"] for c in team["charts"]] == ["by_group", "by_quarter"]  # a full year: the quarter column too
    assert team["table"]["columns"][0]["label"] == "Region"

    # seller2's own figure is their own deal; nothing of seller's.
    assert tiles(await ask(seller2, "How much have I won this quarter?"))["total"] == 70_000


async def test_s2_pipeline_equals_the_dashboard(ai, seller, manager, seeded_db):
    ids = seeded_db
    await _on(ai)
    await create_opportunity(seller, ids, name="Big", provisional_value=300_000)
    await create_opportunity(seller, ids, name="Small", provisional_value=50_000)
    answer = await ask(manager, "What's in my team's pipeline this quarter?")
    assert answer["status"] == "answered" and answer["question_type"] == "pipeline"
    db, scope = await _scope(ids["manager"])
    try:
        cfg = await load_config(db)
        f = analytics.DashFilters(fy_id=ids["fy"], quarter=current_quarter(), measure=Measure.SALES)
        dash = await analytics.pipeline_dashboard(db, cfg, scope, f)
    finally:
        await db.close()
    t = tiles(answer)
    assert (t["open"], t["weighted"], t["deals"]) == (dash.in_view.value, dash.in_view.weighted, dash.in_view.count)
    assert t["open"] == 350_000
    # Links use the keys the screens already read from the URL (frontend hooks/use-url-filter.ts); the Pipeline page
    # has no owner filter, so none is put in its link.
    assert "owner_id" not in answer["link"]["href"]
    assert answer["charts"][0]["kind"] == "stacked_bar"
    assert [r["name"] for r in answer["table"]["rows"]] == ["Big", "Small"]
    assert answer["table"]["row_href_key"] == "href" and answer["link"]["href"].startswith("/sales/pipeline?")


async def test_s2_pipeline_for_one_account(ai, seller, seeded_db):
    ids = seeded_db
    await _on(ai)
    await create_opportunity(seller, ids, name="On ABC", provisional_value=80_000)
    answer = await ask(seller, "Pipeline for ABC Bank this quarter")
    assert answer["status"] == "answered" and tiles(answer)["open"] == 80_000
    assert {f["key"]: f["value"] for f in answer["filters"]}["account"] == "ABC Bank"


async def test_s3_single_target_and_several(ai, head, seller, seeded_db):
    ids = seeded_db
    await _on(ai)
    deal = await create_opportunity(seller, ids, provisional_value=50_000)
    await win(seller, deal["id"], ids)
    for value_id, amount, dimension in ((ids["seller"], 200_000, "salesperson"), (ids["reg:UAE"], 100_000, "region")):
        resp = await head.post(f"{API}/targets", json={
            "target_type": "sales", "fy_id": str(ids["fy"]), "month": current_month(), "target_value": amount,
            "currency": "USD", "dimension": dimension, "value_id": str(value_id)})
        assert resp.status_code == 201, resp.text

    answer = await ask(seller, "Am I on target?")
    assert answer["status"] == "answered" and answer["question_type"] == "target_achievement"
    db, scope = await _scope(ids["seller"])
    try:
        report = await reports.run(db, await load_config(db), scope, "target-achievement", analytics.DashFilters(
            fy_id=ids["fy"], quarter=current_quarter(), owner_id=ids["seller"], measure=Measure.SALES))
    finally:
        await db.close()
    row = report.rows[0]
    t = tiles(answer)
    assert (t["target"], t["achieved"], t["pct"]) == (row["target"], row["achievement"], row["achievement_pct"])
    assert (t["target"], t["achieved"], t["pct"], t["gap"]) == (200_000, 50_000, 25, 150_000)
    assert answer["summary"] == "You achieved 25.0% of the " + answer["filters"][0]["value"] + \
        " sales target (USD 50K of USD 200K)."

    # The head's company view: two targets (never added together).
    several = await ask(head, "Team achievement this quarter")
    assert tiles(several) == {"targets": 2, "met": 0, "below": 2}
    assert several["link"]["href"].startswith("/reports/target-achievement?fy_id=")
    assert several["summary"].startswith("0 of 2 targets are on track")


async def test_l1_leads_equal_lead_insights(ai, seller, head, seeded_db):
    ids = seeded_db
    await _on(ai)
    for name, source in (("A", "Website"), ("B", "Website"), ("C", "Referral")):
        await create_lead(seller, ids, name=name, lead_source_id=str(ids[f"LEAD_SOURCE:{source}"]))
    answer = await ask(head, "How many leads did we get from Website this quarter?")
    assert answer["status"] == "answered" and answer["question_type"] == "lead_summary"
    db, scope = await _scope(ids["head"])
    try:
        expected = await lead_analysis.summary(db, await load_config(db), scope, analysis.AnalysisQuery(
            output=AnalysisOutput.SALES_COUNT, group_by="lead_source",
            selected={"fy": frozenset({str(ids["fy"])}), "quarter": frozenset({str(current_quarter())}),
                      "status": frozenset({"any"}), "lead_source": frozenset({str(ids["LEAD_SOURCE:Website"])})}))
    finally:
        await db.close()
    assert tiles(answer)["leads"] == expected.total == 2
    assert {f["key"]: f["value"] for f in answer["filters"]}["lead_source"] == "Website"
    assert answer["link"]["href"].startswith("/lead-insights?group_by=lead_source")


async def test_a1_account_snapshot_with_clarification(ai, seller, seller2, seeded_db):
    ids = seeded_db
    await _on(ai)
    async with AsyncSessionLocal() as db:
        now = datetime.now(UTC)
        for name, hidden in (("Acme Oman", False), ("Acme Gulf", False), ("Acme Secret", True)):
            db.add(Account(id=uuid4(), code=f"ACC-{name[-4:]}", name=name, owner_id=ids["seller"], hq="Muscat",
                           currency="USD", is_strategic=False, account_status="Approved", lifecycle_status="Prospect",
                           engagement_status="Active", created_by=ids["seller"], created_at=now, updated_at=now,
                           is_hidden=hidden))
        await db.commit()
    await create_opportunity(seller, ids, name="ABC deal", provisional_value=40_000)

    first = await ask(seller, "Tell me about acme")
    assert first["status"] == "clarify" and first["clarify"]["param"] == "account"
    options = {o["label"]: o["id"] for o in first["clarify"]["options"]}
    assert set(options) == {"Acme Oman", "Acme Gulf"}  # the hidden account is never offered
    picked = await seller.post(f"{URL}/run", json={"route": first["route"], "choices": {"account": options["Acme Gulf"]},
                                                     "question": "Tell me about acme"})
    assert picked.status_code == 200 and picked.json()["status"] == "answered"
    assert picked.json()["link"]["href"].endswith(options["Acme Gulf"]) and picked.json()["question"] == "Tell me about acme"

    abc = await ask(seller, "Tell me about ABC Bank")
    assert abc["status"] == "answered" and tiles(abc)["pipeline"] == 40_000 and tiles(abc)["contacts"] == 1
    assert [r["name"] for r in abc["table"]["rows"]] == ["ABC deal"]
    # Another branch sees the shared account figures but not seller's deal in the list.
    other = await ask(seller2, "Tell me about ABC Bank")
    assert other["table"]["rows"] == [] and other["table"]["total_rows"] == 0

    # /run never trusts ids: a hidden or unknown account is "not found".
    async with AsyncSessionLocal() as db:
        hidden_id = (await db.execute(select(Account.id).where(Account.name == "Acme Secret"))).scalar_one()
    for bad in (str(hidden_id), str(uuid4()), "not-a-uuid"):
        resp = await seller.post(f"{URL}/run", json={"route": first["route"], "choices": {"account": bad}})
        assert resp.json()["status"] == "clarify" and resp.json()["tiles"] == []


async def test_h1_my_summary_equals_home(ai, seller, seeded_db):
    ids = seeded_db
    await _on(ai)
    deal = await create_opportunity(seller, ids, provisional_value=90_000)
    await win(seller, deal["id"], ids)
    answer = await ask(seller, "How am I doing?")
    assert answer["status"] == "answered" and answer["question_type"] == "my_summary"
    db, scope = await _scope(ids["seller"])
    try:
        h = await home.home_summary(db, await load_config(db), scope)
    finally:
        await db.close()
    t = tiles(answer)
    assert t["won"] == h.quarter.won == 90_000 and t["open"] == h.quarter.open_value
    assert t["due_today"] == h.tasks.due_today and t["attention"] == h.deals.attention_count
    assert answer["link"]["href"] == "/home"


async def test_unsupported_and_no_access(ai, presales, seller, seeded_db):
    await _on(ai)
    answer = await ask(seller, "Delete all my leads")
    assert answer["status"] == "unsupported" and answer["message"].startswith("I can answer questions about")
    assert len(answer["examples"]) == 4 and answer["tiles"] == []
    # A role with the assistant but not the Pipeline screen: no_access naming the screen, never data.
    await _grant("PRESALES", "assistant.ask")
    answer = await ask(presales, "What's in my pipeline this quarter?")
    assert answer["status"] == "no_access" and answer["message"] == "You don't have access to Pipeline & Forecast."
    assert answer["tiles"] == [] and all("pipeline" not in e.lower() for e in answer["examples"])


async def test_people_outside_the_scope_are_not_found(ai, manager2, seller, seller2, seeded_db, monkeypatch):
    ids = seeded_db
    await _on(ai)
    deal = await create_opportunity(seller, ids, provisional_value=60_000)
    await win(seller, deal["id"], ids)
    # Geohead is a peer branch of manager2 ("Seller" would rightly match manager2's own Seller2 by prefix).
    route = {"type": "sales_performance", "params": {"who": {"kind": "person", "name": "Geohead"}}}
    monkeypatch.setattr(engine, "get_llm_client", lambda: FakeLLM(route))
    answer = await ask(manager2, "How much did Geohead win this quarter?")
    assert answer["status"] == "clarify" and answer["clarify"]["param"] == "who"
    assert answer["clarify"]["prompt"].startswith("No person matching") and answer["tiles"] == []
    monkeypatch.setattr(engine, "get_llm_client", factory.get_llm_client)  # back to the stub
    # Forcing the id through /run is refused too.
    resp = await seller2.post(f"{URL}/run", json={"route": {"type": "sales_performance", "params": {}},
                                                   "choices": {"who": str(ids["seller"])}})
    assert resp.json()["status"] == "clarify" and resp.json()["tiles"] == []
    # seller2 has nothing won: no data, never seller's figures.
    assert (await ask(seller2, "How much have I won this quarter?"))["status"] == "no_data"


# --- LLM failures -----------------------------------------------------------------------------------------------------

class FakeLLM:
    provider, model = "fake", "fake-1"

    def __init__(self, *replies):
        self.replies = list(replies)
        self.corrections: list[str | None] = []

    async def route(self, system, question, schema, *, correction=None):
        self.corrections.append(correction)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return RouteResult(raw=reply, provider=self.provider, model=self.model, ms=5)

    async def health(self):
        return Health(True, "ok")


async def _log(query_id: str) -> AssistantQuery:
    async with AsyncSessionLocal() as db:
        return await db.get(AssistantQuery, UUID(query_id))


async def test_invalid_output_is_retried_once_then_fails(ai, seller, monkeypatch):
    await _on(ai)
    fake = FakeLLM({"type": "pipeline", "params": {"funnel": ["L9"]}}, {"type": "my_summary", "params": {}})
    monkeypatch.setattr(engine, "get_llm_client", lambda: fake)
    answer = await ask(seller, "How am I doing?")
    assert answer["status"] == "answered" and "funnel" in fake.corrections[1]
    assert (await _log(answer["query_id"])).retried

    fake = FakeLLM({"type": "nonsense"}, AssistantError("NOT_UNDERSTOOD", "Invalid JSON"))
    monkeypatch.setattr(engine, "get_llm_client", lambda: fake)
    answer = await ask(seller, "gibberish")
    assert answer["status"] == "failed" and answer["examples"]
    row = await _log(answer["query_id"])
    assert row.error_code == "NOT_UNDERSTOOD" and row.retried and row.status == "failed"


async def test_llm_unavailable_is_an_answer_not_an_error(ai, seller, monkeypatch):
    await _on(ai)
    fake = FakeLLM(AssistantError("LLM_UNAVAILABLE", "ReadTimeout"))
    monkeypatch.setattr(engine, "get_llm_client", lambda: fake)
    answer = await ask(seller, "How am I doing?")
    assert answer["status"] == "failed" and answer["message"].startswith("Assistant is temporarily unavailable")
    assert len(fake.corrections) == 1  # no retry when the server is down
    assert (await _log(answer["query_id"])).error_code == "LLM_UNAVAILABLE"


async def test_several_questions_answer_the_first(ai, seller, monkeypatch):
    await _on(ai)
    monkeypatch.setattr(engine, "get_llm_client", lambda: FakeLLM({"type": "my_summary", "params": {}, "also_asked": True}))
    answer = await ask(seller, "How am I doing and what about leads?")
    assert answer["status"] == "answered" and "answered the first" in answer["message"]


# --- log, history, feedback --------------------------------------------------------------------------------------------

async def test_query_log_history_and_feedback(ai, seller, seller2, monkeypatch, seeded_db):
    await _on(ai)
    answered = await ask(seller, "How am I doing?")
    unsupported = await ask(seller, "Delete all my leads")
    no_data = await ask(seller, "How much have I won this quarter?")
    clarify = await ask(seller, "Tell me about nothing-like-this")
    statuses = [a["status"] for a in (answered, unsupported, no_data, clarify)]
    assert statuses == ["answered", "unsupported", "no_data", "clarify"]
    for a in (answered, unsupported, no_data, clarify):
        row = await _log(a["query_id"])
        assert row.status == a["status"] and row.question and row.acting_user_id == seeded_db["seller"]
        assert row.provider == "stub" and row.total_ms is not None

    items = (await seller.get(f"{URL}/history")).json()
    assert [i["status"] for i in items][:4] == ["clarify", "no_data", "unsupported", "answered"]
    rerun = await seller.post(f"{URL}/run", json={"route": items[3]["route"], "question": items[3]["question"]})
    assert rerun.json()["status"] == "answered"
    assert (await seller2.get(f"{URL}/history")).json() == []

    url = f"{URL}/queries/{answered['query_id']}/feedback"
    assert (await seller2.post(url, json={"feedback": "up"})).status_code == 404  # someone else's question
    assert (await seller.post(url, json={"feedback": "down", "note": "Wrong quarter"})).status_code == 204
    row = await _log(answered["query_id"])
    assert (row.feedback, row.feedback_note) == ("down", "Wrong quarter")

    monkeypatch.setattr(settings, "ai_log_questions", False)
    quiet = await ask(seller, "How am I doing?")
    assert quiet["question"] == "How am I doing?"  # still shown to the asker
    row = await _log(quiet["query_id"])
    assert row.question is None and row.question_type == "my_summary" and row.status == "answered"


# --- Administration ------------------------------------------------------------------------------------------------

async def test_admin_read_toggle_test_and_log(ai, admin, seller, seeded_db):
    await _on(ai)
    assert (await seller.get(f"{URL}/admin")).status_code == 403
    assert (await seller.put(f"{URL}/admin", json={"assistant_enabled": False})).status_code == 403
    assert (await seller.get(f"{URL}/admin/queries")).status_code == 403
    await ask(seller, "How am I doing?")

    resp = await admin.get(f"{URL}/admin")
    body = resp.json()
    assert body["ai_enabled"] and body["provider"] == "stub" and body["assistant_enabled"] and body["healthy"]
    assert body["stats_7d"]["questions"] == 1 and body["stats_7d"]["answered_pct"] == 100
    assert "sk-very-secret" not in resp.text

    off = await admin.put(f"{URL}/admin", json={"assistant_enabled": False})
    assert off.status_code == 200 and not off.json()["assistant_enabled"] and "sk-very-secret" not in off.text
    async with AsyncSessionLocal() as db:
        audit = (await db.execute(select(UserActivityLog).where(UserActivityLog.action == "assistant.toggle"))).scalar_one()
    assert audit.details["changes"]["assistant_enabled"] == {"from": True, "to": False}
    assert (await ask(seller, "How am I doing?", 503))["detail"]["code"] == "ASSISTANT_OFF"

    test = (await admin.post(f"{URL}/admin/test")).json()
    assert test["ok"] and test["route"]["type"] == "sales_performance" and "sk-very-secret" not in str(test)

    today = datetime.now(UTC).date()  # the log's dates are UTC days
    log = (await admin.get(f"{URL}/admin/queries", params={"status": "answered", "date_from": today.isoformat(),
                                                            "date_to": today.isoformat()})).json()
    assert log["total"] == 1 and log["items"][0]["acting_user_name"] == "Seller"
    assert (await admin.get(f"{URL}/admin/queries", params={"question_type": "pipeline"})).json()["total"] == 0


async def test_admin_settings_bundle_carries_the_switch(ai, admin):
    await _on(ai)
    resp = await admin.get(f"{API}/config")
    assert resp.json()["settings"]["assistant_enabled"] is True


def test_pipeline_sort_is_value():  # the top-deals table relies on the dashboard's own sort
    assert PipelineSort.VALUE.value == "value"
