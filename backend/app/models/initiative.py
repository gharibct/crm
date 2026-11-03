"""The unified Sales Initiative and its children. See db/tables/08_sales_initiatives.sql."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, Numeric, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey

_Money = Numeric(18, 2, asdecimal=False)


class SalesInitiative(Base, UUIDPrimaryKey, TimestampColumns):
    """One independently trackable business engagement. Prospect, Lead and
    Opportunity are values of main_status, not separate entities."""

    __tablename__ = "sales_initiatives"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    main_status: Mapped[str]  # schemas.enums.MainStatus
    sub_stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sub_stages.id"))
    stage_effective_date: Mapped[date]
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    # Stored, never re-derived: later membership changes keep historical attribution.
    sales_team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sales_teams.id"))
    geography_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("geographies.id"))
    region_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("regions.id"))
    lead_type_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    lead_source_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    business_category_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    currency: Mapped[str]
    provisional_value: Mapped[float | None] = mapped_column(_Money)
    estimated_value: Mapped[float] = mapped_column(_Money)
    probability: Mapped[int]
    probability_overridden: Mapped[bool]
    probability_justification: Mapped[str | None]
    expected_close_date: Mapped[date | None]
    actual_close_date: Mapped[date | None]
    next_step: Mapped[str | None]
    next_follow_up_date: Mapped[date | None]
    description: Mapped[str | None]
    bant_budget: Mapped[str | None]
    bant_authority: Mapped[str | None]
    bant_need: Mapped[str | None]
    bant_timeline: Mapped[str | None]
    qualification_remarks: Mapped[str | None]
    loss_reason_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    closure_remarks: Mapped[str | None]
    on_hold: Mapped[bool]
    hold_reason_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    hold_remarks: Mapped[str | None]
    hold_resume_date: Mapped[date | None]
    disposition: Mapped[str | None]  # schemas.enums.Disposition
    disposition_remarks: Mapped[str | None]
    disposition_date: Mapped[date | None]
    origin_initiative_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sales_initiatives.id"))
    origin_type: Mapped[str | None]  # schemas.enums.OriginType
    origin_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class InitiativeClassificationValue(Base, UUIDPrimaryKey):
    __tablename__ = "initiative_classification_values"
    __table_args__ = (UniqueConstraint("initiative_id", "classification_id"),)

    initiative_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales_initiatives.id", ondelete="CASCADE"))
    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id"))
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id"))


class InitiativeContributor(Base, UUIDPrimaryKey):
    __tablename__ = "initiative_contributors"
    __table_args__ = (UniqueConstraint("initiative_id", "user_id"),)

    initiative_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales_initiatives.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))


class InitiativeContact(Base, UUIDPrimaryKey):
    __tablename__ = "initiative_contacts"
    __table_args__ = (UniqueConstraint("initiative_id", "contact_id"),)

    initiative_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales_initiatives.id", ondelete="CASCADE"))
    contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contacts.id"))


class InitiativeContactRole(Base, UUIDPrimaryKey):
    __tablename__ = "initiative_contact_roles"
    __table_args__ = (UniqueConstraint("initiative_contact_id", "role_id"),)

    initiative_contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("initiative_contacts.id", ondelete="CASCADE"))
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))


class InitiativeLineItem(Base, UUIDPrimaryKey):
    __tablename__ = "initiative_line_items"
    __table_args__ = (UniqueConstraint("initiative_id", "line_number"),)

    initiative_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales_initiatives.id", ondelete="CASCADE"))
    line_number: Mapped[int]
    category_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))
    description: Mapped[str]
    quantity: Mapped[float | None] = mapped_column(_Money)
    unit_price: Mapped[float | None] = mapped_column(_Money)
    line_value: Mapped[float] = mapped_column(_Money)
    revenue_stream_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    arr: Mapped[float | None] = mapped_column(_Money)
    remarks: Mapped[str | None]


class InitiativeHistory(Base, UUIDPrimaryKey):
    __tablename__ = "initiative_history"

    initiative_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales_initiatives.id", ondelete="CASCADE"))
    from_main_status: Mapped[str | None]
    from_sub_stage_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sub_stages.id"))
    to_main_status: Mapped[str]
    to_sub_stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sub_stages.id"))
    effective_date: Mapped[date]
    probability: Mapped[int]
    is_backward: Mapped[bool]
    remarks: Mapped[str | None]
    changed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
