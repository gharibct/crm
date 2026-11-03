import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Activity(Base, UUIDPrimaryKey, TimestampColumns):
    """A logged customer interaction. Exactly one primary context, polymorphic by
    (context_type, context_id); the account timeline is derived from contexts,
    never by copying rows."""

    __tablename__ = "activities"

    type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))
    purpose_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    subject: Mapped[str]
    activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    context_type: Mapped[str]  # schemas.enums.ContextType
    context_id: Mapped[uuid.UUID]
    notes: Mapped[str | None]
    remarks: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class Task(Base, UUIDPrimaryKey, TimestampColumns):
    """Follow-up assigned to anyone (sales, presales, delivery, ...). Overdue is
    derived from due_date and status, never stored."""

    __tablename__ = "tasks"

    title: Mapped[str]
    description: Mapped[str | None]
    assignee_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    department: Mapped[str]  # schemas.enums.Department
    due_date: Mapped[date]
    priority: Mapped[str]  # schemas.enums.TaskPriority
    status: Mapped[str]  # schemas.enums.TaskStatus
    context_type: Mapped[str | None]
    context_id: Mapped[uuid.UUID | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
