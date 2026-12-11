"""Sales Structure Management: geographies, regions and the Sales Classification framework.
See db/tables/06_sales_structure.sql. (Sales teams and geography / region Heads were retired 2026-11-28.)"""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Geography(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "geographies"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    description: Mapped[str | None]
    is_active: Mapped[bool]
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class Region(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "regions"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    geography_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("geographies.id"))
    description: Mapped[str | None]
    is_active: Mapped[bool]
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class RegionAccountApprover(Base, UUIDPrimaryKey):
    """A person who approves the accounts of a region (decision 2026-12-11; not a role)."""

    __tablename__ = "region_account_approvers"
    __table_args__ = (UniqueConstraint("region_id", "user_id"),)

    region_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("regions.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Classification(Base, UUIDPrimaryKey):
    """A business classification (SBU, Practice, Offering, Vertical, ...).
    Single-select per opportunity; new ones appear in forms, filters, targets and
    reports without code changes."""

    __tablename__ = "classifications"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    description: Mapped[str | None]
    sort_order: Mapped[int]
    is_mandatory: Mapped[bool]
    # Values of this classification are filtered by the chosen value of depends_on.
    depends_on_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classifications.id"))
    is_active: Mapped[bool]
    # Header | Opportunity Line Item (schemas.enums.ClassificationLevel).
    capture_level: Mapped[str] = mapped_column(default="Header", server_default="Header")
    # Allowed Type values of this classification's values, as CSV ("IP,3rd Party"); blank = values have no Type.
    type_options: Mapped[str | None] = mapped_column(default=None)


class ClassificationValue(Base, UUIDPrimaryKey):
    __tablename__ = "classification_values"
    __table_args__ = (UniqueConstraint("classification_id", "code"),)

    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id"))
    code: Mapped[str]
    name: Mapped[str]
    description: Mapped[str | None]
    sort_order: Mapped[int]
    is_active: Mapped[bool]
    # One of the classification's type_options (e.g. IP / 3rd Party for a Product); master data only.
    value_type: Mapped[str | None] = mapped_column(default=None)


class ClassificationValueLink(Base, UUIDPrimaryKey):
    __tablename__ = "classification_value_links"
    __table_args__ = (UniqueConstraint("value_id", "parent_value_id"),)

    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id", ondelete="CASCADE"))
    parent_value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id", ondelete="CASCADE"))
