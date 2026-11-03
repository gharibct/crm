from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.enums import TargetStatus


class TargetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    fy_id: UUID
    status: TargetStatus = TargetStatus.DRAFT
    annual: float = Field(gt=0)
    quarters: list[float] = Field(min_length=4, max_length=4)
    org_unit_id: UUID | None = None
    include_sub_units: bool = True
    salesperson_id: UUID | None = None
    dimensions: dict[UUID, UUID | None] = {}
    notes: str | None = None


class TargetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    fy_id: UUID | None = None
    status: TargetStatus | None = None
    annual: float | None = Field(default=None, gt=0)
    quarters: list[float] | None = Field(default=None, min_length=4, max_length=4)
    org_unit_id: UUID | None = None
    include_sub_units: bool | None = None
    salesperson_id: UUID | None = None
    dimensions: dict[UUID, UUID | None] | None = None
    notes: str | None = None


class Achievement(BaseModel):
    """Per-quarter arrays are index 0..3 = Q1..Q4 of the target's financial year."""

    won_by_quarter: list[float]
    open_by_quarter: list[float]
    weighted_by_quarter: list[float]
    won: float
    open: float
    weighted: float
    pct: float
    remaining: float
    # Open pipeline / remaining target; null when nothing remains.
    coverage: float | None = None


class TargetRead(BaseModel):
    id: UUID
    name: str
    fy_id: UUID
    status: TargetStatus
    annual: float
    quarters: list[float]
    org_unit_id: UUID | None = None
    include_sub_units: bool
    salesperson_id: UUID | None = None
    dimensions: dict[UUID, UUID]
    notes: str | None = None
    scope_label: str
    created_by: UUID
    created_by_name: str = ""
    created_at: datetime
    updated_at: datetime
    achievement: Achievement
    can_edit: bool = False
