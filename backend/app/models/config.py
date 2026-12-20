"""Admin-maintained configuration: settings, currencies, financial years, the
configurable Sub-Stages of the fixed Main Statuses and simple dropdown lists.
See db/tables/05_configuration.sql."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class AppSettings(Base, UUIDPrimaryKey):
    """Single-row table."""

    __tablename__ = "app_settings"

    company_name: Mapped[str]
    current_fy_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("financial_years.id"))
    # An Account with no qualifying interaction for this long (and no open order) is Dormant.
    engagement_inactivity_months: Mapped[int]
    # "Need attention": an Approved account with no qualifying interaction for more than this (review A1).
    account_stale_days: Mapped[int]
    # schemas.enums.L0xMode: what L0-X means under the revenue measure (decision 2026-12-11).
    l0x_mode: Mapped[str] = mapped_column(default="later_year_and_extension")
    # Ask CRMpulse on for users (Administration -> AI assistant, docs/AI_ASSISTANT.md switch 3). Off by default.
    assistant_enabled: Mapped[bool] = mapped_column(default=False)
    # The Claude connector on (Administration -> AI assistant, docs/MCP_SERVER.md switch 2). Off by default.
    mcp_enabled: Mapped[bool] = mapped_column(default=False)
    # The AI agents (Administration -> AI assistant, docs/AI_AGENTS.md section 3). All off by default.
    capture_agent_enabled: Mapped[bool] = mapped_column(default=False)
    review_agent_enabled: Mapped[bool] = mapped_column(default=False)
    email_channel_enabled: Mapped[bool] = mapped_column(default=False)  # off: the mailbox is polled, messages wait unread
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Currency(Base, UUIDPrimaryKey):
    __tablename__ = "currencies"

    code: Mapped[str] = mapped_column(unique=True)
    symbol: Mapped[str]
    # 1 unit of this currency = rate_to_usd US dollars (USD is the reporting currency).
    rate_to_usd: Mapped[float] = mapped_column(Numeric(18, 6, asdecimal=False))
    is_active: Mapped[bool]


class FinancialYear(Base, UUIDPrimaryKey):
    __tablename__ = "financial_years"

    label: Mapped[str] = mapped_column(unique=True)
    start_date: Mapped[date]
    end_date: Mapped[date]
    is_active: Mapped[bool]


class StageFlow(Base, UUIDPrimaryKey, TimestampColumns):
    """A named set of open sub-stages of one Main Status (decision 2026-12-11). One default flow per Main Status; a
    lead or opportunity follows one flow and may switch while open. Closing stages belong to no flow."""

    __tablename__ = "stage_flows"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    description: Mapped[str | None]
    main_status: Mapped[str]  # schemas.enums.MainStatus
    is_default: Mapped[bool]
    is_active: Mapped[bool]


class SubStage(Base, UUIDPrimaryKey):
    """A configurable Sub-Stage of one fixed Main Status. Closed Won / Closed Lost
    are terminal Opportunity sub-stages (stage_type won / lost)."""

    __tablename__ = "sub_stages"

    main_status: Mapped[str]  # schemas.enums.MainStatus
    # The flow of an open stage; NULL for the shared closing stages (and, before flows existed, for every stage:
    # services/reference.ConfigSnapshot.in_flow reads NULL on an open stage as the default flow).
    flow_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("stage_flows.id"), default=None, index=True)
    name: Mapped[str]
    description: Mapped[str | None]
    sort_order: Mapped[int]
    probability: Mapped[int]
    stage_type: Mapped[str]  # schemas.enums.StageType
    funnel_code: Mapped[str | None]  # schemas.enums.FunnelCode, Opportunity sub-stages only
    color: Mapped[str]
    # Mandatory from this sub-stage onwards (services/opportunities.required_fields).
    close_date_required: Mapped[bool]
    business_category_required: Mapped[bool]
    line_items_required: Mapped[bool]
    # The ACTIVITY_PURPOSE suggested when logging an activity on a lead / opportunity in this
    # sub-stage. A suggestion only: any purpose may be chosen.
    activity_purpose_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    is_active: Mapped[bool]


class LookupValue(Base, UUIDPrimaryKey):
    """Simple configurable lists (schemas.enums.LookupCategory)."""

    __tablename__ = "lookup_values"

    category: Mapped[str]
    label: Mapped[str]
    description: Mapped[str | None]
    sort_order: Mapped[int]
    # ACTIVITY_TYPE only: an activity of this type is a qualifying customer interaction.
    is_interaction: Mapped[bool]
    # CONTACT_ROLE only: an Approved account needs an Active contact in a key role (review A6).
    is_key_role: Mapped[bool]
    is_active: Mapped[bool]
