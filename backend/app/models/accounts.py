"""Accounts and Contacts. See db/tables/07_accounts_contacts.sql."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Account(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "accounts"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    account_type_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    parent_account_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("accounts.id"))
    hq: Mapped[str | None]
    geography_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("geographies.id"))
    region_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("regions.id"))
    vertical_value_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classification_values.id"))
    phone: Mapped[str | None]
    website: Mapped[str | None]
    currency: Mapped[str]
    billing_address: Mapped[str | None]
    description: Mapped[str | None]
    is_strategic: Mapped[bool]
    account_status: Mapped[str]  # schemas.enums.AccountStatus, manual
    # Derived by services/accounts.py; never written through the API.
    lifecycle_status: Mapped[str]  # schemas.enums.LifecycleStatus
    engagement_status: Mapped[str]  # schemas.enums.EngagementStatus
    last_interaction_date: Mapped[date | None]
    verified_customer_since: Mapped[date | None]
    # Imported lead-company stubs: kept (leads point at them) but out of every register, count and lookup.
    is_hidden: Mapped[bool] = mapped_column(default=False)
    # Approval workflow: when it was last sent for approval, and the reviewer's last remark (why it was sent back).
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    review_remarks: Mapped[str | None] = mapped_column(default=None)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class Contact(Base, UUIDPrimaryKey, TimestampColumns):
    """Belongs to exactly one Account, for life: a person who changes employer gets
    a new Contact under the new Account."""

    __tablename__ = "contacts"

    code: Mapped[str] = mapped_column(unique=True)
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    first_name: Mapped[str]
    last_name: Mapped[str]
    designation: Mapped[str | None]
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))  # DEPARTMENT list
    email: Mapped[str | None]
    mobile: Mapped[str | None]
    office_phone: Mapped[str | None]
    account_role_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("lookup_values.id"))
    status: Mapped[str]  # schemas.enums.ContactStatus
    remarks: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))

    @property
    def full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()
