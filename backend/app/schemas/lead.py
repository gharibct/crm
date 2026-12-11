from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.enums import AgeingBucket, Disposition, LeadStatus, LineItemType
from app.schemas.sales import NAME, SalesContactIn


class _LeadFields(BaseModel):
    geography_id: UUID | None = None
    region_id: UUID | None = None
    lead_type_id: UUID | None = None
    lead_source_id: UUID | None = None
    business_category_id: UUID | None = None
    provisional_value: float | None = Field(default=None, ge=0)  # the indicative value
    indicative_value_usd: float | None = Field(default=None, ge=0)  # left out: calculated at the lead's rate
    next_step: str | None = None
    next_follow_up_date: date | None = None
    description: str | None = None
    bant_budget: str | None = None
    bant_authority: str | None = None
    bant_need: str | None = None
    bant_timeline: str | None = None
    qualification_remarks: str | None = None


class LeadCreate(_LeadFields):
    name: str = NAME
    account_id: UUID
    sub_stage_id: UUID
    flow_id: UUID | None = None  # its stage flow (decision 2026-12-11); default: the default flow
    owner_id: UUID | None = None  # defaults to the caller
    currency: str = "USD"
    classifications: dict[UUID, UUID | None] = {}
    contacts: list[SalesContactIn] = []


class LeadUpdate(_LeadFields):
    """Stage changes only through POST /leads/{id}/transition."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    account_id: UUID | None = None
    owner_id: UUID | None = None
    currency: str | None = None
    classifications: dict[UUID, UUID | None] | None = None
    owner_change_reason: str | None = Field(default=None, max_length=500)
    owner_effective_date: date | None = None  # the day the new owner takes over (default today)


class LeadTransitionRequest(BaseModel):
    sub_stage_id: UUID
    flow_id: UUID | None = None  # switch to this flow while open; `sub_stage_id` must be one of its stages
    effective_date: date
    remarks: str | None = None


class DisqualifyRequest(BaseModel):
    disposition: Disposition
    remarks: str = Field(min_length=1)


class ConvertLineIn(BaseModel):
    """The opportunity's first line, asked at Convert (a lead has no line items). Its SBU defaults to the lead's."""

    sbu_value_id: UUID | None = None
    item_type: LineItemType
    offering_value_id: UUID | None = None
    product_value_id: UUID | None = None
    description: str | None = Field(default=None, max_length=500)  # defaults to the opportunity name
    line_value: float | None = Field(default=None, ge=0)  # defaults to the lead's provisional value
    line_value_usd: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _what(self):
        if self.item_type == LineItemType.SERVICES and self.offering_value_id is None:
            raise ValueError("A Services line needs a Service Offering.")
        if self.item_type == LineItemType.PRODUCT and self.product_value_id is None:
            raise ValueError("A Product line needs a Product.")
        return self


class ConvertRequest(BaseModel):
    """Convert a Lead into a new Opportunity (decision 2026-11-27). Everything else is copied from the lead:
    account, owner, team, geography / region, lead type / source, business category, currency, BANT, description,
    header classifications (not SBU: it goes on the first line) and contacts."""

    sub_stage_id: UUID  # an open Opportunity sub-stage
    flow_id: UUID | None = None  # the opportunity's stage flow; default: the default Opportunity flow
    name: str | None = Field(default=None, min_length=1, max_length=200)  # defaults to the lead's name
    first_line: ConvertLineIn
    expected_close_date: date  # required: it dates the opportunity's system revenue row (decision 2026-12-02)
    probability: int | None = Field(default=None, ge=0, le=100)
    probability_justification: str | None = None
    remarks: str | None = None


class LeadRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    legacy_code: str | None = None
    name: str
    account_id: UUID
    account_name: str = ""
    account_status: str = ""
    sub_stage_id: UUID
    flow_id: UUID | None = None  # None: the default flow
    sub_stage_name: str = ""
    stage_color: str = ""
    stage_effective_date: date
    days_in_stage: int = 0
    ageing_bucket: AgeingBucket | None = None
    owner_id: UUID
    owner_name: str = ""
    manager_name: str = ""  # the owner's reporting manager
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
    indicative_value: float
    exchange_rate: float
    indicative_value_usd: float = 0
    next_step: str | None = None
    next_follow_up_date: date | None = None
    description: str | None = None
    bant_budget: str | None = None
    bant_authority: str | None = None
    bant_need: str | None = None
    bant_timeline: str | None = None
    qualification_remarks: str | None = None
    status: LeadStatus
    disposition: Disposition | None = None
    disposition_remarks: str | None = None
    disposition_date: date | None = None
    converted_opportunity_id: UUID | None = None
    converted_opportunity_code: str = ""
    converted_at: datetime | None = None
    classifications: dict[UUID, UUID] = {}
    is_open: bool = True
    needs_attention: bool = False
    can_edit: bool = False
    created_by: UUID
    created_by_name: str = ""
    updated_by: UUID
    updated_by_name: str = ""
    created_at: datetime
    updated_at: datetime


class LeadHistoryRead(BaseModel):
    id: UUID
    lead_id: UUID
    from_sub_stage: str = ""
    to_sub_stage: str = ""
    effective_date: date
    is_backward: bool
    remarks: str | None = None
    changed_by_name: str = ""
    recorded_at: datetime
    # Days to the next row's effective date; the last row runs to today while open, to the convert / disqualify
    # date once closed.
    days_in_stage: int | None = None
    is_current: bool = False
