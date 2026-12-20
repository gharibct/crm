"""Weekly review (docs/AI_AGENTS.md section 7): which deals are read, what of the model's answer is kept, the week's
comparison, the commentary's number check, delivery, who sees what. The model is scripted; nothing leaves the test."""

import json
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from pydantic_ai.messages import ModelResponse, TextPart
from pydantic_ai.models.function import FunctionModel
from sqlalchemy import select

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.core.scheduler import build_scheduler
from app.models.agents import AgentCommentary, AgentDealReview, AgentReviewRun, PipelineSnapshot
from app.models.assistant import AssistantQuery
from app.models.notification import Notification
from app.models.opportunity import Opportunity
from app.services.agents import runtime
from app.services.agents.review import collect, commentary, job
from app.services.agents.review.agent import Batch, check, review_agent
from app.services.agents.review.commentary import commentary_agent
from app.services.agents.review.select import pick, worth_a_look
from app.services.channels.email import poller
from app.services.channels.email.graph import GraphClient
from app.services.reference import load_config
from tests.agent_helpers import URL, allow, switch
from tests.helpers import create_opportunity
from tests.test_agent_email import BOX, FakeGraph

TODAY = date.today()
LATER = (TODAY + timedelta(days=45)).isoformat()


@pytest.fixture(autouse=True)
async def _on(seeded_db, monkeypatch):
    for name, value in {"agents_enabled": True, "agent_model": "scripted"}.items():
        monkeypatch.setattr(settings, name, value)
    runtime.get_model.cache_clear()
    await switch(review_agent_enabled=True)
    await allow("agent.review", "SALESPERSON", "SALES_MANAGER", "SALES_HEAD")


async def rows_of(model_, *where):
    async with AsyncSessionLocal() as db:
        return list((await db.execute(select(model_).where(*where))).scalars())


def finding(risk="high", reasons=(("No next step.", "next_step"),), suggestions=(), confidence="high") -> dict:
    return {"risk": risk, "confidence": confidence, "reasons": [{"text": t, "evidence": e} for t, e in reasons],
            "suggestions": [{"kind": k, "proposal": p, "why": "Because."} for k, p in suggestions]}


NOTHING = finding("none", ())


class Model:
    """Answers both agents: `findings` by deal name (default: nothing to say), `texts` in turn for the commentary."""

    def __init__(self, findings: dict[str, dict], texts: list) -> None:
        self.findings, self.texts = findings, texts
        self.batches: list[list[dict]] = []
        self.diffs: list[str] = []

    def review(self, messages, info) -> ModelResponse:
        deals = json.loads(messages[0].parts[0].content)["deals"]
        self.batches.append(deals)
        found = [{"code": d["code"], **self.findings.get(d["name"], NOTHING)} for d in deals]
        return ModelResponse(parts=[TextPart(json.dumps({"reviews": found}))])

    def comment(self, messages, info) -> ModelResponse:
        self.diffs.append(messages[0].parts[0].content)
        text = self.texts.pop(0) if self.texts else "A quiet week."
        return ModelResponse(parts=[TextPart(json.dumps({"headline": text, "sections": [{"title": "Deals", "text": "See below."}]}))])


@contextmanager
def scripted(findings: dict | None = None, *texts: str):
    m = Model(findings or {}, list(texts))
    with review_agent.override(model=FunctionModel(m.review)), commentary_agent.override(model=FunctionModel(m.comment)):
        yield m


async def run(owner: UUID | None = None, today: date | None = None) -> AgentReviewRun:
    async with AsyncSessionLocal() as db:
        row = await job.start(db, owner)
        await db.commit()
    await job.execute(row.id, today)
    return next(r for r in await rows_of(AgentReviewRun) if r.id == row.id)


async def change(opp: dict, **values) -> None:
    async with AsyncSessionLocal() as db:
        row = await db.get(Opportunity, UUID(opp["id"]))
        for k, v in values.items():
            setattr(row, k, v)
        await db.commit()


async def facts(owner: UUID) -> dict[str, collect.Deal]:
    async with AsyncSessionLocal() as db:
        return {d.name: d for d in await collect.open_deals(db, await load_config(db), owner, TODAY)}


# --- what is read -------------------------------------------------------------------------------------------------


