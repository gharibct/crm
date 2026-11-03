import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, Numeric, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Opportunity(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "opportunities"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    # Any unit may be chosen: selling is never restricted by the owner's membership.
    org_unit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("org_units.id"))
    value: Mapped[float] = mapped_column(Numeric(18, 2, asdecimal=False))
    currency: Mapped[str]
    expected_close_date: Mapped[date | None]
    stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("stages.id"))
    probability: Mapped[int]
    probability_overridden: Mapped[bool]
    probability_justification: Mapped[str | None]
    description: Mapped[str | None]
    remarks: Mapped[str | None]
    loss_reason_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    loss_notes: Mapped[str | None]
    # Business-effective date of the Closed Won / Closed Lost stage change.
    closed_date: Mapped[date | None]
    lead_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("leads.id"))
    sales_interest_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sales_interests.id"))
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class OpportunityDimensionValue(Base, UUIDPrimaryKey):
    """The opportunity's own dimension choices, independent of the owner's org."""

    __tablename__ = "opportunity_dimension_values"
    __table_args__ = (UniqueConstraint("opportunity_id", "dimension_id"),)

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    dimension_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("dimensions.id"))
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("dimension_values.id"))


class OpportunityContributor(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_contributors"
    __table_args__ = (UniqueConstraint("opportunity_id", "user_id"),)

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    contributor_role: Mapped[str]


class OpportunityStageHistory(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_stage_history"

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    from_stage_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("stages.id"))
    to_stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("stages.id"))
    effective_date: Mapped[date]
    probability: Mapped[int]
    note: Mapped[str | None]
    changed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
