from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import Measure, TargetDimension


class TargetCreate(BaseModel):
    """A target of one type (sales or revenue) for exactly one dimension value: a geography, region, salesperson or
    classification value (`classification_id` names the classification for the last)."""

    target_type: Measure = Measure.REVENUE
    fy_id: UUID
    month: int = Field(ge=1, le=12, description="Month of the financial year, 1 = its first month.")
    dimension: TargetDimension
    value_id: UUID
    classification_id: UUID | None = None
    target_value: float = Field(ge=0)
    currency: Literal["USD"] = "USD"  # targets are always in USD (decision 2026-12-08)
    remarks: str | None = None


class TargetUpdate(BaseModel):
    """A revision: value, currency and remarks. Period and dimension value are fixed once created."""

    target_value: float | None = Field(default=None, ge=0)
    currency: Literal["USD"] | None = None
    remarks: str | None = None


class TargetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    fy_id: UUID
    fy_label: str = ""
    month: int
    target_type: Measure
    quarter: int  # derived: the FY quarter holding `month`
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
    achievement_l0x_usd: float = 0  # the L0-X part of achievement_usd
    achievement_pct: float | None = None
    variance_usd: float = 0
    won_count: int = 0
    can_edit: bool = False
    created_by: UUID
    updated_by: UUID
    created_at: datetime
    updated_at: datetime


class PlanMonth(BaseModel):
    """One FY month of a plan row: its target (if any) and that value's bookings in the month."""

    month: int
    label: str = ""  # e.g. "Apr 2026"
    start: date | None = None
    end: date | None = None
    target_id: UUID | None = None
    code: str = ""
    target_value: float | None = None  # in `currency`; None = no target
    currency: str | None = None
    remarks: str | None = None
    target_usd: float | None = None
    achievement_usd: float = 0  # L0 + L0-X
    achievement_l0x_usd: float = 0  # its L0-X part (decision 2026-12-11)
    achievement_pct: float | None = None
    won_count: int = 0


class PlanQuarter(BaseModel):
    """A quarter of a plan row: the sum of its months' targets and its bookings. `target_value` is in
    `currency` when every month with a target shares one currency, else in USD."""

    quarter: int
    target_value: float | None = None  # None = no month of the quarter has a target
    currency: str | None = None
    target_usd: float | None = None
    achievement_usd: float = 0
    achievement_l0x_usd: float = 0
    achievement_pct: float | None = None
    won_count: int = 0


class PlanRow(BaseModel):
    """One dimension value across a financial year: twelve monthly targets (what planners enter), the four
    quarters they sum to, and the annual total."""

    value_id: UUID
    label: str
    sub: str = ""
    is_active: bool = True
    months: list[PlanMonth]
    quarters: list[PlanQuarter]
    annual_target_usd: float | None = None
    annual_achievement_usd: float = 0
    annual_achievement_l0x_usd: float = 0
    achievement_pct: float | None = None
    can_edit: bool = False


class PlanCellChange(BaseModel):
    value_id: UUID
    month: int = Field(ge=1, le=12)
    target_value: float | None = Field(default=None, ge=0)  # None deletes the month's target
    remarks: str | None = None  # applied only when sent


class PlanSave(BaseModel):
    target_type: Measure = Measure.REVENUE
    fy_id: UUID
    dimension: TargetDimension
    classification_id: UUID | None = None
    currency: Literal["USD"] = "USD"
    cells: list[PlanCellChange] = Field(min_length=1, max_length=2000)
