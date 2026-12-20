"""The mailbox (docs/AI_AGENTS.md 6.6) against a fake Microsoft Graph (httpx.MockTransport): who is answered, threads,
CONFIRM / CANCEL, questions with charts and Excel, notices. No email leaves the test."""

import base64
import io
import json
from datetime import UTC, date, datetime, timedelta
from html import unescape
from urllib.parse import unquote

import httpx
import pytest
from openpyxl import load_workbook
from PIL import Image
from sqlalchemy import select

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.models.accounts import Account
from app.models.agents import AgentConversation, MailMessage
from app.models.lead import Lead
from app.models.notification import Notification
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.assistant import AnswerChart, AssistantAnswer
from app.services.agents import runtime
from app.services.agents.capture import housekeeping
from app.services.channels.email import charts, parse, poller, render
from app.services.channels.email.graph import GraphClient, Mail
from tests.agent_helpers import COMMIT, capture_on, draft, model, switch

BOX = "crm-assistant@test.local"
PASS = "spf=pass (sender IP is 10.0.0.1) smtp.mailfrom=test.local; dkim=pass header.d=test.local;dmarc=pass action=none header.from={0};compauth=pass"
CLOSE = (date.today() + timedelta(days=60)).isoformat()
LEAD = {"account": "ABC Bank", "name": "Branch analytics", "sbu": "Digital"}


class FakeGraph:
    """The few Graph calls the poller makes, with folders, threads and what was sent."""

    def __init__(self) -> None:
        self.messages: dict[str, dict] = {}
        self.sent: list[dict] = []
        self.folders: dict[str, str] = {}
        self.paths: list[str] = []
        self.fail_send = False

    def add(self, text: str, *, sender: str, subject="Hello", thread="t1", auth: str | None = None, headers=(), **extra) -> str:
        mid = f"m{len(self.messages) + 1}"
        auth = PASS.format(sender.rpartition("@")[2]) if auth is None else auth
        self.messages[mid] = {
            "id": mid, "internetMessageId": f"<{mid}@mail>", "conversationId": thread, "subject": subject,
            "from": {"emailAddress": {"address": sender}}, "sender": {"emailAddress": {"address": sender}},
            "receivedDateTime": datetime.now(UTC).isoformat().replace("+00:00", "Z"), "body": {"contentType": "text", "content": text},
            "hasAttachments": False, "isRead": False, "folder": "inbox", "draft": False,
            "internetMessageHeaders": [{"name": "Authentication-Results", "value": auth}, *headers], **extra}
        return mid

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.host == "login.microsoftonline.com":
            return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
        assert request.headers["Authorization"] == "Bearer tok"
        path = unquote(request.url.path).removeprefix(f"/v1.0/users/{BOX}")
        self.paths.append(f"{request.method} {path}")
        body = json.loads(request.content) if request.content else {}
        query = request.url.params
        parts = path.strip("/").split("/")
        if path == "/mailFolders/inbox/messages":
            found = [m for m in self.messages.values() if m["folder"] == "inbox" and not m["isRead"] and not m["draft"]]
            return httpx.Response(200, json={"value": found})
        if path == "/mailFolders":
            if request.method == "POST":
                self.folders[body["displayName"]] = f"f-{body['displayName']}"
                return httpx.Response(201, json={"id": f"f-{body['displayName']}"})
            return httpx.Response(200, json={"value": [{"id": i} for n, i in self.folders.items() if f"'{n}'" in query["$filter"]]})
        if path == "/messages" and request.method == "GET":
            return httpx.Response(200, json={"value": [{"id": m["id"]} for m in self.messages.values() if f"'{m['internetMessageId']}'" in query["$filter"]]})
        if path == "/messages" or parts[-1] == "createReply":
            mid = f"d{len(self.messages) + 1}"
            origin = self.messages.get(parts[1]) if len(parts) > 1 else None
            # As Graph does: a reply is addressed to the original's Reply-To, if it has one.
            to = (origin or {}).get("replyTo") or ([origin["from"]] if origin else [])
            self.messages[mid] = {"id": mid, "internetMessageId": f"<{mid}>", "folder": "drafts", "draft": True, "isRead": True, "toRecipients": to,
                                  "conversationId": origin["conversationId"] if origin else mid, "attachments": [], **body}
            return httpx.Response(201, json={"id": mid})
        message = self.messages[parts[1]]
        match parts[-1], request.method:
            case "attachments", "POST":
                message["attachments"].append(body)
            case "send", "POST":
                if self.fail_send:
                    return httpx.Response(503, json={"error": {"code": "ServiceUnavailable"}})
                self.sent.append(message)
            case "move", "POST":
                message["folder"] = next(n for n, i in self.folders.items() if i == body["destinationId"])
            case _, "PATCH":
                message.update(body)
        return httpx.Response(200, json={})

    @property
    def last(self) -> str:
        return unescape(self.sent[-1]["body"]["content"])

    def to(self, n: int = -1) -> list[str]:
        m = self.sent[n]
        return [r["emailAddress"]["address"] for r in [*m["toRecipients"], *m["ccRecipients"], *m["bccRecipients"]]]


