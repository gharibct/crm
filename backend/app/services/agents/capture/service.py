"""Capture conversations: a message in, a draft out; confirm, cancel, choose, expire (docs/AI_AGENTS.md 6.2).

The conversation row is locked while it is worked on. The model is only called from handle_message(); confirm(), cancel()
and choose() are plain code."""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from pydantic import ValidationError
from pydantic_ai import DeferredToolRequests, DeferredToolResults, ToolDenied
from pydantic_ai.messages import ModelMessagesTypeAdapter
from pydantic_core import to_jsonable_python
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.core.config import settings
from app.crud import agents as crud
from app.models.agents import AgentCommit, AgentConversation
from app.models.users import User
from app.schemas.agents import CaptureContext, CaptureRead, Choice, DraftItemRead
from app.schemas.enums import AgentCall, AssistantChannel, DraftItemStatus
from app.schemas.enums import AgentConversationStatus as Status
from app.schemas.enums import DraftEntity as E
from app.services.agents import runtime
from app.services.agents.capture import commit, validate
from app.services.agents.capture.agent import capture_agent, user_prompt
from app.services.agents.capture.draft import Draft, Record
from app.services.agents.capture.resolve import find_records
from app.services.agents.deps import AgentDeps
from app.services.agents.runtime import AgentFailed, Users
from app.services.reference import get_settings, load_config

log = logging.getLogger(__name__)

UNAVAILABLE = "The assistant is temporarily unavailable. Nothing was lost: try again shortly, or use the normal form."
LIMIT = "I couldn't finish this in one go. Check what I have so far and tell me what is missing."
TURNS = "This conversation has reached its limit. Complete the draft in CRMpulse, or start a new one."
CHANGED = "Something changed since this draft was prepared. Check it and confirm again."
NOTHING = "I didn't find anything to record in that."
_EDITABLE = (Status.ACTIVE.value, Status.AWAITING_USER.value, Status.AWAITING_CONFIRMATION.value,
             Status.WAITING_ACCOUNT_APPROVAL.value)


def _error(code: int, key: str, message: str) -> HTTPException:
    return HTTPException(code, {"code": key, "message": message})


# --- switches ---------------------------------------------------------------------------------------------------------


async def is_on(db: AsyncSession) -> bool:
    return settings.agents_enabled and (await get_settings(db)).capture_agent_enabled


async def check_switches(db: AsyncSession) -> None:
    if not await is_on(db):
        raise _error(status.HTTP_503_SERVICE_UNAVAILABLE, "CAPTURE_OFF", "Creating records from text is not available.")


def check_rate(user_id: UUID) -> None:
    if not runtime.limiter.allow(user_id, runtime.MESSAGES_PER_HOUR):
        raise _error(status.HTTP_429_TOO_MANY_REQUESTS, "CAPTURE_RATE_LIMIT", "Too many messages in an hour. Try again later.")


def check_text(text: str) -> str:
    text = text.strip()
    if not text:
        raise _error(422, "TEXT_EMPTY", "Type or paste what should be recorded.")
    if len(text) > settings.mail_max_body_chars:
        raise _error(422, "TEXT_TOO_LONG", f"Keep the text under {settings.mail_max_body_chars:,} characters.")
    return text


# --- conversation -----------------------------------------------------------------------------------------------------


def draft_of(row: AgentConversation) -> Draft:
    return Draft.model_validate(row.draft)


def _store(row: AgentConversation, draft: Draft, state: Status | None = None) -> None:
    if not settings.agent_log_text:
        draft = draft.model_copy(update={"message": None})
    row.draft = draft.model_dump(mode="json")
    if state is not None:
        row.status = state.value
    row.updated_at = datetime.now(UTC)


def _state_for(draft: Draft) -> Status:
    if draft.ready:
        return Status.AWAITING_CONFIRMATION
    if draft.complete:  # only items that wait for the new account are left
        return Status.WAITING_ACCOUNT_APPROVAL if any(i.record and i.record.pending for i in draft.items) else Status.AWAITING_CONFIRMATION
    return Status.AWAITING_USER


async def load_own(db: AsyncSession, user_id: UUID, conversation_id: UUID, *, editable: bool = True) -> AgentConversation:
    row = await crud.own(db, user_id, conversation_id, lock=editable)
    if row is None:  # someone else's: not found, like any out-of-scope id
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Draft not found.")
    if editable and (row.status not in _EDITABLE or _expired(row)):
        raise _error(status.HTTP_409_CONFLICT, "DRAFT_CLOSED", "This draft is closed.")
    return row


