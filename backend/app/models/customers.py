import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Account(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "accounts"

    name: Mapped[str]
    industry: Mapped[str | None]
    geography: Mapped[str | None]
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    email: Mapped[str | None]
    phone: Mapped[str | None]
    city: Mapped[str | None]
    remarks: Mapped[str | None]


class Contact(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "contacts"

    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    name: Mapped[str]
    designation: Mapped[str | None]
    email: Mapped[str | None]
    phone: Mapped[str | None]
    remarks: Mapped[str | None]


class Lead(Base, UUIDPrimaryKey, TimestampColumns):
    """A prospect to qualify. Conversion creates/links an account (and optionally
    a contact); the opportunity created afterwards points back via
    opportunities.lead_id, so there is no converted_opportunity_id column."""

    __tablename__ = "leads"

    name: Mapped[str]
    company: Mapped[str]
    designation: Mapped[str | None]
    email: Mapped[str | None]
    phone: Mapped[str | None]
    source_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str]  # schemas.enums.LeadStatus
    notes: Mapped[str | None]
    remarks: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    converted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    converted_account_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("accounts.id"))
    converted_contact_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("contacts.id"))


class SalesInterest(Base, UUIDPrimaryKey, TimestampColumns):
    """Exploratory discussion with an existing customer. Never counted as pipeline;
    may lead to several opportunities (opportunities.sales_interest_id)."""

    __tablename__ = "sales_interests"

    title: Mapped[str]
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    description: Mapped[str | None]
    status: Mapped[str]  # schemas.enums.InterestStatus
    remarks: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class SalesInterestHistory(Base, UUIDPrimaryKey):
    __tablename__ = "sales_interest_history"

    interest_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales_interests.id", ondelete="CASCADE"))
    text: Mapped[str]
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