@pytest.fixture(autouse=True)
async def graph(seeded_db, monkeypatch):
    await capture_on(monkeypatch)
    await switch(email_channel_enabled=True)
    for name, value in {"mail_enabled": True, "mail_mailbox": BOX, "mail_tenant_id": "ten", "mail_allowed_domains": "test.local",
                        "frontend_base_url": "https://crm.test"}.items():
        monkeypatch.setattr(settings, name, value)
    async with AsyncSessionLocal() as db:
        for name in ("seller", "seller2", "manager", "presales"):
            (await db.get(User, seeded_db[name])).email = f"{name}@test.local"
        await db.commit()
    return FakeGraph()


async def poll(graph: FakeGraph) -> poller.PollStatus:
    return await poller.poll(lambda: GraphClient(httpx.MockTransport(graph)))


async def rows_of(model_, *where):
    async with AsyncSessionLocal() as db:
        return list((await db.execute(select(model_).where(*where))).scalars())


async def outcomes() -> list[str]:
    return [m.outcome for m in sorted(await rows_of(MailMessage), key=lambda m: m.created_at)]


# --- who is answered ----------------------------------------------------------------------------------------------


@pytest.mark.parametrize("sender,auth", [
    ("stranger@test.local", None),  # not a user
    ("seller@evil.example", None),  # other domain
    ("seller@test.local", PASS.format("test.local").replace("dmarc=pass", "dmarc=fail")),
    ("seller@test.local", PASS.format("test.local").replace("spf=pass", "spf=softfail")),
    ("seller@test.local", PASS.format("test.local").replace("dkim=pass", "dkim=none")),
    ("seller@test.local", PASS.format("evil.example")),  # all passed, for another domain
    ("seller@test.local", ""),
])
async def test_unverified_senders_get_one_fixed_reply(graph, sender, auth):
    with model(draft("l", "lead", **LEAD), COMMIT) as script:
        first = graph.add("New lead for ABC Bank", sender=sender, auth=auth)
        graph.add("New lead for ABC Bank", sender=sender, auth=auth, thread="t2")
        await poll(graph)
    assert not script.requests and await rows_of(AgentConversation) == []
    assert len(graph.sent) == 1 and poller.REJECTED_TEXT in graph.last and "ABC" not in graph.last
    assert await outcomes() == ["rejected_sender", "rejected_sender"]
    assert graph.messages[first]["folder"] == "Rejected" and graph.messages[first]["isRead"]


async def test_a_forged_header_below_the_servers_own_does_not_count(graph):
    graph.add("New lead", sender="seller@test.local", auth="spf=fail; dkim=none; dmarc=fail header.from=test.local",
              headers=[{"name": "Authentication-Results", "value": PASS.format("test.local")}])
    await poll(graph)
    assert await outcomes() == ["rejected_sender"]


async def test_inactive_users_and_delegates_are_refused(graph, seeded_db):
    graph.add("New lead", sender="seller@test.local", sender_=None)
    graph.messages["m1"]["sender"] = {"emailAddress": {"address": "assistant@test.local"}}
    async with AsyncSessionLocal() as db:
        (await db.get(User, seeded_db["seller2"])).is_active = False
        await db.commit()
    graph.add("New lead", sender="seller2@test.local", thread="t2")
    await poll(graph)
    assert await outcomes() == ["rejected_sender", "rejected_sender"]


async def test_robots_are_never_answered(graph):
    graph.add("I am out of office", sender="seller@test.local", headers=[{"name": "Auto-Submitted", "value": "auto-replied"}])
    graph.add("loop", sender=BOX, thread="t2")
    await poll(graph)
    assert graph.sent == [] and await outcomes() == ["other", "other"]


