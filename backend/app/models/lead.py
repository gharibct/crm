"""Leads and their children (db/tables/08_leads_opportunities.sql). A Lead is qualified through the Lead
sub-stages and ends by Convert (a new, linked Opportunity) or Disqualify. It has no line items (decision 2026-11-27);
its value is the provisional value, indicative only, never in pipeline or forecast."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey
from app.models.opportunity import Money, Rate


class Lead(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "leads"

    code: Mapped[str] = mapped_column(unique=True)
    legacy_code: Mapped[str | None] = mapped_column(default=None)  # SI-YYYY-NNNN before the split
    name: Mapped[str]
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    sub_stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sub_stages.id"))
    # Its stage flow (decision 2026-12-11); None = the default flow of its Main Status.
    flow_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("stage_flows.id"), default=None)
    stage_effective_date: Mapped[date]
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    geography_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("geographies.id"))
    region_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("regions.id"))
    lead_type_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    lead_source_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    business_category_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    currency: Mapped[str]
    provisional_value: Mapped[float | None] = mapped_column(Money)
    indicative_value: Mapped[float] = mapped_column(Money)
    exchange_rate: Mapped[float] = mapped_column(Rate)
    indicative_value_usd: Mapped[float] = mapped_column(Money)
    next_step: Mapped[str | None]
    next_follow_up_date: Mapped[date | None]
    description: Mapped[str | None]
    bant_budget: Mapped[str | None]
    bant_authority: Mapped[str | None]
    bant_need: Mapped[str | None]
    bant_timeline: Mapped[str | None]
    qualification_remarks: Mapped[str | None]
    status: Mapped[str]  # schemas.enums.LeadStatus
    disposition: Mapped[str | None]  # schemas.enums.Disposition, when disqualified
    disposition_remarks: Mapped[str | None]
    disposition_date: Mapped[date | None]
    # No FK (opportunities.lead_id points back); services/leads.convert sets both sides together.
    converted_opportunity_id: Mapped[uuid.UUID | None] = mapped_column(default=None)
    converted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class LeadClassificationValue(Base, UUIDPrimaryKey):
    __tablename__ = "lead_classification_values"
    __table_args__ = (UniqueConstraint("lead_id", "classification_id"),)

    lead_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("leads.id", ondelete="CASCADE"))
    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id"))
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id"))


class LeadContact(Base, UUIDPrimaryKey):
    __tablename__ = "lead_contacts"
    __table_args__ = (UniqueConstraint("lead_id", "contact_id"),)

    lead_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("leads.id", ondelete="CASCADE"))
    contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contacts.id"))


class LeadContactRole(Base, UUIDPrimaryKey):
    __tablename__ = "lead_contact_roles"
    __table_args__ = (UniqueConstraint("lead_contact_id", "role_id"),)

    lead_contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lead_contacts.id", ondelete="CASCADE"))
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))


class LeadHistory(Base, UUIDPrimaryKey):
    __tablename__ = "lead_history"

    lead_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("leads.id", ondelete="CASCADE"))
    from_sub_stage_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sub_stages.id"))
    to_sub_stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sub_stages.id"))
    effective_date: Mapped[date]
    is_backward: Mapped[bool]
    remarks: Mapped[str | None]
    changed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
