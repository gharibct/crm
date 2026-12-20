"""AI agents (docs/AI_AGENTS.md section 9, db/tables/17_agents.sql): capture conversations and what they saved, the
mailbox log, weekly pipeline snapshots and the weekly review's results."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey
from app.models.types import PortableJSON


class AgentConversation(Base, UUIDPrimaryKey, TimestampColumns):
    """One capture conversation with its draft. Only `acting_user_id`'s scope and permissions ever apply to it."""

    __tablename__ = "agent_conversations"

    agent: Mapped[str]  # capture
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))  # who is signed in
    acting_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))  # differs under Work as
    channel: Mapped[str]  # schemas.enums.AssistantChannel: email | web
    thread_key: Mapped[str | None]  # the mailbox conversation id (email)
    status: Mapped[str]  # schemas.enums.AgentConversationStatus
    messages: Mapped[list[Any]] = mapped_column(PortableJSON)  # the agent's message history; [] when AGENT_LOG_TEXT=false
    draft: Mapped[dict[str, Any]] = mapped_column(PortableJSON)
    deferred: Mapped[dict[str, Any] | None] = mapped_column(PortableJSON)  # the pending request_commit
    turns: Mapped[int]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AgentCommit(Base, UUIDPrimaryKey, TimestampColumns):
    """One record a confirmation created or changed."""

    __tablename__ = "agent_commits"

    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agent_conversations.id"), index=True)
    item_key: Mapped[str]
    entity: Mapped[str]
    action: Mapped[str]  # create | update | transition
    record_id: Mapped[uuid.UUID]
    record_code: Mapped[str | None]


class MailMessage(Base, UUIDPrimaryKey, TimestampColumns):
    """Every inbound message once: dedupe and the channel's audit trail. Never the body."""

    __tablename__ = "mail_messages"

    internet_message_id: Mapped[str] = mapped_column(unique=True)
    conversation_key: Mapped[str | None]
    sender: Mapped[str]
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    outcome: Mapped[str]  # schemas.enums.MailOutcome
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PipelineSnapshot(Base, UUIDPrimaryKey, TimestampColumns):
    """An open deal as it stood at a weekly review, for next week's comparison."""

    __tablename__ = "pipeline_snapshots"

    taken_on: Mapped[date]
    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id"))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    sub_stage_id: Mapped[uuid.UUID]
    funnel: Mapped[str | None]
    probability: Mapped[int | None]
    value_usd: Mapped[float | None] = mapped_column(Numeric(18, 2, asdecimal=False))
    expected_close_date: Mapped[date | None]


class AgentReviewRun(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "agent_review_runs"

    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str]  # schemas.enums.ReviewRunStatus
    owner_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))  # "Run now" for one person
    owners: Mapped[int | None]
    deals: Mapped[int | None]
    model: Mapped[str | None]
    error: Mapped[str | None]


class AgentDealReview(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "agent_deal_reviews"

    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agent_review_runs.id"))
    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id"))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    risk: Mapped[str]  # schemas.enums.ReviewRisk
    reasons: Mapped[list[Any]] = mapped_column(PortableJSON)
    suggestions: Mapped[list[Any]] = mapped_column(PortableJSON)
    confidence: Mapped[str | None]
    status: Mapped[str]  # schemas.enums.DealReviewStatus
    dismiss_reason: Mapped[str | None]
    feedback: Mapped[str | None]  # schemas.enums.AssistantFeedback


class AgentCommentary(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "agent_commentaries"

    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agent_review_runs.id"))
    manager_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    headline: Mapped[str]
    sections: Mapped[list[Any]] = mapped_column(PortableJSON)
    inputs: Mapped[dict[str, Any]] = mapped_column(PortableJSON)  # what the text was written from (the number check)
    fallback: Mapped[bool]  # template text: the model's failed the number check