async def test_reply_goes_to_the_sender_only(graph):
    everyone = [{"emailAddress": {"address": a}} for a in ("boss@test.local", "customer@abc.example")]
    graph.add("Thanks!", sender="seller@test.local", toRecipients=everyone, ccRecipients=everyone, replyTo=everyone)
    await poll(graph)
    assert graph.to() == ["seller@test.local"] and poller.HELP[:40] in graph.last


async def test_paused_channel_leaves_messages_unread(graph):
    graph.add("Thanks!", sender="seller@test.local")
    await switch(email_channel_enabled=False)
    await poll(graph)
    assert graph.paths == [] and not graph.messages["m1"]["isRead"]


# --- capture by email ---------------------------------------------------------------------------------------------


async def test_draft_then_confirm_in_the_same_thread(graph, seeded_db):
    with model(draft("l", "lead", **LEAD), COMMIT) as script:
        graph.add("New lead at ABC Bank: branch analytics", sender="seller@test.local", subject="FW: ABC Bank", hasAttachments=True)
        await poll(graph)
        assert "Subject: ABC Bank" in str(script.requests[0])
        assert "Reply CONFIRM to save" in graph.last and "Branch analytics" in graph.last and "Attachments are not read" in graph.last
        assert await rows_of(Lead) == []
        graph.add("Confirm\n\nJohn Seller\nSales\n\nOn Mon, crm-assistant wrote:\n> Reply CONFIRM to save, CANCEL to discard",
                  sender="seller@test.local", subject="RE: FW: ABC Bank")
        await poll(graph)
        assert len(script.requests) == 2  # our code confirms, not the model
    lead = (await rows_of(Lead))[0]
    assert lead.owner_id == seeded_db["seller"]
    assert "Saved in CRMpulse" in graph.last and f"https://crm.test/leads/{lead.id}" in graph.last
    # A second CONFIRM shows the saved draft again and saves nothing.
    graph.add("confirm", sender="seller@test.local", subject="RE: ABC Bank")
    await poll(graph)
    assert len(await rows_of(Lead)) == 1 and lead.code in graph.last
    assert await outcomes() == ["capture"] * 3 and {m["folder"] for k, m in graph.messages.items() if k[0] == "m"} == {"Processed"}


async def test_missing_values_cancel_and_a_new_request_in_an_old_thread(graph):
    with model(draft("o", "opportunity", account="ABC Bank", name="Cloud move"), "What is it worth?",
               draft("o", "opportunity", sbu="Digital", offering="GenAI", line_value="250k", expected_close_date=CLOSE), COMMIT,
               draft("l", "lead", **LEAD), COMMIT) as script:
        graph.add("New deal with ABC Bank", sender="seller@test.local")
        await poll(graph)
        assert "Still needed" in graph.last and "What is it worth?" in graph.last
        graph.add("250k, GenAI", sender="seller@test.local", subject="Re: Hello")
        await poll(graph)
        assert "Reply CONFIRM" in graph.last and "New deal with ABC Bank" in str(script.requests[2])
        graph.add("CANCEL", sender="seller@test.local", subject="Re: Hello")
        await poll(graph)
        assert "cancelled" in graph.last and await rows_of(Opportunity) == []
        graph.add("New lead at ABC Bank", sender="seller@test.local", subject="Re: Hello")
        await poll(graph)
    assert "Branch analytics" in graph.last and len(await rows_of(AgentConversation)) == 2


async def test_confirm_with_a_change_is_not_a_confirmation(graph):
    with model(draft("l", "lead", **LEAD), COMMIT, draft("l", "lead", name="Branch BI"), COMMIT):
        graph.add("New lead at ABC Bank", sender="seller@test.local")
        await poll(graph)
        graph.add("Confirm but call it Branch BI", sender="seller@test.local", subject="Re: Hello")
        await poll(graph)
    assert await rows_of(Lead) == [] and "Branch BI" in graph.last and "Reply CONFIRM" in graph.last


async def test_someone_else_cannot_use_the_thread(graph):
    with model(draft("l", "lead", **LEAD), COMMIT):
        graph.add("New lead at ABC Bank", sender="seller@test.local")
        await poll(graph)
    graph.add("CONFIRM", sender="seller2@test.local", subject="Re: Hello")
    await poll(graph)
    assert await rows_of(Lead) == [] and poller.OTHER_WRITER in graph.last and "Branch" not in graph.last
    assert graph.to() == ["seller2@test.local"]