async def test_facts_of_a_deal(seller, seeded_db):
    opp = await create_opportunity(seller, seeded_db, name="Bank core", next_step="Send offer", expected_close_date=LATER)
    for days in (10, 20, 30):
        resp = await seller.patch(f"/api/v1/opportunities/{opp['id']}", json={"expected_close_date": (TODAY + timedelta(days=50 + days)).isoformat()})
        assert resp.status_code == 200, resp.text
    activity = {"type_id": str(seeded_db["ACTIVITY_TYPE:Phone Call"]), "purpose_id": str(seeded_db["ACTIVITY_PURPOSE:Introduction"]),
                "context_type": "opportunity", "opportunity_id": opp["id"], "activity_at": datetime.now(UTC).isoformat(), "notes": "Budget cut. " * 80}
    for n in range(6):
        resp = await seller.post("/api/v1/activities", json={**activity, "subject": f"Meeting {n}"})
        assert resp.status_code == 201, resp.text
    deal = (await facts(seeded_db["seller"]))["Bank core"]
    seen = deal.facts()
    assert seen["close_date_moves"] == 3 and seen["next_step"] == "Send offer" and seen["account"] == "ABC Bank"
    assert len(seen["activities"]) == 5 and len(seen["activities"][0]["notes"]) <= collect.NOTES_CHARS + 1
    assert not {"id", "owner_id", "stages"} & set(seen) and json.dumps(seen)
    assert deal.stage not in seen["possible_stages"] and seen["possible_stages"]
    assert "Closed Won" not in seen["possible_stages"] and "Closed Lost" not in seen["possible_stages"]


def _deal(**over) -> collect.Deal:
    base = dict(id=uuid4(), owner_id=uuid4(), code="OPP-1", name="D", account="A", stage="Identify", funnel="L3", probability=10,
                stage_default_probability=10, value_usd=1000, expected_close_date=TODAY + timedelta(days=90), close_date_moves=0,
                days_in_stage=3, next_step="Call", next_follow_up_date=None, qualification_remarks=None, hold_remarks=None,
                attention_flags=[], last_activity_date=TODAY, activities=[{"date": TODAY.isoformat(), "type": "Call", "subject": "x", "notes": None}],
                stages={"Proposal": uuid4()})
    return collect.Deal(**{**base, **over})


@pytest.mark.parametrize("over,wanted", [
    ({}, False), ({"funnel": "L1"}, True), ({"funnel": "L2"}, True), ({"attention_flags": ["past_close"]}, True),
    ({"close_date_moves": 1}, False), ({"close_date_moves": 2}, True), ({"last_activity_date": None}, True),
    ({"last_activity_date": TODAY - timedelta(days=30)}, False), ({"last_activity_date": TODAY - timedelta(days=31)}, True),
    ({"probability": 11}, True), ({"probability": 5}, False)])
def test_pre_selection(over, wanted):
    assert worth_a_look(_deal(**over), TODAY) is wanted


def test_the_cap_keeps_the_largest():
    deals = [_deal(code=f"OPP-{n}", funnel="L1", value_usd=n) for n in range(10)]
    assert [d.code for d in pick(deals, TODAY, 3)] == ["OPP-9", "OPP-8", "OPP-7"]


# --- what is kept -------------------------------------------------------------------------------------------------


def _check(deal, **found):
    return check(Batch.model_validate({"reviews": [{"code": deal.code, **finding(**found)}]}), [deal], TODAY)


def test_invented_evidence_is_dropped():
    deal = _deal()
    kept = _check(deal, reasons=[("No champion.", "champion"), ("No next step.", "Next step"), ("Met today.", TODAY.isoformat()),
                                 ("Met in May.", "2020-05-01")])
    assert [r.evidence for r in kept[0][1].reasons] == ["next_step", TODAY.isoformat()]
    assert _check(deal, reasons=[("No champion.", "champion")]) == []  # flagged without a reason left
    assert _check(deal, risk="none", reasons=[("x", "next_step")])[0][1].reasons == []


def test_unknown_and_repeated_deals_are_dropped():
    deal = _deal()
    batch = Batch.model_validate({"reviews": [{"code": c, **finding()} for c in ("OPP-99", "OPP-1", "OPP-1")]})
    assert [d.code for d, _, _ in check(batch, [deal], TODAY)] == ["OPP-1"]


