"""What happens to drafts without their user: the account approval hook, expiry with one reminder, retention.
No model here, and no PydanticAI import: services/accounts.py and the scheduler call it."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.crud import agents as crud
from app.models.accounts import Account
from app.models.agents import AgentConversation, MailMessage
from app.models.assistant import AssistantQuery
from app.schemas.enums import AgentConversationStatus as Status
from app.schemas.enums import AssistantChannel, DraftItemStatus
from app.services import notifications as notify_svc
from app.services.agents.capture.draft import Draft

RETENTION_DAYS = 90
_CLOSED = (Status.COMMITTED.value, Status.CANCELLED.value, Status.EXPIRED.value, Status.FAILED.value)
# notifications.data: the mailbox job (services/channels/email/notices.py) also sends these as email, once.
EMAIL_TOO = {"email": "pending"}


def link(row: AgentConversation) -> str:
    return f"/assistant?draft={row.id}"


def _names(draft: Draft) -> str:
    return ", ".join(i.title for i in draft.open_items) or "your draft"


async def account_reviewed(db: AsyncSession, account: Account, *, approved: bool, remarks: str | None) -> None:
    """Approved: the rest of the draft can be confirmed. Sent back: the draft is cancelled and its user told."""
    now = datetime.now(UTC)
    for row in await crud.waiting_for_account(db, account.id):
        draft = Draft.model_validate(row.draft)
        what = _names(draft)
        if approved:
            for item in draft.items:
                if item.status == DraftItemStatus.AFTER_APPROVAL:
                    item.status = DraftItemStatus.READY
                if item.record and item.record.id == str(account.id):
                    item.record.pending = False
            row.status, row.expires_at = Status.AWAITING_CONFIRMATION.value, now + timedelta(days=settings.agent_draft_ttl_days)
            title = f"{account.name} was approved"
            body = f"Confirm the draft to create: {what}."
        else:
            row.status = Status.CANCELLED.value
            title = f"{account.name} was sent back"
            body = f"The draft that was waiting for it was cancelled ({what}).{f' Remarks: {remarks}' if remarks else ''}"
        draft.message = None
        row.draft, row.updated_at = draft.model_dump(mode="json"), now
        await db.flush()
        await notify_svc.notify(db, recipient_id=row.acting_user_id, type="capture_account_reviewed", title=title, body=body,
                                link=link(row), entity_type="agent_conversation", entity_id=row.id,
                                data={**EMAIL_TOO, "conversation": str(row.id)})


async def expire(db: AsyncSession, now: datetime | None = None) -> dict[str, int]:
    """Closes drafts past their time; the day before, one reminder. Drafts waiting for an approval don't expire."""
    now = now or datetime.now(UTC)
    live = (Status.ACTIVE.value, Status.AWAITING_USER.value, Status.AWAITING_CONFIRMATION.value)
    rows = (await db.execute(select(AgentConversation).where(
        AgentConversation.status.in_(live), AgentConversation.expires_at <= now + timedelta(days=1)))).scalars().all()
    out = {"expired": 0, "reminded": 0}
    for row in rows:
        ends = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
        if ends <= now:
            row.status, row.updated_at, row.deferred = Status.EXPIRED.value, now, None
            out["expired"] += 1
            continue
        if row.agent != crud.CAPTURE or not (draft := Draft.model_validate(row.draft)).open_items:
            continue
        sent = await notify_svc.notify(
            db, recipient_id=row.acting_user_id, type="capture_expiring", title="A draft expires tomorrow",
            body=f"{_names(draft)}: confirm, complete or cancel it.", link=link(row), entity_type="agent_conversation",
            entity_id=row.id, data={**EMAIL_TOO, "conversation": str(row.id)},
            dedupe_key=f"capture-expiring:{row.id}:{ends.date().isoformat()}")
        out["reminded"] += sent is not None
    await db.flush()
    return out


async def clean_up(db: AsyncSession, now: datetime | None = None) -> None:
    """Retention: after 90 days a closed conversation keeps only who, when, status and what it saved (agent_commits)."""
    before = (now or datetime.now(UTC)) - timedelta(days=RETENTION_DAYS)
    unsynced = {"synchronize_session": False}  # nothing in this session reads the rows afterwards
    await db.execute(update(AgentConversation).where(AgentConversation.status.in_(_CLOSED), AgentConversation.updated_at < before)
                     .values(messages=[], deferred=None, draft=Draft().model_dump(mode="json")),
                     execution_options=unsynced)
    await db.execute(update(AssistantQuery).where(AssistantQuery.channel == AssistantChannel.AGENT.value,
                                                  AssistantQuery.created_at < before).values(question=None),
                     execution_options=unsynced)
    await db.execute(delete(MailMessage).where(MailMessage.received_at < before), execution_options=unsynced)
