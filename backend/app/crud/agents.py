"""Agent conversations: the caller's own only. Lists are short (open drafts), so they are not paged."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agents import AgentCommit, AgentConversation
from app.schemas.enums import AgentConversationStatus as Status

OPEN = (Status.ACTIVE.value, Status.AWAITING_USER.value, Status.AWAITING_CONFIRMATION.value,
        Status.WAITING_ACCOUNT_APPROVAL.value)
MAX_DRAFTS = 50
CAPTURE = "capture"  # AgentConversation.agent; the mailbox also keeps "question" rows (services/channels/email)


async def own(db: AsyncSession, user_id: UUID, conversation_id: UUID, *, lock: bool = False) -> AgentConversation | None:
    """`lock`: one change at a time, so a double CONFIRM can't save twice."""
    stmt = select(AgentConversation).where(AgentConversation.id == conversation_id, AgentConversation.agent == CAPTURE,
                                           AgentConversation.acting_user_id == user_id)
    return (await db.execute(stmt.with_for_update() if lock else stmt)).scalar_one_or_none()


async def by_thread(db: AsyncSession, channel: str, thread_key: str) -> AgentConversation | None:
    return (await db.execute(select(AgentConversation).where(
        AgentConversation.channel == channel, AgentConversation.thread_key == thread_key).with_for_update())).scalar_one_or_none()


async def open_drafts(db: AsyncSession, user_id: UUID) -> list[AgentConversation]:
    return list((await db.execute(
        select(AgentConversation).where(
            AgentConversation.acting_user_id == user_id, AgentConversation.agent == CAPTURE, AgentConversation.status.in_(OPEN),
            (AgentConversation.expires_at > datetime.now(UTC)) | (AgentConversation.status == Status.WAITING_ACCOUNT_APPROVAL.value))
        .order_by(AgentConversation.updated_at.desc()).limit(MAX_DRAFTS))).scalars())


async def waiting_for_account(db: AsyncSession, account_id: UUID) -> list[AgentConversation]:
    """Conversations that created this account and hold items until it is approved."""
    made_it = select(AgentCommit.conversation_id).where(AgentCommit.entity == "account", AgentCommit.record_id == account_id)
    return list((await db.execute(select(AgentConversation).where(
        AgentConversation.status == Status.WAITING_ACCOUNT_APPROVAL.value, AgentConversation.id.in_(made_it)))).scalars())