def test_only_usable_proposals_are_kept():
    deal = _deal()
    tomorrow = (TODAY + timedelta(days=1)).isoformat()
    kept = _check(deal, suggestions=[
        ("close_date", tomorrow), ("close_date", "next month"), ("close_date", (TODAY - timedelta(days=1)).isoformat()),
        ("close_date", deal.expected_close_date.isoformat()), ("probability", "5%"), ("probability", "140"), ("probability", "10"),
        ("stage", "proposal"), ("stage", "Closed Won"), ("next_step", "Meet the CFO"), ("follow_up", tomorrow), ("other", " ")])[0][2]
    assert [(s["kind"], s["value"]) for s in kept] == [
        ("close_date", tomorrow), ("probability", "5"), ("stage", str(deal.stages["Proposal"])), ("next_step", "Meet the CFO"),
        ("follow_up", tomorrow)]


# --- the numbers of the commentary --------------------------------------------------------------------------------


@pytest.mark.parametrize("text,wrong", [
    ("2 deals won, USD 1.2M", set()), ("Two deals won, 1.2 million", set()), ("3 deals won", {"3"}), ("Three deals won", {"3"}),
    ("USD 1.3M", {"1.3m"}), ("OPP-2026-0012 slipped to 18 Nov 2026", set()), ("OPP-2026-0013", {"opp-2026-0013"}),
    ("up 20%", {"20%"}), ("one of the deals, value 1,200", set()), ("a 2-week delay", set()), ("Won in Q3", {"q3"}), ("2026", set())])
def test_number_check(text, wrong):
    inputs = {"won": {"count": 2, "value": "USD 1.2M"}, "deals": [{"code": "OPP-2026-0012", "note": "18 Nov 2026", "v": 1200}]}
    assert commentary.unknown_numbers(commentary.Commentary(headline=text, sections=[]), inputs) == wrong


async def test_commentary_is_written_again_then_by_the_template(manager, seller, seeded_db):
    await create_opportunity(seller, seeded_db, name="Bank core")
    with scripted(None, "We won 999 deals.", "Nothing closed this week.") as m:
        await run(seeded_db["manager"])
    assert len(m.diffs) == 2 and "999" in m.diffs[1]
    (first,) = await rows_of(AgentCommentary)
    assert first.headline == "Nothing closed this week." and not first.fallback
    with scripted(None, "We won 999 deals.", "We won 998 deals."):
        second = await run(seeded_db["manager"])
    (row,) = await rows_of(AgentCommentary, AgentCommentary.run_id == second.id)
    assert row.fallback and row.headline.startswith("0 deals won") and row.inputs["open_pipeline"]["deals"] == 1
    assert commentary.unknown_numbers(commentary.Commentary(headline=row.headline, sections=row.sections), row.inputs) == set()
    assert (await manager.get(f"{URL}/commentary")).json()["fallback"] is True


# --- the week -----------------------------------------------------------------------------------------------------


async def test_first_run_uses_stage_history_then_the_snapshot(manager, seller, seller2, seeded_db):
    stays = await create_opportunity(seller, seeded_db, name="Stays", expected_close_date=LATER)
    await create_opportunity(seller2, seeded_db, name="Other team")
    with scripted() as m:
        await run()
    diffs = [json.loads(d) for d in m.diffs]
    mine = next(d for d in diffs if d["open_pipeline"]["deals"] == 1 and "Stays" in json.dumps(d))
    assert mine["new"]["count"] == 1 and "slipped" not in mine and "First review" in mine["note"]
    assert "Other team" not in json.dumps(mine)
    assert max(d["new"]["count"] for d in diffs) == 2  # the Sales Head sees both
    assert {s.opportunity_id for s in await rows_of(PipelineSnapshot)} >= {UUID(stays["id"])}

    # a week later: the snapshot is the comparison
    async with AsyncSessionLocal() as db:
        for s in (await db.execute(select(PipelineSnapshot))).scalars():
            s.taken_on = TODAY - timedelta(days=7)
        await db.commit()
    lost = await create_opportunity(seller, seeded_db, name="Goes", expected_close_date=LATER)
    resp = await seller.post(f"/api/v1/opportunities/{lost['id']}/transition", json={
        "sub_stage_id": str(seeded_db["stage:Closed Lost"]), "effective_date": TODAY.isoformat(),
        "loss_reason_id": str(next(v for k, v in seeded_db.items() if str(k).startswith("LOSS_REASON:"))), "remarks": "Gone"})
    assert resp.status_code == 200, resp.text
    await change(stays, expected_close_date=TODAY + timedelta(days=300), estimated_value_usd=250_000,
                 sub_stage_id=seeded_db["stage:Solution Development"])
    with scripted({"Stays": finding()}) as m:
        await run(seeded_db["manager"])
    diff = json.loads(m.diffs[0])
    assert diff["slipped"]["count"] == 1 and diff["slipped"]["largest"][0]["code"] == stays["code"]
    assert diff["value_changes"]["largest"][0]["note"] == "was USD 100K" and "note" not in diff
    assert diff["lost"]["count"] == 1 and diff["lost"]["largest"][0]["note"] and diff["won"]["count"] == 0


