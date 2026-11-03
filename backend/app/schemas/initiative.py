from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.enums import AgeingBucket, Disposition, FunnelCode, MainStatus, OriginType, StageType

_NAME = Field(min_length=1, max_length=200)


class ContributorIn(BaseModel):
    user_id: UUID
    role_id: UUID


class ContributorRead(ContributorIn):
    user_name: str = ""
    role: str = ""


class InitiativeContactIn(BaseModel):
    contact_id: UUID
    role_ids: list[UUID] = []


class InitiativeContactRead(InitiativeContactIn):
    contact_name: str = ""
    designation: str | None = None
    email: str | None = None
    status: str = ""
    roles: list[str] = []


class LineItemIn(BaseModel):
    category_id: UUID
    description: str = Field(min_length=1, max_length=500)
    quantity: float | None = Field(default=None, gt=0)
    unit_price: float | None = Field(default=None, ge=0)
    # Entered directly when unit pricing does not apply; otherwise quantity x unit price.
    line_value: float | None = Field(default=None, ge=0)
    revenue_stream_id: UUID | None = None
    arr: float | None = Field(default=None, ge=0)
    remarks: str | None = None

    @model_validator(mode="after")
    def _value(self):
        if (self.quantity is None) != (self.unit_price is None):
            raise ValueError("Enter both quantity and unit price, or neither.")
        if self.quantity is None and self.line_value is None:
            raise ValueError("Enter quantity and unit price, or the line value.")
        return self


class LineItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    line_number: int
    category_id: UUID
    category: str = ""
    description: str
    quantity: float | None = None
    unit_price: float | None = None
    line_value: float
    revenue_stream_id: UUID | None = None
    revenue_stream: str = ""
    arr: float | None = None
    remarks: str | None = None


class _InitiativeFields(BaseModel):
    sales_team_id: UUID | None = None
    geography_id: UUID | None = None
    region_id: UUID | None = None
    lead_type_id: UUID | None = None
    lead_source_id: UUID | None = None
    business_category_id: UUID | None = None
    provisional_value: float | None = Field(default=None, ge=0)
    probability: int | None = Field(default=None, ge=0, le=100)
    probability_justification: str | None = None
    expected_close_date: date | None = None
    next_step: str | None = None
    next_follow_up_date: date | None = None
    description: str | None = None
    bant_budget: str | None = None
    bant_authority: str | None = None
    bant_need: str | None = None
    bant_timeline: str | None = None
    qualification_remarks: str | None = None


class InitiativeCreate(_InitiativeFields):
    name: str = _NAME
    account_id: UUID
    main_status: MainStatus
    sub_stage_id: UUID
    owner_id: UUID | None = None  # defaults to the caller
    currency: str = "USD"
    classifications: dict[UUID, UUID | None] = {}
    contributors: list[ContributorIn] = []
    contacts: list[InitiativeContactIn] = []
    line_items: list[LineItemIn] = []
    # A revived / additional business after a closed initiative (Follow-on).
    follow_on_of_id: UUID | None = None


class InitiativeUpdate(_InitiativeFields):
    """Main Status / Sub-Stage change only through POST /initiatives/{id}/transition."""

    name: str | None = Field(default=None, min_length=1, max_length=200)
    account_id: UUID | None = None
    owner_id: UUID | None = None
    currency: str | None = None
    closure_remarks: str | None = None
    classifications: dict[UUID, UUID | None] | None = None
    contributors: list[ContributorIn] | None = None


class TransitionRequest(BaseModel):
    main_status: MainStatus
    sub_stage_id: UUID
    effective_date: date
    remarks: str | None = None  # mandatory when moving back to an earlier Main Status
    probability: int | None = Field(default=None, ge=0, le=100)
    probability_justification: str | None = None
    expected_close_date: date | None = None
    loss_reason_id: UUID | None = None
    closure_remarks: str | None = None


class HoldRequest(BaseModel):
    reason_id: UUID
    remarks: str = Field(min_length=1)
    resume_date: date | None = None


class ResumeRequest(BaseModel):
    remarks: str = Field(min_length=1)


class DispositionRequest(BaseModel):
    disposition: Disposition
    remarks: str = Field(min_length=1)


class SplitRequest(BaseModel):
    name: str = _NAME
    move_line_item_ids: list[UUID] = []
    provisional_value: float | None = Field(default=None, ge=0)
    remarks: str = Field(min_length=1)


class InitiativeRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    account_id: UUID
    account_name: str = ""
    account_status: str = ""
    main_status: MainStatus
    sub_stage_id: UUID
    sub_stage_name: str = ""
    stage_type: StageType = StageType.OPEN
    stage_color: str = ""
    funnel_code: FunnelCode | None = None
    stage_effective_date: date
    days_in_stage: int = 0
    ageing_bucket: AgeingBucket | None = None
    owner_id: UUID
    owner_name: str = ""
    sales_team_id: UUID | None = None
    sales_team_name: str = ""
    geography_id: UUID | None = None
    geography_name: str = ""
    region_id: UUID | None = None
    region_name: str = ""
    lead_type_id: UUID | None = None
    lead_type: str = ""
    lead_source_id: UUID | None = None
    lead_source: str = ""
    business_category_id: UUID | None = None
    business_category: str = ""
    currency: str
    provisional_value: float | None = None
    estimated_value: float
    probability: int
    probability_overridden: bool
    probability_justification: str | None = None
    weighted_value: float = 0
    estimated_value_usd: float = 0
    weighted_value_usd: float = 0
    expected_close_date: date | None = None
    actual_close_date: date | None = None
    next_step: str | None = None
    next_follow_up_date: date | None = None
    description: str | None = None
    bant_budget: str | None = None
    bant_authority: str | None = None
    bant_need: str | None = None
    bant_timeline: str | None = None
    qualification_remarks: str | None = None
    loss_reason_id: UUID | None = None
    loss_reason: str = ""
    closure_remarks: str | None = None
    on_hold: bool
    hold_reason_id: UUID | None = None
    hold_reason: str = ""
    hold_remarks: str | None = None
    hold_resume_date: date | None = None
    disposition: Disposition | None = None
    disposition_remarks: str | None = None
    disposition_date: date | None = None
    origin_initiative_id: UUID | None = None
    origin_code: str = ""
    origin_type: OriginType | None = None
    origin_at: datetime | None = None
    classifications: dict[UUID, UUID] = {}
    contributors: list[ContributorRead] = []
    line_item_count: int = 0
    is_open: bool = True
    is_pipeline: bool = False
    can_edit: bool = False
    created_by: UUID
    created_by_name: str = ""
    updated_by: UUID
    updated_by_name: str = ""
    created_at: datetime
    updated_at: datetime


class InitiativeHistoryRead(BaseModel):
    id: UUID
    initiative_id: UUID
    inherited: bool = False  # recorded on the origin before a split
    from_main_status: MainStatus | None = None
    from_sub_stage: str = ""
    to_main_status: MainStatus
    to_sub_stage: str = ""
    effective_date: date
    probability: int
    is_backward: bool
    remarks: str | None = None
    changed_by_name: str = ""
    recorded_at: datetime
