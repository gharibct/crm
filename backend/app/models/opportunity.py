"""Opportunities and their children (db/tables/08_leads_opportunities.sql). An Opportunity is created directly or
by converting a Lead (lead_id); it carries the probability / forecast, hold, closure and split rules. Its line items
say what is sold (SBU, Product / Services, offering or product), each with a revenue schedule."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, Numeric, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey

Money = Numeric(18, 2, asdecimal=False)
Rate = Numeric(18, 10, asdecimal=False)  # 1 unit of the currency = rate USD


class Opportunity(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "opportunities"

    code: Mapped[str] = mapped_column(unique=True)
    legacy_code: Mapped[str | None] = mapped_column(default=None)  # SI-YYYY-NNNN before the split
    name: Mapped[str]
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    lead_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("leads.id"), default=None)
    sub_stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sub_stages.id"))
    # Its stage flow (decision 2026-12-11); None = the default flow of its Main Status.
    flow_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("stage_flows.id"), default=None)
    stage_effective_date: Mapped[date]
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    # Stored, never re-derived: later membership changes keep historical attribution.
    geography_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("geographies.id"))
    region_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("regions.id"))
    lead_type_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    lead_source_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    business_category_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    currency: Mapped[str]
    provisional_value: Mapped[float | None] = mapped_column(Money)
    estimated_value: Mapped[float] = mapped_column(Money)
    # Stored, never converted at read time (services/usd.py). The rate is the one the record was created with.
    exchange_rate: Mapped[float] = mapped_column(Rate)
    estimated_value_usd: Mapped[float] = mapped_column(Money)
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
    # PO / Contract captured on Closed Won (mandatory since 2026-12-03); the file is one of the record's attachments.
    po_number: Mapped[str | None]
    po_attachment_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("attachments.id"))
    on_hold: Mapped[bool]
    hold_reason_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    hold_remarks: Mapped[str | None]
    hold_resume_date: Mapped[date | None]
    origin_opportunity_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("opportunities.id"))
    origin_type: Mapped[str | None]  # schemas.enums.OriginType
    origin_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class OpportunityClassificationValue(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_classification_values"
    __table_args__ = (UniqueConstraint("opportunity_id", "classification_id"),)

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id"))
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id"))


class OpportunityContributor(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_contributors"
    __table_args__ = (UniqueConstraint("opportunity_id", "user_id"),)

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))


class OpportunityContact(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_contacts"
    __table_args__ = (UniqueConstraint("opportunity_id", "contact_id"),)

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contacts.id"))


class OpportunityContactRole(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_contact_roles"
    __table_args__ = (UniqueConstraint("opportunity_contact_id", "role_id"),)

    opportunity_contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunity_contacts.id", ondelete="CASCADE"))
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))


class OpportunityLineItem(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_line_items"
    __table_args__ = (UniqueConstraint("opportunity_id", "line_number"),)

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    line_number: Mapped[int]
    sbu_value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id"))
    item_type: Mapped[str]  # schemas.enums.LineItemType
    offering_value_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classification_values.id"))  # Services
    product_value_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classification_values.id"))  # Product
    description: Mapped[str]
    quantity: Mapped[float | None] = mapped_column(Money)
    unit_price: Mapped[float | None] = mapped_column(Money)
    line_value: Mapped[float] = mapped_column(Money)
    line_value_usd: Mapped[float] = mapped_column(Money)
    revenue_stream_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    arr: Mapped[float | None] = mapped_column(Money)
    remarks: Mapped[str | None]
    # Active | Dropped (schemas.enums.LineStatus). A dropped line is kept but no longer counts anywhere.
    status: Mapped[str] = mapped_column(default="Active", server_default="Active")
    status_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    drop_reason_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))  # LOSS_REASON
    drop_remarks: Mapped[str | None]


class OpportunityLineClassificationValue(Base, UUIDPrimaryKey):
    """The value a line carries for a line-level classification other than SBU / Service Offering / Product (those
    have their own columns on the line): one value per classification per line."""

    __tablename__ = "opportunity_line_classification_values"
    __table_args__ = (UniqueConstraint("line_item_id", "classification_id"),)

    line_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunity_line_items.id", ondelete="CASCADE"), index=True)
    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id"))
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id"))


class OpportunityRevenueTerm(Base, UUIDPrimaryKey):
    """One revenue projection row of an opportunity (its Revenue tab; Salesforce Revenue_Term__c). Optionally tied to
    a line ("All" when not). The period is a financial-year month or quarter, stored as its end date."""

    __tablename__ = "opportunity_revenue_terms"

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"), index=True)
    line_item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("opportunity_line_items.id", ondelete="SET NULL"), default=None
    )
    sr_no: Mapped[int]
    description: Mapped[str | None] = mapped_column(default=None)
    revenue_type_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"), default=None)  # REVENUE_STREAM
    period_type: Mapped[str] = mapped_column(default="Month")  # schemas.enums.RevenuePeriod
    revenue_date: Mapped[date]  # end of the month / quarter
    amount: Mapped[float] = mapped_column(Money)
    amount_usd: Mapped[float] = mapped_column(Money)
    status: Mapped[str] = mapped_column(default="Projected")  # schemas.enums.RevenueStatus
    remarks: Mapped[str | None] = mapped_column(default=None)
    # Kept from Salesforce, not edited on the Revenue tab.
    milestone: Mapped[str | None] = mapped_column(default=None)
    payment_term_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"), default=None)
    recognized_amount: Mapped[float | None] = mapped_column(Money, default=None)
    # The row made when the opportunity is created (decision 2026-12-02); auto_sync: it still follows the
    # opportunity's value and expected close while it is the only row and nobody has edited it.
    system_generated: Mapped[bool] = mapped_column(default=False)
    auto_sync: Mapped[bool] = mapped_column(default=False)


class OpportunitySaleItem(Base, UUIDPrimaryKey):
    """What is actually delivered as per the order (the Sale Items tab, from L1): an item type, optional quantity and
    price, the value and remarks, for one line or the whole opportunity ("All")."""

    __tablename__ = "opportunity_sale_items"

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"), index=True)
    line_item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("opportunity_line_items.id", ondelete="SET NULL"), default=None
    )
    sr_no: Mapped[int]
    item_type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("lookup_values.id"))  # SALES_ITEM_CATEGORY
    quantity: Mapped[float | None] = mapped_column(Money, default=None)
    unit_price: Mapped[float | None] = mapped_column(Money, default=None)
    value: Mapped[float] = mapped_column(Money)
    remarks: Mapped[str | None] = mapped_column(default=None)


class OpportunityHistory(Base, UUIDPrimaryKey):
    __tablename__ = "opportunity_history"

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    from_sub_stage_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sub_stages.id"))
    to_sub_stage_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sub_stages.id"))
    effective_date: Mapped[date]
    probability: Mapped[int]
    is_backward: Mapped[bool]
    remarks: Mapped[str | None]
    changed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class OpportunityChange(Base, UUIDPrimaryKey):
    """A change of the expected close date or of a saved line's value, with who, when and why (decision 2026-12-18).
    Values are kept as text (an ISO date or an amount in the opportunity's currency); a line is named by its number
    at the time, so the row stays readable after the line is renumbered or removed."""

    __tablename__ = "opportunity_changes"

    opportunity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("opportunities.id", ondelete="CASCADE"))
    field: Mapped[str]  # expected_close_date | line_value
    line_number: Mapped[int | None] = mapped_column(default=None)
    old_value: Mapped[str | None] = mapped_column(default=None)
    new_value: Mapped[str | None] = mapped_column(default=None)
    reason: Mapped[str | None] = mapped_column(default=None)  # mandatory on screens; empty for automated paths
    changed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), default=None)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