async def test_a_second_run_on_the_same_day_replaces_the_snapshot(seller, seeded_db):
    await create_opportunity(seller, seeded_db)
    with scripted():
        await run()
        await run()
    assert len(await rows_of(PipelineSnapshot)) == 1


# --- a whole run --------------------------------------------------------------------------------------------------


async def test_run_reviews_notifies_and_changes_nothing(admin, seller, seller2, manager, seeded_db):
    opp = await create_opportunity(seller, seeded_db, name="Bank core", expected_close_date=LATER)
    await create_opportunity(seller, seeded_db, name="Fine", expected_close_date=LATER)
    await create_opportunity(seller2, seeded_db, name="Other", expected_close_date=LATER)
    before = (await seller.get(f"/api/v1/opportunities/{opp['id']}")).json()
    found = finding(suggestions=[("next_step", "Meet the CFO"), ("probability", "5")])
    with scripted({"Bank core": found, "Other": finding("medium")}, "Quiet.", "Quiet.", "Quiet."):
        resp = await admin.post(f"{URL}/admin/review/run", json={})
    assert resp.status_code == 202, resp.text
    (row,) = await rows_of(AgentReviewRun)
    assert (row.status, row.owners, row.deals, row.error) == ("done", 2, 3, None) and row.finished_at
    assert (await seller.get(f"/api/v1/opportunities/{opp['id']}")).json() == before
    notes = await rows_of(Notification, Notification.type.in_(["weekly_review", "weekly_commentary"]))
    by = {(n.recipient_id, n.type): n.title for n in notes}
    assert by[seeded_db["seller"], "weekly_review"] == "Weekly review: 1 deal needs attention"
    assert (seeded_db["manager"], "weekly_commentary") in by and (seeded_db["seller"], "weekly_commentary") not in by
    assert len(notes) == 2 + 3  # two owners; manager, manager2 and head
    logged = await rows_of(AssistantQuery, AssistantQuery.channel == "agent")
    assert {q.question_type for q in logged} == {"review", "commentary"}
    assert all(q.question is None for q in logged)  # deal notes don't reach the Administrator's log

    mine = (await seller.get(f"{URL}/reviews")).json()
    assert mine["reviewed"] == 2 and [i["deal"]["name"] for i in mine["items"]] == ["Bank core"]
    assert [s["value"] for s in mine["items"][0]["suggestions"]] == ["Meet the CFO", "5"]
    team = (await manager.get(f"{URL}/reviews/team")).json()
    assert [i["owner_name"] for i in team["items"]] == ["Seller"] and team["reviewed"] == 2
    assert (await manager.get(f"{URL}/reviews")).json()["items"] == []
    assert (await manager.get(f"{URL}/reviews/team", params={"owner": str(seeded_db["seller2"])})).status_code == 404
    assert len((await manager.get(f"{URL}/reviews/team", params={"owner": str(seeded_db["seller"])})).json()["items"]) == 1
    assert (await manager.get(f"{URL}/commentary")).json()["headline"] == "Quiet."


