from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import AgeingBucket, FunnelCode, LineDisposition, OriginType, StageType
from app.schemas.sales import NAME, ContributorIn, ContributorRead, LineItemIn, RevenueAdjustIn, SalesContactIn


class _OpportunityFields(BaseModel):
    geography_id: UUID | None = None
    region_id: UUID | None = None
    lead_type_id: UUID | None = None
    lead_source_id: UUID | None = None
    business_category_id: UUID | None = None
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


class OpportunityCreate(_OpportunityFields):
    name: str = NAME
    account_id: UUID
    sub_stage_id: UUID
    flow_id: UUID | None = None  # its stage flow (decision 2026-12-11); default: the default flow
    owner_id: UUID | None = None  # defaults to the caller
    currency: str = "USD"
    classifications: dict[UUID, UUID | None] = {}
    contributors: list[ContributorIn] = []
    contacts: list[SalesContactIn] = []
    # What is sold (decision 2026-11-27): at least one line; the value is their sum.
    line_items: list[LineItemIn] = Field(min_length=1)
    # A revived / additional business after a closed opportunity (Follow-on).
    follow_on_of_id: UUID | None = None
    # Required on every new opportunity: it dates the system revenue row (decision 2026-12-02).
    expected_close_date: date


class OpportunityUpdate(_OpportunityFields):
    """Sub-stage changes only through POST /opportunities/{id}/transition, so unknown fields (sub_stage_id, ...)
    are rejected rather than ignored."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    account_id: UUID | None = None
    owner_id: UUID | None = None
    currency: str | None = None
    closure_remarks: str | None = None
    classifications: dict[UUID, UUID | None] | None = None
    contributors: list[ContributorIn] | None = None
    # The Edit page saves its lines with the rest of the form (decision 2026-12-01): replaces them like
    # PUT /line-items, in the same transaction; the value becomes their sum.
    line_items: list[LineItemIn] | None = Field(default=None, min_length=1)
    # Required when owner_id changes (decision 2026-11-03, rule 9); audited and kept in the ownership history.
    owner_change_reason: str | None = Field(default=None, max_length=500)
    # The day the new owner takes over (default today; services/ownership.py).
    owner_effective_date: date | None = None
    # The revenue rows as confirmed in the Revenue impact step (decision 2026-12-17), with the stamp of that preview.
    revenue_rows: list[RevenueAdjustIn] | None = None
    revenue_stamp: str | None = None
    # Why the expected close date or a line's value changed (decision 2026-12-18): mandatory from a screen.
    change_reason: str | None = Field(default=None, max_length=500)


class LineDispositionIn(BaseModel):
    """What happens to one line on Closed Won. Lines not listed are Won."""

    line_id: UUID
    disposition: LineDisposition
    drop_reason_id: UUID | None = None  # required for `dropped` (Loss Reason list)
    remarks: str | None = None


class CarryOver(BaseModel):
    """The new opportunity that takes the still-in-hunt lines. Stage defaults to the one the source was in."""

    name: str = NAME
    sub_stage_id: UUID | None = None
    expected_close_date: date | None = None


class CarriedOverRead(BaseModel):
    id: UUID
    code: str
    name: str


class DropLineRequest(BaseModel):
    reason_id: UUID
    remarks: str | None = None


class TransitionRequest(BaseModel):
    sub_stage_id: UUID
    # Switch to this stage flow while open (decision 2026-12-11): `sub_stage_id` must then be one of its stages.
    flow_id: UUID | None = None
    effective_date: date
    remarks: str | None = None
    probability: int | None = Field(default=None, ge=0, le=100)
    probability_justification: str | None = None
    expected_close_date: date | None = None
    loss_reason_id: UUID | None = None
    closure_remarks: str | None = None
    # Closed Won only (both mandatory): the PO / Contract Number, and the PO / Contract file, uploaded first as an
    # attachment of this opportunity.
    po_number: str | None = Field(default=None, max_length=100)
    po_attachment_id: UUID | None = None
    # Closed Won only: a disposition per line, and the new opportunity for the lines still in hunt.
    line_dispositions: list[LineDispositionIn] = []
    carry_over: CarryOver | None = None
    # A new expected close date moves the projected revenue (decision 2026-12-17): the rows as confirmed.
    revenue_rows: list[RevenueAdjustIn] | None = None
    revenue_stamp: str | None = None
    # Why the expected close date changed on a move to an open stage (decision 2026-12-18).
    change_reason: str | None = Field(default=None, max_length=500)


class HoldRequest(BaseModel):
    reason_id: UUID
    remarks: str = Field(min_length=1)
    resume_date: date | None = None


class ResumeRequest(BaseModel):
    remarks: str = Field(min_length=1)


class SplitRequest(BaseModel):
    """At least one line must move to the new opportunity, and at least one must stay (both need a line)."""

    name: str = NAME
    move_line_item_ids: list[UUID] = Field(min_length=1)
    remarks: str = Field(min_length=1)


class OpportunityRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    legacy_code: str | None = None
    name: str
    account_id: UUID
    account_name: str = ""
    account_status: str = ""
    lead_id: UUID | None = None
    lead_code: str = ""
    sub_stage_id: UUID
    flow_id: UUID | None = None  # None: the default flow
    sub_stage_name: str = ""
    stage_type: StageType = StageType.OPEN
    stage_color: str = ""
    funnel_code: FunnelCode | Literal["Hold"] | None = None  # "Hold" while the record is on hold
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
    estimated_value: float
    exchange_rate: float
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
    po_number: str | None = None
    po_attachment_id: UUID | None = None
    po_attachment_name: str = ""
    on_hold: bool
    hold_reason_id: UUID | None = None
    hold_reason: str = ""
    hold_remarks: str | None = None
    hold_resume_date: date | None = None
    origin_opportunity_id: UUID | None = None
    origin_code: str = ""
    origin_type: OriginType | None = None
    origin_at: datetime | None = None
    # Set only on the response of a Closed Won transition that moved lines still in hunt to a new opportunity.
    carried_over: CarriedOverRead | None = None
    classifications: dict[UUID, UUID] = {}
    contributors: list[ContributorRead] = []
    line_item_count: int = 0
    # Roll-ups of the lines, largest line first: SBUs, and what is sold (Service Offerings / Products).
    sbus: list[str] = []
    sells: list[str] = []
    is_open: bool = True
    is_pipeline: bool = False
    # Open, not on hold, and no next step / past close / stale / long open (services/opportunities.needs_attention).
    needs_attention: bool = False
    can_edit: bool = False
    created_by: UUID
    created_by_name: str = ""
    updated_by: UUID
    updated_by_name: str = ""
    created_at: datetime
    updated_at: datetime


class OpportunityHistoryRead(BaseModel):
    id: UUID
    opportunity_id: UUID
    inherited: bool = False  # recorded on the origin before a split
    from_sub_stage: str = ""
    to_sub_stage: str = ""
    effective_date: date
    probability: int
    is_backward: bool
    remarks: str | None = None
    changed_by_name: str = ""
    recorded_at: datetime
    # Derived on the server (services/opportunities.with_durations): days from this row's effective date to the
    # next row's (or to today for the last open row); None for the terminal Closed Won / Lost row.
    days_in_stage: int | None = None
    is_current: bool = False
    to_stage_type: StageType = StageType.OPEN
    to_funnel_code: FunnelCode | None = None


class FunnelDuration(BaseModel):
    funnel_code: str  # L3 / L2 / L1 (open stages); the closing row has no duration
    days: int
    stages: int


class OpportunityJourneyRead(BaseModel):
    """Stage history totals for the detail page's Stage history tab."""

    start_date: date
    end_date: date | None = None  # close date; None while open
    total_days: int
    outcome: str  # "open" | "won" | "lost"
    by_funnel: list[FunnelDuration] = []
    longest_stage: str = ""
    longest_days: int | None = None


class OpportunityChangeRead(BaseModel):
    """One change of the expected close date (`expected_close_date`, ISO dates) or of a line's value (`line_value`,
    amounts in the opportunity's currency) with who, when and why."""

    id: UUID
    field: str
    line_number: int | None = None
    old_value: str | None = None
    new_value: str | None = None
    reason: str | None = None
    changed_by_name: str = ""
    changed_at: datetime
