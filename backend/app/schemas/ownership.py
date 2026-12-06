"""Ownership history and Bulk Ownership Transfer (services/ownership.py)."""

from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.enums import OwnedEntity


class OwnershipPeriodRead(BaseModel):
    """From from_date to to_date (None = today), owner_name owned the record."""

    owner_id: UUID
    owner_name: str = ""
    from_date: date
    to_date: date | None = None
    reason: str | None = None
    changed_by_name: str = ""
    recorded_at: datetime | None = None


class TransferCandidate(BaseModel):
    entity_type: OwnedEntity
    id: UUID
    code: str
    name: str
    account_name: str = ""  # leads and opportunities
    status: str = ""  # account status, or the lead / opportunity stage
    value: float | None = None  # indicative (lead) / estimated (opportunity) value
    currency: str | None = None
    expected_close_date: date | None = None
    # Why the caller can't transfer it (the same rules as its edit screen); None = transferable.
    blocked_code: str | None = None
    blocked_reason: str | None = None
    # The earliest effective date: when the current owner took over.
    owner_since: date


class TransferCandidates(BaseModel):
    from_user_id: UUID
    from_user_name: str
    from_user_active: bool
    accounts: list[TransferCandidate] = []
    leads: list[TransferCandidate] = []
    opportunities: list[TransferCandidate] = []
    # Closed records stay with the person who closed them (decision 2026-12-04): counted, not listed.
    closed_leads: int = 0
    closed_opportunities: int = 0


class TransferItem(BaseModel):
    entity_type: OwnedEntity
    id: UUID
    to_user_id: UUID


class BulkTransferRequest(BaseModel):
    from_user_id: UUID
    effective_date: date | None = None  # default today
    reason: str = Field(min_length=1, max_length=500)
    items: list[TransferItem] = Field(min_length=1, max_length=2000)


class BulkTransferResult(BaseModel):
    batch: str
    accounts: int = 0
    leads: int = 0
    opportunities: int = 0
