"""Sales Activities and Tasks. See db/tables/11_activities_tasks.sql."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Activity(Base, UUIDPrimaryKey, TimestampColumns):
    """A recorded customer interaction with exactly one primary context: an
    Account, a Lead or an Opportunity (account_id is then that record's account)."""

    __tablename__ = "activities"

    code: Mapped[str] = mapped_column(unique=True)
    type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))
    purpose_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    subject: Mapped[str]
    context_type: Mapped[str]  # schemas.enums.ContextType
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    lead_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("leads.id"), default=None)
    opportunity_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("opportunities.id"), default=None)
    activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    notes: Mapped[str | None]
    follow_up_required: Mapped[bool]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class ActivityContact(Base, UUIDPrimaryKey):
    __tablename__ = "activity_contacts"
    __table_args__ = (UniqueConstraint("activity_id", "contact_id"),)

    activity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("activities.id", ondelete="CASCADE"))
    contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contacts.id"))


class Task(Base, UUIDPrimaryKey, TimestampColumns):
    """An action assigned to one user, from any function. Overdue is derived from
    due_date and status, never stored."""

    __tablename__ = "tasks"

    code: Mapped[str] = mapped_column(unique=True)
    title: Mapped[str]
    description: Mapped[str | None]
    account_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("accounts.id"))
    lead_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("leads.id"), default=None)
    opportunity_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("opportunities.id"), default=None)
    source_activity_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("activities.id"))
    parent_task_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id"))
    assignee_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    assigned_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    due_date: Mapped[date]
    status: Mapped[str]  # schemas.enums.TaskStatus
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Outcome when Completed (optional), reason when Cancelled (required).
    closing_note: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
