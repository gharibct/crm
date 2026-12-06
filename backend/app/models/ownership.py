"""Ownership history of accounts, leads and opportunities (db/tables/13_ownership_periods.sql)."""

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import UUIDPrimaryKey


class OwnershipPeriod(Base, UUIDPrimaryKey):
    """From from_date to to_date (NULL = still), owner_id owned the record. Written only by services/ownership.py."""

    __tablename__ = "ownership_periods"

    entity_type: Mapped[str]  # schemas.enums.OwnedEntity
    entity_id: Mapped[uuid.UUID] = mapped_column(index=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    from_date: Mapped[date]
    to_date: Mapped[date | None] = mapped_column(default=None)
    reason: Mapped[str | None] = mapped_column(default=None)
    changed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), default=None)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
