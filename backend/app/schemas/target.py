from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import TargetDimension


class TargetCreate(BaseModel):
    """A target for exactly one dimension value: a geography, region, salesperson or classification value
    (`classification_id` names the classification for the last)."""

    fy_id: UUID
    quarter: int = Field(ge=1, le=4)
    dimension: TargetDimension
    value_id: UUID
    classification_id: UUID | None = None
    target_value: float = Field(ge=0)
    currency: str = "USD"
    remarks: str | None = None


class TargetUpdate(BaseModel):
    """A revision: value, currency and remarks. Period and dimension value are fixed once created."""

    target_value: float | None = Field(default=None, ge=0)
    currency: str | None = None
    remarks: str | None = None


class TargetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    fy_id: UUID
    fy_label: str = ""
    quarter: int
    period_label: str = ""
    period_start: date | None = None
    period_end: date | None = None
    dimension: TargetDimension
    value_id: UUID
    value_label: str = ""
    classification_id: UUID | None = None
    classification_name: str = ""
    target_value: float
    currency: str
    remarks: str | None = None
    # Target vs Achievement, USD. achievement_pct is None (shown "N/A") when the target is 0.
    target_usd: float = 0
    achievement_usd: float = 0
    achievement_pct: float | None = None
    variance_usd: float = 0
    won_count: int = 0
    can_edit: bool = False
    created_by: UUID
    updated_by: UUID
    created_at: datetime
    updated_at: datetime


class PlanCell(BaseModel):
    """One quarter of a plan row: its target (if any) and that value's bookings in the quarter."""

    quarter: int
    target_id: UUID | None = None
    code: str = ""
    target_value: float | None = None  # in `currency`; None = no target
    currency: str | None = None
    remarks: str | None = None
    target_usd: float | None = None
    achievement_usd: float = 0
    achievement_pct: float | None = None
    won_count: int = 0


class PlanRow(BaseModel):
    """One dimension value across the four quarters of a financial year (annual = sum of quarter targets)."""

    value_id: UUID
    label: str
    sub: str = ""
    is_active: bool = True
    quarters: list[PlanCell]
    annual_target_usd: float | None = None
    annual_achievement_usd: float = 0
    achievement_pct: float | None = None
    can_edit: bool = False


class PlanCellChange(BaseModel):
    value_id: UUID
    quarter: int = Field(ge=1, le=4)
    target_value: float | None = Field(default=None, ge=0)  # None deletes the quarter's target
    remarks: str | None = None  # applied only when sent


class PlanSave(BaseModel):
    fy_id: UUID
    dimension: TargetDimension
    classification_id: UUID | None = None
    currency: str = "USD"  # for new targets; existing ones keep theirs
    cells: list[PlanCellChange] = Field(min_length=1, max_length=2000)