async def test_a_run_for_one_person_is_only_theirs(admin, seller, seller2, seeded_db):
    await create_opportunity(seller, seeded_db, name="Bank core")
    await create_opportunity(seller2, seeded_db, name="Other")
    with scripted({"Other": finding(), "Bank core": finding()}):
        first = await run()
        resp = await admin.post(f"{URL}/admin/review/run", json={"owner_id": str(seeded_db["seller"])})
    assert resp.status_code == 202
    assert (await seller.get(f"{URL}/reviews")).json()["run"]["id"] == resp.json()["id"]
    theirs = (await seller2.get(f"{URL}/reviews")).json()
    assert theirs["run"]["id"] == str(first.id) and len(theirs["items"]) == 1 and len(theirs["runs"]) == 1
    assert (await seller2.get(f"{URL}/reviews", params={"run": resp.json()["id"]})).status_code == 404
    bad = await admin.post(f"{URL}/admin/review/run", json={"owner_id": str(seeded_db["finance"])})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "REVIEW_OWNER"


async def test_one_failed_batch_does_not_lose_the_rest(seller, seller2, seeded_db):
    await create_opportunity(seller, seeded_db, name="Bank core")
    await create_opportunity(seller2, seeded_db, name="Other")

    def broken(messages, info):
        if "Bank core" in messages[0].parts[0].content:
            return ModelResponse(parts=[TextPart("not json")])
        return m.review(messages, info)

    with scripted({"Other": finding()}) as m, review_agent.override(model=FunctionModel(broken)):
        row = await run()
    assert row.status == "done" and row.error.startswith("1 part failed") and row.deals == 1
    assert len(await rows_of(PipelineSnapshot)) == 2
    with scripted(), review_agent.override(model=FunctionModel(lambda *_: ModelResponse(parts=[TextPart("no")]))):
        assert (await run()).status == "failed"


async def test_answers_to_a_review(seller, seller2, manager, seeded_db):
    opp = await create_opportunity(seller, seeded_db, name="Bank core")
    with scripted({"Bank core": finding(suggestions=[("next_step", "Meet the CFO")])}):
        await run()
    (row,) = await rows_of(AgentDealReview)
    url = f"{URL}/reviews/{row.id}"
    for other in (seller2, manager):  # a manager reads, the owner answers
        assert (await other.post(f"{url}/dismiss", json={})).status_code == 404
    assert (await seller.post(f"{url}/feedback", json={"feedback": "up"})).status_code == 204
    assert (await seller.post(f"{url}/applied", json={"suggestion": 3})).status_code == 404
    assert (await seller.post(f"{url}/applied", json={"suggestion": 0})).status_code == 204
    again = await seller.post(f"{url}/dismiss", json={"reason": "Wrong"})
    assert again.status_code == 409 and again.json()["detail"]["code"] == "REVIEW_ANSWERED"
    (item,) = (await seller.get(f"{URL}/reviews")).json()["items"]
    assert item["status"] == "applied" and item["feedback"] == "up" and item["suggestions"][0]["applied"] is True
    await change(opp, owner_id=seeded_db["seller2"])  # a transferred deal leaves with its owner
    assert (await seller.get(f"{URL}/reviews")).json()["items"] == []
    assert (await seller2.get(f"{URL}/reviews")).json()["items"] == []
    assert (await seller.post(f"{url}/feedback", json={"feedback": None})).status_code == 404


async def test_dismiss_keeps_the_reason(seller, seeded_db):
    await create_opportunity(seller, seeded_db, name="Bank core")
    with scripted({"Bank core": finding()}):
        await run()
    (row,) = await rows_of(AgentDealReview)
    assert (await seller.post(f"{URL}/reviews/{row.id}/dismiss", json={"reason": " Already agreed "})).status_code == 204
    (row,) = await rows_of(AgentDealReview)
    assert (row.status, row.dismiss_reason) == ("dismissed", "Already agreed")


# --- guards -------------------------------------------------------------------------------------------------------