async def test_a_message_is_handled_once(graph):
    with model(draft("l", "lead", **LEAD), COMMIT) as script:
        mid = graph.add("New lead at ABC Bank", sender="seller@test.local")
        graph.fail_send = True
        assert (await poll(graph)).error  # worked on, but the answer didn't go out
        graph.fail_send = False
        graph.messages[mid]["isRead"] = False
        assert (await poll(graph)).error is None
    assert len(script.requests) == 2 and len(await rows_of(AgentConversation)) == 1 and graph.messages[mid]["folder"] == "Processed"


async def test_permission_rate_and_unexpected_errors(graph, monkeypatch):
    graph.add("Log a call with ABC Bank", sender="presales@test.local")
    await poll(graph)
    assert poller.NO_CAPTURE in graph.last
    with model(draft("l", "lead", **LEAD), COMMIT):
        async def broken(*args, **kwargs):
            raise RuntimeError("boom")
        monkeypatch.setattr(poller.capture, "handle_message", broken)
        graph.add("Log a new lead", sender="seller@test.local", thread="t2")
        await poll(graph)
    assert poller.TROUBLE in graph.last and "boom" not in graph.last and await rows_of(AgentConversation) == []
    monkeypatch.setattr(runtime, "MESSAGES_PER_HOUR", 1)
    graph.add("Log a new lead", sender="seller@test.local", thread="t3")
    await poll(graph)
    assert "a lot of messages" in graph.last and await outcomes() == ["capture", "failed", "other"]


# --- questions ----------------------------------------------------------------------------------------------------


async def test_a_question_is_answered_with_the_senders_scope(graph):
    graph.add("How is my pipeline this quarter?\n\nRegards,\nJohn", sender="seller@test.local")
    await poll(graph)
    assert await outcomes() == ["question"] and await rows_of(AgentConversation) == []
    assert "CRMpulse" in graph.last and "Something went wrong" not in graph.last


async def test_a_question_back_is_answered_by_number(graph, seeded_db):
    async with AsyncSessionLocal() as db:
        base = await db.get(Account, seeded_db["account"])
        values = {c.key: getattr(base, c.key) for c in Account.__table__.columns}
        from uuid import UUID
        for n, (code, name) in enumerate((("ACC-T-8", "Gulf Retail"), ("ACC-T-9", "Gulf Energy"))):
            db.add(Account(**{**values, "id": UUID(int=n + 1), "code": code, "name": name}))
        await db.commit()
    graph.add("Tell me about account Gulf?", sender="seller@test.local")
    await poll(graph)
    assert "Reply with the number" in graph.last, graph.last
    second = "Gulf Energy" if graph.last.index("Gulf Energy") > graph.last.index("Gulf Retail") else "Gulf Retail"
    graph.add("2", sender="seller@test.local", subject="Re: Hello")
    await poll(graph)
    assert second in graph.last and "Reply with the number" not in graph.last
    assert await rows_of(AgentConversation) == [] and await outcomes() == ["question", "question"]


def chart(kind: str, marker: str | None = None) -> AnswerChart:
    return AnswerChart(id="c", title="Won by quarter " * 8, kind=kind, unit="money", marker_key=marker,
                       series=[{"key": "won", "label": "Won", "token": "perf-won"}, {"key": "target", "label": "Target", "token": "chart-step"}],
                       points=[{"label": f"Quarter {i}", "values": {"won": i * 1e5, "target": None if i == 1 else 3e5}} for i in range(1, 5)])


def test_answer_email_has_charts_and_excel_above_ten_rows():
    def build(rows: int) -> AssistantAnswer:
        return AssistantAnswer(
            query_id="00000000-0000-0000-0000-000000000001", status="answered", question="q", question_type="pipeline", title="Pipeline",
            summary="Open <b>pipeline</b>", charts=[chart("bar", "target"), chart("stacked_column")], reporting_currency="USD",
            generated_at=datetime.now(UTC), link={"label": "Open in CRMpulse", "href": "/opportunities?x=1&y=2"},
            tiles=[{"key": "v", "label": "Value", "value": 1500000.0, "format": "money"}],
            table={"title": "Deals", "columns": [{"key": "name", "label": "Deal", "format": "text"}, {"key": "v", "label": "Value", "format": "money"}],
                   "rows": [{"name": f"=Deal {i}", "v": 1000.0 * i, "href": f"/opportunities/{i}"} for i in range(rows)], "total_rows": rows, "row_href_key": "href"})

    small, big = render.answer(build(10)), render.answer(build(11))
    assert [a.content_type for a in small.attachments] == ["image/png", "image/png"] and len(big.attachments) == 3
    assert "cid:chart1" in big.html and "&lt;b&gt;" in big.html
    assert 'href="' + settings.frontend_base_url.rstrip("/") + "/opportunities?x=1&amp;y=2" in small.html
    assert "=Deal 9" in big.html and "=Deal 10" not in big.html
    sheet = load_workbook(io.BytesIO(big.attachments[2].content)).active
    assert [c.value for c in sheet[sheet.max_row]] == ["=Deal 10", 10000]
    assert Image.open(io.BytesIO(big.attachments[0].content)).width == charts.WIDTH * charts.SCALE


