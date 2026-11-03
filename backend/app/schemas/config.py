from datetime import date
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.enums import LookupCategory, RoleCode, StageType

_HEX = r"^#[0-9a-fA-F]{6}$"


class CurrencyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    symbol: str
    rate_to_base: float
    is_active: bool


class CurrencyCreate(BaseModel):
    code: str = Field(min_length=3, max_length=3)
    symbol: str = Field(min_length=1, max_length=8)
    rate_to_base: float = Field(gt=0)
    is_active: bool = True

    @field_validator("code")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class CurrencyUpdate(BaseModel):
    symbol: str | None = Field(default=None, min_length=1, max_length=8)
    rate_to_base: float | None = Field(default=None, gt=0)
    is_active: bool | None = None


class FinancialYearRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    label: str
    start_date: date
    end_date: date
    is_active: bool


class FinancialYearCreate(BaseModel):
    label: str = Field(min_length=1, max_length=40)
    start_date: date
    end_date: date
    is_active: bool = True


class FinancialYearUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=40)
    start_date: date | None = None
    end_date: date | None = None
    is_active: bool | None = None


class StageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    sort_order: int
    probability: int
    stage_type: StageType
    color: str
    is_active: bool


class StageCreate(BaseModel):
    """Only open stages can be added; Closed Won / Closed Lost are seeded."""

    name: str = Field(min_length=1, max_length=60)
    probability: int = Field(ge=0, le=100)
    color: str = Field(default="#64748b", pattern=_HEX)


class StageUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    probability: int | None = Field(default=None, ge=0, le=100)
    color: str | None = Field(default=None, pattern=_HEX)
    is_active: bool | None = None


class LookupRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    category: LookupCategory
    label: str
    sort_order: int
    is_active: bool


class LookupCreate(BaseModel):
    category: LookupCategory
    label: str = Field(min_length=1, max_length=80)


class LookupUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=80)
    is_active: bool | None = None


class DimensionValueRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    dimension_id: UUID
    label: str
    sort_order: int
    is_active: bool


class DimensionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    description: str | None = None
    sort_order: int
    is_active: bool
    is_mandatory: bool
    values: list[DimensionValueRead] = []


class DimensionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    description: str | None = None
    is_mandatory: bool = False
    # Optional initial values, in display order.
    values: list[str] = []


class DimensionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    description: str | None = None
    is_active: bool | None = None
    is_mandatory: bool | None = None


class DimensionValueCreate(BaseModel):
    label: str = Field(min_length=1, max_length=80)


class DimensionValueUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=80)
    is_active: bool | None = None


class ReorderRequest(BaseModel):
    """Every id of the list, in the new display order."""

    ids: list[UUID] = Field(min_length=1)


class SettingsRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    company_name: str
    base_currency: str
    close_date_required_from_stage_id: UUID | None = None
    current_fy_id: UUID | None = None
    probability_override_roles: list[RoleCode]
    planning_roles: list[RoleCode]
    org_level_names: list[str]


class SettingsUpdate(BaseModel):
    company_name: str | None = Field(default=None, min_length=1, max_length=120)
    base_currency: str | None = None
    close_date_required_from_stage_id: UUID | None = None
    current_fy_id: UUID | None = None
    probability_override_roles: list[RoleCode] | None = None
    planning_roles: list[RoleCode] | None = None
    org_level_names: list[str] | None = None


class ConfigBundle(BaseModel):
    """Everything the UI needs to render forms and filters, fetched once."""

    settings: SettingsRead
    currencies: list[CurrencyRead]
    financial_years: list[FinancialYearRead]
    stages: list[StageRead]
    lookups: list[LookupRead]
    dimensions: list[DimensionRead]
