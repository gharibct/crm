"""The mailbox job: reads unread messages, hands them to Ask CRMpulse or the capture agent as their sender, answers the
sender only. Runs on the scheduler instance, one poll at a time.

A message is claimed (mail_messages) before it is worked on and never worked on twice: after a crash its writer may get
no answer, but never two records."""

import asyncio
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, build_scope
from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.crud import agents as crud
from app.models.agents import AgentConversation, MailMessage
from app.models.users import User
from app.schemas.assistant import AssistantAnswer, Clarify, RouteIn, RunIn
from app.schemas.enums import AgentConversationStatus as Status
from app.schemas.enums import AssistantChannel, AssistantStatus, Intent, MailOutcome
from app.services.agents import intake, runtime
from app.services.agents.capture import replies
from app.services.agents.capture import service as capture
from app.services.agents.runtime import Users
from app.services.assistant import engine
from app.services.assistant.llm.base import AssistantError
from app.services.channels.email import notices, parse, render
from app.services.channels.email.graph import GraphClient, GraphError, Mail
from app.services.channels.email.render import Email
from app.services.reference import get_settings

log = logging.getLogger(__name__)

CHANNEL = AssistantChannel.EMAIL
PROCESSED, REJECTED = "Processed", "Rejected"
REJECTED_TEXT = ("This mailbox only answers registered CRMpulse users who write from their company address. "
                 "Your message was not processed.")
HELP = ("I can answer questions about sales, pipeline, targets, leads and accounts, and record what you write: meetings, "
        "calls, tasks, new leads, opportunities, accounts and contacts, next steps and stage changes.")
NO_CAPTURE = "Your role can't create records through the assistant."
CAPTURE_OFF = "Creating records by email is not available at the moment."
NO_ASK = "Your role can't ask the assistant questions."
TROUBLE = "Something went wrong with your message and nothing was saved. Please send it again, or use CRMpulse."
OTHER_WRITER = "This thread belongs to someone else's draft. Start a new email instead of replying here."
QUESTION = "question"  # AgentConversation.agent: a question waiting for the number of an option


@dataclass
class PollStatus:
    """For Administration. Kept in memory: the mailbox is polled by one process."""

    at: datetime | None = None
    error: str | None = None
    handled: int = 0


last_poll = PollStatus()


async def is_on(db: AsyncSession) -> bool:
    return settings.agents_enabled and settings.mail_enabled and (await get_settings(db)).email_channel_enabled


async def poll(client: Callable[[], GraphClient] = GraphClient) -> PollStatus:
    """One run of the job. Paused (the Administration switch): messages stay unread."""
    global last_poll
    async with AsyncSessionLocal() as db:
        if not await is_on(db):
            return last_poll
    now = PollStatus(at=datetime.now(UTC))
    try:
        async with client() as graph:
            for mail in await graph.unread():
                await _handle(graph, mail)
                now.handled += 1
            await notices.send_pending(graph)
    except GraphError as exc:
        now.error = str(exc)
        log.warning("mailbox poll failed: %s", exc)
    last_poll = now
    return now


# --- one message ------------------------------------------------------------------------------------------------------


async def _handle(graph: GraphClient, mail: Mail) -> None:
    reply, folder = None, PROCESSED
    async with AsyncSessionLocal() as db:
        row_id = await _claim(db, mail)
        if row_id is not None:
            user = await _sender(db, mail)
            user_id = user.id if user else None
            if parse.is_automatic(mail):
                outcome = MailOutcome.OTHER
            elif user is None:
                outcome, folder = MailOutcome.REJECTED_SENDER, REJECTED
                if not await _rejected_lately(db, mail.sender, row_id):
                    reply = render.simple(REJECTED_TEXT)
            else:
                try:
                    outcome, reply = await _work(db, user, mail)
                except Exception:  # noqa: BLE001 - one message must not stop the mailbox
                    log.exception("mail message failed")
                    await db.rollback()
                    outcome, reply = MailOutcome.FAILED, render.simple(TROUBLE)
            row = await db.get(MailMessage, row_id)
            row.outcome, row.user_id, row.updated_at = outcome.value, user_id, datetime.now(UTC)
            await db.commit()
    # The answer goes out after the commit: never "saved" for something that wasn't.
    if reply is not None:
        await graph.reply(mail.id, mail.sender, reply.html, reply.attachments)
    await graph.file_away(mail.id, folder)


async def _claim(db: AsyncSession, mail: Mail) -> UUID | None:
    now = datetime.now(UTC)
    row = MailMessage(id=uuid4(), internet_message_id=mail.internet_message_id, conversation_key=mail.conversation_id,
                      sender=mail.sender[:320], user_id=None, outcome=MailOutcome.FAILED.value, received_at=mail.received_at,
                      created_at=now, updated_at=now)
    db.add(row)
    try:
        await db.commit()
    except IntegrityError:  # seen before
        await db.rollback()
        return None
    return row.id


async def _sender(db: AsyncSession, mail: Mail) -> User | None:
    if not parse.sender_verified(mail):
        return None
    return (await db.execute(select(User).where(func.lower(User.email) == mail.sender, User.is_active.is_(True)))).scalar_one_or_none()


async def _rejected_lately(db: AsyncSession, sender: str, row_id: UUID) -> bool:
    """One fixed answer per sender per day: the address may be forged."""
    return bool(await db.scalar(select(func.count()).select_from(MailMessage).where(
        MailMessage.sender == sender, MailMessage.id != row_id, MailMessage.outcome == MailOutcome.REJECTED_SENDER.value,
        MailMessage.created_at > datetime.now(UTC) - timedelta(days=1))))