async def test_permissions_and_switches(admin, seller, presales, seeded_db, monkeypatch):
    for path in ("/reviews", "/reviews/team", "/commentary"):
        assert (await presales.get(URL + path)).status_code == 403, path
    for path in ("/reviews/team", "/commentary"):  # no team
        assert (await seller.get(URL + path)).status_code == 403, path
    assert (await seller.post(f"{URL}/admin/review/run", json={})).status_code == 403
    assert (await seller.get(f"{URL}/reviews")).json() == {"run": None, "runs": [], "reviewed": 0, "items": []}
    assert (await seller.get("/api/v1/assistant/status")).json()["can_review"] is True
    await switch(review_agent_enabled=False)
    assert (await admin.post(f"{URL}/admin/review/run", json={})).status_code == 409
    assert (await seller.get(f"{URL}/reviews")).status_code == 200  # past reviews stay
    assert (await seller.get("/api/v1/assistant/status")).json()["can_review"] is False
    await job.scheduled()
    assert await rows_of(AgentReviewRun) == []
    monkeypatch.setattr(settings, "agents_enabled", False)
    assert (await seller.get(f"{URL}/reviews")).status_code == 503
    assert build_scheduler().get_job("weekly_review") is None


async def test_one_run_at_a_time_and_a_cut_off_run(admin, seeded_db):
    async with AsyncSessionLocal() as db:
        row = await job.start(db)
        await db.commit()
    assert (await admin.post(f"{URL}/admin/review/run", json={})).json()["detail"]["code"] == "REVIEW_RUNNING"
    async with AsyncSessionLocal() as db:
        (await db.get(AgentReviewRun, row.id)).started_at = datetime.now(UTC) - timedelta(hours=7)
        await db.commit()
    with scripted():
        assert (await admin.post(f"{URL}/admin/review/run", json={})).status_code == 202
    assert sorted(r.status for r in await rows_of(AgentReviewRun)) == ["done", "failed"]


def test_schedule(monkeypatch):
    trigger = build_scheduler().get_job("weekly_review").trigger
    assert "day_of_week='mon'" in str(trigger) and "hour='6'" in str(trigger)


# --- email and administration -------------------------------------------------------------------------------------


async def test_digests_by_email_once(seller, manager, seeded_db, monkeypatch):
    for name, value in {"mail_enabled": True, "mail_mailbox": BOX, "mail_tenant_id": "ten", "mail_allowed_domains": "example.com"}.items():
        monkeypatch.setattr(settings, name, value)
    await switch(email_channel_enabled=True)
    await create_opportunity(seller, seeded_db, name="Bank <b>core</b>")
    found = finding(reasons=[("Budget <script> cut.", "next_step")], suggestions=[("next_step", "Meet the CFO")])
    with scripted({"Bank <b>core</b>": found}, "A quiet week.", "A quiet week.", "A quiet week."):
        await run()
    graph = FakeGraph()
    for _ in range(2):
        await poller.poll(lambda: GraphClient(httpx.MockTransport(graph)))
    by = {graph.to(n)[0]: graph.sent[n] for n in range(len(graph.sent))}
    assert len(graph.sent) == 4  # the seller's digest; manager, manager2 and head get the commentary
    mine, team = by["seller@example.com"]["body"]["content"], by["manager@example.com"]["body"]["content"]
    assert "Meet the CFO" in mine and "&lt;script&gt;" in mine and "<script>" not in mine and "/weekly-review" in mine
    assert "A quiet week." in team and "Budget" in team and "Seller" in team and "Meet the CFO" not in team
    assert "Budget" not in by["manager2@example.com"]["body"]["content"]


async def test_administration_numbers(admin, seller, seeded_db):
    await create_opportunity(seller, seeded_db, name="Bank core")
    await create_opportunity(seller, seeded_db, name="Second")
    with scripted({"Bank core": finding(), "Second": finding()}):
        await run()
    row = (await rows_of(AgentDealReview))[0]
    await seller.post(f"{URL}/reviews/{row.id}/dismiss", json={})
    stats = (await admin.get(f"{URL}/admin")).json()["stats"]
    assert (stats["deals_flagged"], stats["applied_pct"], stats["dismissed_pct"]) == (2, 0, 50)
    assert stats["last_run"]["status"] == "done" and stats["last_run"]["deals"] == 2
    export = await admin.get(f"{URL}/admin/pilot-export")
    assert export.status_code == 200 and export.content[:2] == b"PK"
    for path in ("/admin/pilot-export", "/admin/conversations"):
        assert (await seller.get(URL + path)).status_code == 403
    assert (await admin.get(f"{URL}/admin/conversations")).json()["total"] == 0
