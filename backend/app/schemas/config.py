from datetime import date
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.enums import FunnelCode, L0xMode, LookupCategory, MainStatus, StageType

_HEX = r"^#[0-9a-fA-F]{6}$"


class CurrencyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    symbol: str
    rate_to_usd: float
    is_active: bool


class CurrencyCreate(BaseModel):
    code: str = Field(min_length=3, max_length=3)
    symbol: str = Field(min_length=1, max_length=8)
    rate_to_usd: float = Field(gt=0)
    is_active: bool = True

    @field_validator("code")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class CurrencyUpdate(BaseModel):
    symbol: str | None = Field(default=None, min_length=1, max_length=8)
    rate_to_usd: float | None = Field(default=None, gt=0)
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


class StageFlowRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    description: str | None = None
    main_status: MainStatus
    is_default: bool
    is_active: bool


class StageFlowCreate(BaseModel):
    main_status: MainStatus
    name: str = Field(min_length=1, max_length=80)
    description: str | None = None
    copy_from_flow_id: UUID | None = None  # start with a copy of that flow's active open sub-stages


class StageFlowUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = None
    is_active: bool | None = None
    is_default: bool | None = None  # only True: making another flow the default unsets the old one


class SubStageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    main_status: MainStatus
    flow_id: UUID | None = None  # open stages: their flow; closing stages: None (shared by every flow)
    name: str
    description: str | None = None
    sort_order: int
    probability: int
    stage_type: StageType
    funnel_code: FunnelCode | None = None
    color: str
    close_date_required: bool
    business_category_required: bool
    line_items_required: bool
    activity_purpose_id: UUID | None = None
    is_active: bool


class SubStageCreate(BaseModel):
    """New sub-stages are always open; the terminal ones are seeded."""

    main_status: MainStatus
    flow_id: UUID | None = None  # default: the default flow of the Main Status
    name: str = Field(min_length=1, max_length=80)
    description: str | None = None
    probability: int = Field(ge=0, le=100)
    funnel_code: FunnelCode | None = None
    color: str = Field(default="#94a3b8", pattern=_HEX)
    close_date_required: bool = False
    business_category_required: bool = False
    line_items_required: bool = False


class SubStageUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = None
    probability: int | None = Field(default=None, ge=0, le=100)
    funnel_code: FunnelCode | None = None
    color: str | None = Field(default=None, pattern=_HEX)
    close_date_required: bool | None = None
    business_category_required: bool | None = None
    line_items_required: bool | None = None
    activity_purpose_id: UUID | None = None
    is_active: bool | None = None


class ReorderRequest(BaseModel):
    ids: list[UUID] = Field(min_length=1)


class LookupRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    category: LookupCategory
    label: str
    description: str | None = None
    sort_order: int
    is_interaction: bool
    is_key_role: bool = False
    is_active: bool


class LookupCreate(BaseModel):
    category: LookupCategory
    label: str = Field(min_length=1, max_length=120)
    description: str | None = None
    is_interaction: bool = False
    is_key_role: bool = False


class LookupUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    sort_order: int | None = Field(default=None, ge=0)
    is_interaction: bool | None = None
    is_key_role: bool | None = None
    is_active: bool | None = None


class SettingsRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    company_name: str
    reporting_currency: str = "USD"
    current_fy_id: UUID | None = None
    engagement_inactivity_months: int
    account_stale_days: int
    l0x_mode: L0xMode = L0xMode.LATER_YEAR_AND_EXTENSION
    assistant_enabled: bool = False  # Ask CRMpulse on for users (docs/AI_ASSISTANT.md, switch 3)


class SettingsUpdate(BaseModel):
    company_name: str | None = Field(default=None, min_length=1, max_length=120)
    current_fy_id: UUID | None = None
    engagement_inactivity_months: int | None = Field(default=None, ge=1, le=60)
    account_stale_days: int | None = Field(default=None, ge=1, le=365)
    l0x_mode: L0xMode | None = None
    assistant_enabled: bool | None = None


class ConfigBundle(BaseModel):
    settings: SettingsRead
    currencies: list[CurrencyRead]
    financial_years: list[FinancialYearRead]
    stage_flows: list[StageFlowRead] = []
    sub_stages: list[SubStageRead]
    lookups: list[LookupRead]
