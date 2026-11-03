from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.enums import StageType


class ContributorIn(BaseModel):
    user_id: UUID
    role: str = Field(min_length=1, max_length=80)


class ContributorRead(ContributorIn):
    user_name: str = ""


class OpportunityCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    account_id: UUID
    owner_id: UUID | None = None  # defaults to the caller
    org_unit_id: UUID
    value: float = Field(gt=0)
    currency: str
    expected_close_date: date | None = None
    stage_id: UUID
    probability: int | None = Field(default=None, ge=0, le=100)  # None = stage default
    probability_justification: str | None = None
    # {dimension_id: value_id}; a missing/null entry means "not set".
    dimensions: dict[UUID, UUID | None] = {}
    contributors: list[ContributorIn] = []
    description: str | None = None
    remarks: str | None = None
    lead_id: UUID | None = None
    sales_interest_id: UUID | None = None


class OpportunityUpdate(BaseModel):
    """Patch semantics. Stage is changed only via POST /{id}/stage so history is kept."""

    name: str | None = Field(default=None, min_length=1, max_length=200)
    account_id: UUID | None = None
    owner_id: UUID | None = None
    org_unit_id: UUID | None = None
    value: float | None = Field(default=None, gt=0)
    currency: str | None = None
    expected_close_date: date | None = None
    probability: int | None = Field(default=None, ge=0, le=100)
    probability_justification: str | None = None
    dimensions: dict[UUID, UUID | None] | None = None
    contributors: list[ContributorIn] | None = None
    description: str | None = None
    remarks: str | None = None


# Fields still editable once an opportunity is Closed Won / Closed Lost.
CLOSED_EDITABLE_FIELDS = frozenset({"description", "remarks", "contributors"})


class StageChange(BaseModel):
    stage_id: UUID
    effective_date: date
    loss_reason_id: UUID | None = None
    loss_notes: str | None = None
    note: str | None = None
    # Needed when moving into a stage from which the close date is mandatory.
    expected_close_date: date | None = None


class OpportunityRead(BaseModel):
    id: UUID
    code: str
    name: str
    account_id: UUID
    account_name: str
    owner_id: UUID
    owner_name: str
    org_unit_id: UUID
    org_unit_name: str
    value: float
    currency: str
    value_base: float
    weighted_base: float
    expected_close_date: date | None = None
    stage_id: UUID
    stage_name: str
    stage_type: StageType
    stage_color: str
    probability: int
    probability_overridden: bool
    probability_justification: str | None = None
    dimensions: dict[UUID, UUID]
    contributors: list[ContributorRead]
    description: str | None = None
    remarks: str | None = None
    loss_reason_id: UUID | None = None
    loss_notes: str | None = None
    closed_date: date | None = None
    lead_id: UUID | None = None
    sales_interest_id: UUID | None = None
    created_by: UUID
    created_at: datetime
    updated_at: datetime
    # The caller's permission to edit, so the UI can disable (not hide) actions.
    can_edit: bool = False


class StageHistoryRead(BaseModel):
    id: UUID
    from_stage_id: UUID | None = None
    to_stage_id: UUID
    effective_date: date
    probability: int
    note: str | None = None
    changed_by: UUID | None = None
    changed_by_name: str = ""
    recorded_at: datetime