async def _work(db: AsyncSession, user: User, mail: Mail) -> tuple[MailOutcome, Email]:
    """Everything below runs as the sender: their permissions, their visibility."""
    scope, users = await build_scope(db, user), Users(user.id, user.id)
    if not runtime.limiter.allow(user.id, runtime.MESSAGES_PER_HOUR):
        return MailOutcome.OTHER, render.simple("That is a lot of messages in one hour. Please try again later.")
    thread = await crud.by_thread(db, CHANNEL.value, mail.conversation_id)
    if thread is not None and thread.acting_user_id != user.id:
        return MailOutcome.OTHER, render.simple(OTHER_WRITER)
    if thread is not None and thread.agent == QUESTION:
        answered = await _answer_choice(db, scope, user, mail, thread)
        if answered is not None:
            return MailOutcome.QUESTION, answered
        thread = None
    if thread is not None:
        open_ = await _open(db, user, thread)
        word = parse.command(parse.own_text(mail))
        if word or open_:
            return MailOutcome.CAPTURE, await _continue(db, scope, user, users, mail, thread, word, open_)
        thread.thread_key = None  # finished: this is a new request in an old thread
        await db.flush()
    return await _new(db, scope, user, users, mail)


async def _open(db: AsyncSession, user: User, thread: AgentConversation) -> bool:
    try:
        await capture.load_own(db, user.id, thread.id)
    except HTTPException:
        return False
    return True


async def _refused(db: AsyncSession, scope: Scope) -> str | None:
    return CAPTURE_OFF if not await capture.is_on(db) else None if scope.can("agent.capture") else NO_CAPTURE


async def _continue(db: AsyncSession, scope: Scope, user: User, users: Users, mail: Mail, thread: AgentConversation,
                    word: str | None, open_: bool) -> Email:
    if reason := await _refused(db, scope):
        return render.simple(reason)
    if open_ and word == "confirm":
        await capture.confirm(db, scope, user, thread)
    elif open_ and word == "cancel":
        await capture.cancel(db, thread)
    elif open_:
        await capture.handle_message(db, scope, user, users, thread, parse.own_text(mail) or parse.subject_text(mail), mail.received_at)
    # A CONFIRM for a finished draft gets the draft as it ended.
    return Email(replies.capture_html(capture.read(thread), attachments=mail.has_attachments))


async def _new(db: AsyncSession, scope: Scope, user: User, users: Users, mail: Mail) -> tuple[MailOutcome, Email]:
    text = parse.message_text(mail)
    try:
        intent = await intake.classify(db, users, text)
    except AssistantError:
        return MailOutcome.FAILED, render.simple(engine.FAILED_MESSAGES["LLM_UNAVAILABLE"])
    if intent == Intent.QUESTION:
        return MailOutcome.QUESTION, await _ask(db, scope, user, mail)
    if intent == Intent.OTHER:
        return MailOutcome.OTHER, render.simple(HELP)
    if reason := await _refused(db, scope):
        return MailOutcome.CAPTURE, render.simple(reason)
    row = await capture.start(db, users, CHANNEL, thread_key=mail.conversation_id)
    await capture.handle_message(db, scope, user, users, row, text, mail.received_at)
    return MailOutcome.CAPTURE, Email(replies.capture_html(capture.read(row), attachments=mail.has_attachments))


# --- questions --------------------------------------------------------------------------------------------------------


async def _ask(db: AsyncSession, scope: Scope, user: User, mail: Mail) -> Email:
    if not scope.can("assistant.ask"):
        return render.simple(NO_ASK)
    try:
        await engine.check_switches(db)
        answer = await engine.ask(db, scope, user, user, parse.question_text(mail), CHANNEL)
    except HTTPException as exc:  # switched off, too long
        return render.simple(exc.detail["message"] if isinstance(exc.detail, dict) else str(exc.detail))
    return await _answered(db, user, mail, answer, {})


async def _answered(db: AsyncSession, user: User, mail: Mail, answer: AssistantAnswer, choices: dict[str, str]) -> Email:
    """Asked back: the route waits in the thread for the number of an option."""
    if answer.status == AssistantStatus.CLARIFY and answer.clarify and answer.clarify.options and answer.route:
        now = datetime.now(UTC)
        db.add(AgentConversation(
            id=uuid4(), agent=QUESTION, user_id=user.id, acting_user_id=user.id, channel=CHANNEL.value, thread_key=mail.conversation_id,
            status=Status.AWAITING_USER.value, messages=[], deferred=None, turns=0, created_at=now, updated_at=now,
            expires_at=now + timedelta(days=settings.agent_draft_ttl_days),
            draft={"route": answer.route.model_dump(mode="json"), "clarify": answer.clarify.model_dump(mode="json"), "choices": choices,
                   "question": answer.question if settings.agent_log_text else None}))
        await db.flush()
    # Charts are drawn off the event loop.
    return await asyncio.to_thread(render.answer, answer)


async def _answer_choice(db: AsyncSession, scope: Scope, user: User, mail: Mail, thread: AgentConversation) -> Email | None:
    """None: the reply isn't the number of an option, so it is a new message."""
    state = thread.draft
    await db.delete(thread)
    await db.flush()
    number, clarify = parse.number_choice(parse.own_text(mail)), Clarify.model_validate(state["clarify"])
    if number is None or not 1 <= number <= len(clarify.options):
        return None
    if not scope.can("assistant.ask"):
        return render.simple(NO_ASK)
    choices = {**state["choices"], clarify.param: clarify.options[number - 1].id}
    try:
        await engine.check_switches(db)
    except HTTPException as exc:
        return render.simple(exc.detail["message"])
    answer = await engine.run(db, scope, user, user, RunIn(route=RouteIn.model_validate(state["route"]), question=state["question"],
                                                         choices=choices), CHANNEL)
    return await _answered(db, user, mail, answer, choices)