def _expired(row: AgentConversation) -> bool:
    expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
    # A draft waiting for an account's approval can't be hurried by its user: its time starts with the approval.
    return row.status != Status.WAITING_ACCOUNT_APPROVAL.value and expires <= datetime.now(UTC)


async def _deps(db: AsyncSession, scope: Scope, user: User, row: AgentConversation, draft: Draft,
                sent_at: datetime | None = None) -> AgentDeps:
    now = datetime.now(UTC)
    return AgentDeps(db=db, cfg=await load_config(db), scope=scope, user=user, channel=AssistantChannel(row.channel), draft=draft,
                     today=now.astimezone().date(), sent_at=sent_at or now)


async def start(db: AsyncSession, users: Users, channel: AssistantChannel, *, thread_key: str | None = None,
                context: CaptureContext | None = None) -> AgentConversation:
    now = datetime.now(UTC)
    where = {k: v.strip() for k, v in (("account", context.account_code), ("opportunity", context.opportunity_code)) if v} if context else {}
    row = AgentConversation(
        id=uuid4(), agent="capture", user_id=users.signed_in, acting_user_id=users.acting, channel=channel.value,
        thread_key=thread_key, status=Status.ACTIVE.value, messages=[], draft=Draft(context=where).model_dump(mode="json"),
        deferred=None, turns=0, expires_at=now + timedelta(days=settings.agent_draft_ttl_days), created_at=now, updated_at=now)
    db.add(row)
    await db.flush()
    return row


async def handle_message(db: AsyncSession, scope: Scope, user: User, users: Users, row: AgentConversation, text: str,
                         sent_at: datetime | None = None) -> AgentConversation:
    """One user message: the agent works on the draft, the server re-checks it, the conversation is stored."""
    if row.turns >= settings.agent_max_turns:
        draft = draft_of(row)
        draft.message = TURNS
        _store(row, draft)
        return row
    draft = draft_of(row)
    deps = await _deps(db, scope, user, row, draft, sent_at)
    history = ModelMessagesTypeAdapter.validate_python(row.messages) if row.messages else None
    pending = (row.deferred or {}).get("tool_call_ids") if history else None
    results = DeferredToolResults(approvals={i: ToolDenied("Not confirmed: the user replied with the message below.")
                                             for i in pending}) if pending else None
    row.turns += 1
    failed: str | None = None
    try:
        result = await runtime.run(db, users, capture_agent, user_prompt(text, deps.sent_at.isoformat(timespec="minutes")),
                                   call=AgentCall.CAPTURE, resolved={"conversation": str(row.id)}, deps=deps,
                                   message_history=history, deferred_tool_results=results)
    except AgentFailed as exc:
        # What the tools put in the draft so far is kept; the half-finished exchange is not.
        failed = LIMIT if exc.code == "LIMIT" else UNAVAILABLE
        draft.message = failed
    else:
        output = result.output
        asked = isinstance(output, DeferredToolRequests)
        draft.message = None if asked else output.strip()[:1000]
        keep = settings.agent_log_text
        row.messages = to_jsonable_python(result.all_messages()) if keep else []
        row.deferred = {"tool_call_ids": [c.tool_call_id for c in output.approvals]} if asked and keep else None
    await validate.evaluate(deps)
    if not draft.items and not draft.message:
        draft.message = NOTHING
    _store(row, draft, _state_for(draft))
    await db.flush()
    return row


# --- the user's decisions ---------------------------------------------------------------------------------------------


async def confirm(db: AsyncSession, scope: Scope, user: User, row: AgentConversation) -> AgentConversation:
    """Re-validates everything against current data and permissions, then saves it in one transaction."""
    draft = draft_of(row)
    shown = {i.key: i.payload for i in draft.open_items}
    deps = await _deps(db, scope, user, row, draft)
    await validate.evaluate(deps)
    draft.message = None
    if not draft.ready:
        draft.message = "There is nothing to save yet." if not draft.open_items else (
            "Waiting for the new account's approval." if draft.complete else "This can't be saved yet: see what is open below.")
        _store(row, draft, _state_for(draft))
        return row
    if any(shown.get(i.key) != i.payload for i in draft.open_items):
        draft.message = CHANGED  # never save something other than what the user saw
        _store(row, draft, _state_for(draft))
        return row
    try:
        await commit.save_draft(deps, row.id, validate.ordered(draft.open_items))
    except (HTTPException, ValidationError, commit.Duplicates) as exc:
        reason = exc.question.prompt if isinstance(exc, commit.Duplicates) else validate.problem(exc)
        await validate.evaluate(deps)
        draft.message = f"Nothing was saved. {reason}"
        _store(row, draft, _state_for(draft))
        return row
    row.deferred = None
    _store(row, draft, Status.WAITING_ACCOUNT_APPROVAL if draft.open_items else Status.COMMITTED)
    await db.flush()
    return row