async def test_graph_attachments(graph):
    async with GraphClient(httpx.MockTransport(graph)) as client:
        await client.send("seller@test.local", "Hi", "<p>x</p>", [render.Attachment("a.png", "image/png", b"png", content_id="c1")])
    sent = graph.sent[0]
    assert sent["subject"] == "Hi" and base64.b64decode(sent["attachments"][0]["contentBytes"]) == b"png" and sent["attachments"][0]["isInline"]


# --- notices ------------------------------------------------------------------------------------------------------


async def test_approval_notice_arrives_in_the_thread_and_can_be_confirmed(graph, manager):
    new = draft("acc", "account", name="Acme Industries", region="UAE")
    opp = draft("o", "opportunity", account="acc", name="Plant", sbu="Digital", offering="GenAI", line_value=5000, expected_close_date=CLOSE)
    with model([new, opp], COMMIT):
        graph.add("Acme Industries wants a plant system", sender="seller@test.local", subject="Log new deal")
        await poll(graph)
        graph.add("confirm please", sender="seller@test.local", subject="Re: Log new deal")
        await poll(graph)
    assert "kept until the new account is approved" in graph.last
    account = (await rows_of(Account, Account.name == "Acme Industries"))[0]
    await manager.post(f"/api/v1/accounts/{account.id}/approve", json={})
    before = len(graph.sent)
    await poll(graph)
    assert len(graph.sent) == before + 1 and "was approved" in graph.last and "Reply CONFIRM" in graph.last
    assert graph.sent[-1]["conversationId"] == "t1" and graph.to() == ["seller@test.local"]
    await poll(graph)
    assert len(graph.sent) == before + 1  # once
    graph.add("CONFIRM", sender="seller@test.local", subject="Re: Log new deal")
    await poll(graph)
    assert (await rows_of(Opportunity))[0].account_id == account.id


async def test_expiry_reminder_by_email(graph):
    with model(draft("l", "lead", **LEAD), COMMIT):
        graph.add("New lead at ABC Bank", sender="seller@test.local")
        await poll(graph)
    async with AsyncSessionLocal() as db:
        (await db.execute(select(AgentConversation))).scalar_one().expires_at = datetime.now(UTC) + timedelta(hours=5)
        await db.commit()
        await housekeeping.expire(db)
        await db.commit()
    await poll(graph)
    assert "expires tomorrow" in graph.last and (await rows_of(Notification))[0].data["email"] == "sent"


# --- reading ------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("text,expected", [
    ("CONFIRM", "confirm"), ("confirm.", "confirm"), ("Confirmed, thanks!", "confirm"), ("Confirm\nRegards,\nAsha", "confirm"),
    ("Confirm\n\nAsha Rao\nCell 123", "confirm"), ("Cancel this please", "cancel"), ("*Confirm*", "confirm"),
    ("Confirm but change the value to 300k", None), ("Please confirm the date with the customer", None),
    ("Cancel the meeting on Monday", None), ("", None), ("Yes, confirm", None)])
def test_commands(text, expected):
    assert parse.command(text) == expected


def test_quoted_history_is_cut_from_replies_only():
    def mail(subject: str) -> Mail:
        return Mail("1", "<1>", "t", subject, "a@test.local", False, datetime.now(UTC),
                    "See below\r\n\r\nFrom: Customer <c@x.example>\r\nSent: Monday\r\n\r\nWe need 50 licences", False)

    assert parse.own_text(mail("RE: Offer")) == "See below"
    assert "50 licences" in parse.own_text(mail("FW: Offer"))
    assert parse.message_text(mail("Fwd: RE: Offer")).startswith("Subject: Offer\n")


def test_scheduler_jobs_follow_the_switches(monkeypatch):
    from app.core.scheduler import build_scheduler

    assert {"agent_housekeeping", "mail_poll"} <= {j.id for j in build_scheduler().get_jobs()}
    monkeypatch.setattr(settings, "agents_enabled", False)
    assert {j.id for j in build_scheduler().get_jobs()} == {"notification_scans"}
