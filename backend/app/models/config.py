"""Admin-maintained configuration: settings, currencies, financial years,
stages, simple dropdown lists and the business-dimension framework.
See db/tables/05_configuration.sql."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import UUIDPrimaryKey
from app.models.types import CommaSeparatedList


class AppSettings(Base, UUIDPrimaryKey):
    """Single-row table. Role lists hold RoleCode values."""

    __tablename__ = "app_settings"

    company_name: Mapped[str]
    base_currency: Mapped[str]
    close_date_required_from_stage_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("stages.id"))
    current_fy_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("financial_years.id"))
    probability_override_roles: Mapped[list[str]] = mapped_column(CommaSeparatedList, nullable=True)  # [] is stored as NULL
    planning_roles: Mapped[list[str]] = mapped_column(CommaSeparatedList, nullable=True)  # [] is stored as NULL
    org_level_names: Mapped[list[str]] = mapped_column(CommaSeparatedList, nullable=True)  # [] is stored as NULL
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Currency(Base, UUIDPrimaryKey):
    __tablename__ = "currencies"

    code: Mapped[str] = mapped_column(unique=True)
    symbol: Mapped[str]
    # 1 unit of this currency = rate_to_base units of the base currency.
    rate_to_base: Mapped[float] = mapped_column(Numeric(18, 6, asdecimal=False))
    is_active: Mapped[bool]


class FinancialYear(Base, UUIDPrimaryKey):
    __tablename__ = "financial_years"

    label: Mapped[str] = mapped_column(unique=True)
    start_date: Mapped[date]
    end_date: Mapped[date]
    is_active: Mapped[bool]


class Stage(Base, UUIDPrimaryKey):
    __tablename__ = "stages"

    name: Mapped[str]
    sort_order: Mapped[int]
    probability: Mapped[int]
    stage_type: Mapped[str]  # schemas.enums.StageType
    color: Mapped[str]
    is_active: Mapped[bool]


class LookupValue(Base, UUIDPrimaryKey):
    """Loss reasons, activity types/purposes, lead sources, contributor roles."""

    __tablename__ = "lookup_values"

    category: Mapped[str]  # schemas.enums.LookupCategory
    label: Mapped[str]
    sort_order: Mapped[int]
    is_active: Mapped[bool]


class Dimension(Base, UUIDPrimaryKey):
    """A configurable business dimension (Geography, Vertical, ...). Deactivated,
    never deleted, so historical opportunities and targets keep their values."""

    __tablename__ = "dimensions"

    name: Mapped[str] = mapped_column(unique=True)
    description: Mapped[str | None]
    sort_order: Mapped[int]
    is_active: Mapped[bool]
    is_mandatory: Mapped[bool]


class DimensionValue(Base, UUIDPrimaryKey):
    __tablename__ = "dimension_values"

    dimension_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("dimensions.id"))
    label: Mapped[str]
    sort_order: Mapped[int]
    is_active: Mapped[bool]