async def cancel(db: AsyncSession, row: AgentConversation) -> AgentConversation:
    draft = draft_of(row)
    draft.message = None
    row.deferred = None
    _store(row, draft, Status.CANCELLED)
    await db.flush()
    return row


async def choose(db: AsyncSession, scope: Scope, user: User, row: AgentConversation, item_key: str, field: str,
                 option_id: str) -> AgentConversation:
    """A button on the draft card: the answer to a question, or a value for a missing list field. No model call."""
    draft = draft_of(row)
    item = draft.get(item_key)
    offered: list[Choice] = []
    if item is not None and item.open:
        offered = [o for q in item.questions if q.field == field for o in q.options]
        offered += [o for m in item.missing if m.field == field for o in m.options]
    if item is None or option_id not in {o.id for o in offered}:
        raise _error(422, "CHOICE_INVALID", "That choice is no longer available.")
    item.choices[field] = option_id
    draft.message = None
    await validate.evaluate(await _deps(db, scope, user, row, draft))
    _store(row, draft, _state_for(draft))
    await db.flush()
    return row


async def mark_saved(db: AsyncSession, scope: Scope, user: User, row: AgentConversation, item_key: str, record_id: UUID
                     ) -> AgentConversation:
    """"Complete in CRMpulse": the normal form saved this item. The record must be one the user can see."""
    draft = draft_of(row)
    item = draft.get(item_key)
    if item is None or not item.open:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Draft item not found.")
    deps = await _deps(db, scope, user, row, draft)
    record = await _visible(deps, item.entity, record_id)
    if record is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Record not found.")
    item.record = record
    item.status, item.missing, item.questions, item.problems = DraftItemStatus.SAVED, [], [], []
    now = datetime.now(UTC)
    db.add(AgentCommit(id=uuid4(), conversation_id=row.id, item_key=item.key, entity=item.entity.value, action="form",
                       record_id=record_id, record_code=record.code, created_at=now, updated_at=now))
    await db.flush()
    await validate.evaluate(deps)
    _store(row, draft, _state_for(draft) if draft.open_items else Status.COMMITTED)
    return row


async def _visible(deps: AgentDeps, entity: E, record_id: UUID) -> Record | None:
    from app.models.accounts import Account, Contact
    from app.schemas.enums import AccountStatus

    if entity in (E.LEAD, E.OPPORTUNITY):
        found: Any = next(iter(await find_records(deps, lead=entity == E.LEAD, record_id=str(record_id))), None)
        return Record(id=str(found.id), code=found.code, name=found.name) if found else None
    if entity == E.ACCOUNT:
        found = await deps.db.get(Account, record_id)
        return Record(id=str(found.id), code=found.code, name=found.name,
                      pending=found.account_status != AccountStatus.APPROVED.value) if found and not found.is_hidden else None
    if entity == E.CONTACT:
        found = await deps.db.get(Contact, record_id)
        return Record(id=str(found.id), code=found.code, name=found.full_name) if found else None
    return None  # activities, tasks and changes have no prefilled form


# --- reading ----------------------------------------------------------------------------------------------------------


def read(row: AgentConversation, draft: Draft | None = None) -> CaptureRead:
    draft = draft or draft_of(row)
    titles = [i.title for i in draft.items if i.title]
    editable = row.status in _EDITABLE and not _expired(row)
    return CaptureRead(
        id=row.id, status=Status(row.status), channel=AssistantChannel(row.channel),
        title=titles[0] + (f" +{len(titles) - 1}" if len(titles) > 1 else "") if titles else "Draft",
        message=draft.message, items=[DraftItemRead.model_validate(i.model_dump()) for i in draft.items],
        can_confirm=editable and row.status == Status.AWAITING_CONFIRMATION.value,
        can_reply=editable and row.turns < settings.agent_max_turns,
        expires_at=row.expires_at, created_at=row.created_at, updated_at=row.updated_at)
