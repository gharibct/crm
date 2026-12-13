"""Ask CRMpulse query log (docs/AI_ASSISTANT.md section 7, db/tables/15_assistant.sql): one row per question asked or
re-run, whatever its outcome, for the user's Recent questions, feedback and the Administration usage figures."""

import uuid
from typing import Any

from sqlalchemy import ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey
from app.models.types import PortableJSON


class AssistantQuery(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "assistant_queries"

    signed_in_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    # The user whose scope answered it (differs from the signed-in user under Work as).
    acting_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    channel: Mapped[str]  # schemas.enums.AssistantChannel
    question: Mapped[str | None]  # None when AI_LOG_QUESTIONS=false
    question_type: Mapped[str | None]  # schemas.enums.AssistantQuestionType
    params: Mapped[dict[str, Any] | None] = mapped_column(PortableJSON)
    resolved: Mapped[dict[str, Any] | None] = mapped_column(PortableJSON)
    status: Mapped[str]  # schemas.enums.AssistantStatus
    error_code: Mapped[str | None]
    provider: Mapped[str | None]
    model: Mapped[str | None]
    llm_ms: Mapped[int | None]
    total_ms: Mapped[int | None]
    retried: Mapped[bool] = mapped_column(default=False)
    feedback: Mapped[str | None]  # schemas.enums.AssistantFeedback
    feedback_note: Mapped[str | None]
