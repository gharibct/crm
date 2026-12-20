"""Schemas shared by Leads and Opportunities (contacts with roles, list totals) and the opportunity's line items,
revenue projection and sale items."""

from datetime import date
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.enums import LineItemType, RevenueStatus

NAME = Field(min_length=1, max_length=200)


class ContributorIn(BaseModel):
    user_id: UUID
    role_id: UUID


class ContributorRead(ContributorIn):
    user_name: str = ""
    role: str = ""


class SalesContactIn(BaseModel):
    contact_id: UUID
    role_ids: list[UUID] = []


class SalesContactRead(SalesContactIn):
    contact_name: str = ""
    designation: str | None = None
    email: str | None = None
    status: str = ""
    roles: list[str] = []


class LineItemIn(BaseModel):
    """What one opportunity line sells (decision 2026-11-27): its SBU, Product or Services, and the Product / Service
    Offering value. `id` keeps an existing line (and its revenue schedule) when the list is replaced."""

    id: UUID | None = None
    sbu_value_id: UUID
    item_type: LineItemType
    offering_value_id: UUID | None = None
    product_value_id: UUID | None = None
    description: str = Field(min_length=1, max_length=500)
    quantity: float | None = Field(default=None, gt=0)
    unit_price: float | None = Field(default=None, ge=0)
    # Entered directly when unit pricing does not apply; otherwise quantity x unit price.
    line_value: float | None = Field(default=None, ge=0)
    # Left out: kept while the value is unchanged, else value x the opportunity's rate (services/usd.entered).
    line_value_usd: float | None = Field(default=None, ge=0)
    revenue_stream_id: UUID | None = None
    arr: float | None = Field(default=None, ge=0)
    remarks: str | None = None
    # Values of the other line-level classifications (those set to "Opportunity Line Item" in Sales Structure):
    # {classification id: value id}. SBU / Service Offering / Product keep their own fields above.
    classifications: dict[UUID, UUID | None] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _value(self):
        if self.item_type == LineItemType.SERVICES and self.offering_value_id is None:
            raise ValueError("A Services line needs a Service Offering.")
        if self.item_type == LineItemType.PRODUCT and self.product_value_id is None:
            raise ValueError("A Product line needs a Product.")
        if (self.quantity is None) != (self.unit_price is None):
            raise ValueError("Enter both quantity and unit price, or neither.")
        if self.quantity is None and self.line_value is None:
            raise ValueError("Enter quantity and unit price, or the line value.")
        return self


class LineItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    line_number: int
    sbu_value_id: UUID
    sbu: str = ""
    item_type: LineItemType
    offering_value_id: UUID | None = None
    offering: str = ""
    product_value_id: UUID | None = None
    product: str = ""
    description: str
    quantity: float | None = None
    unit_price: float | None = None
    line_value: float
    line_value_usd: float
    revenue_stream_id: UUID | None = None
    revenue_stream: str = ""
    arr: float | None = None
    remarks: str | None = None
    classifications: dict[UUID, UUID] = Field(default_factory=dict)  # other line-level classifications
    status: str = "Active"  # schemas.enums.LineStatus
    drop_reason_id: UUID | None = None
    drop_reason: str = ""
    drop_remarks: str | None = None
    scheduled_total: float = 0  # sum of the line's revenue schedule
    revenue_term_count: int = 0
    system_total: float = 0  # the hidden system rows (what people left unscheduled); 0 = scheduled by hand in full


class RevenueIn(BaseModel):
    """One revenue projection row (Revenue tab): its line (always one, decision 2026-12-16), what it is, its type
    (Revenue stream list), the date it is expected on (decision 2026-12-16), the value and remarks. The status is not entered: the stage
    sets it."""

    line_item_id: UUID
    description: str = Field(min_length=1, max_length=300)
    revenue_type_id: UUID
    revenue_date: date
    amount: float = Field(ge=0)
    remarks: str | None = Field(default=None, max_length=1000)


class RevenueRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    sr_no: int
    line_item_id: UUID | None = None
    line_number: int | None = None  # None only on an older row not tied to a line
    description: str | None = None
    revenue_type_id: UUID | None = None
    revenue_type: str = ""
    revenue_date: date
    amount: float
    amount_usd: float
    status: RevenueStatus
    remarks: str | None = None
    milestone: str | None = None
    payment_term: str = ""
    recognized_amount: float | None = None


class RevenueSummary(BaseModel):
    """The Revenue tab: the rows people entered by date, their total and the gap to the estimated value.
    `auto_scheduled` is what the hidden system rows hold; reports count it."""

    items: list[RevenueRead]
    total: float
    estimated_value: float
    unscheduled: float  # estimated value - total
    auto_scheduled: float
    total_usd: float
    estimated_value_usd: float


class RevenuePlanIn(BaseModel):
    """Split revenue (decision 2026-12-17; the screen sends one line): the schedule of one or more lines in one go. The lines' projected rows are
    replaced by `rows` (Recognized rows stay); each row must be on one of `line_item_ids`."""

    line_item_ids: list[UUID] = Field(min_length=1)
    rows: list[RevenueIn] = Field(min_length=1, max_length=1000)


class RevenueAdjustIn(BaseModel):
    """One revenue row as the user confirmed it in the Revenue impact step (decision 2026-12-17)."""

    id: UUID
    revenue_date: date
    amount: float = Field(ge=0)


class RevenueImpactRequest(BaseModel):
    """What a change would do to the revenue rows: the proposed expected close date and / or the lines as the Edit
    page would save them (a line sent with its `id` keeps its rows)."""

    expected_close_date: date | None = None
    line_items: list[LineItemIn] | None = None


class RevenueImpactRow(BaseModel):
    id: UUID
    line_item_id: UUID
    line_number: int
    description: str | None = None
    revenue_type: str = ""
    status: RevenueStatus
    editable: bool  # False: a Recognized row, shown for context only
    old_date: date
    new_date: date
    old_amount: float
    new_amount: float


class RevenueImpactLine(BaseModel):
    line_item_id: UUID
    line_number: int
    description: str
    old_value: float
    new_value: float
    other_total: float  # the line's rows not listed (they don't change)


class RevenueImpactRead(BaseModel):
    """Empty `rows`: nothing to confirm. `stamp` goes back with the confirmed rows (409 REVENUE_CHANGED if the
    revenue changed meanwhile)."""

    stamp: str
    months: int  # whole months the projected rows move
    rows: list[RevenueImpactRow]
    lines: list[RevenueImpactLine]


class SaleItemIn(BaseModel):
    """One Sale Item (what is actually delivered as per the order): for a line or the whole opportunity."""

    line_item_id: UUID | None = None
    item_type_id: UUID
    quantity: float | None = Field(default=None, ge=0)
    unit_price: float | None = Field(default=None, ge=0)
    value: float = Field(ge=0)
    remarks: str | None = Field(default=None, max_length=1000)


class SaleItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    sr_no: int
    line_item_id: UUID | None = None
    line_number: int | None = None  # None = All
    item_type_id: UUID
    item_type: str = ""
    quantity: float | None = None
    unit_price: float | None = None
    value: float
    remarks: str | None = None


class SaleItemsSummary(BaseModel):
    items: list[SaleItemRead]
    total: float
    estimated_value: float
    open: bool  # the opportunity's stage allows Sale Items (L1 and later)
    reason: str | None = None  # why not, when not


class StageTotals(BaseModel):
    """GET /<module>/by-stage: the filtered list per sub-stage (Kanban column headers). weighted_usd is 0 for
    leads (no probability)."""

    sub_stage_id: UUID
    count: int
    value_usd: float
    weighted_usd: float


class ListFigures(BaseModel):
    count: int
    value_usd: float
    weighted_usd: float


class ListSummary(BaseModel):
    """GET /<module>/summary: the lifecycle cards, the filtered list's totals and how many need attention."""

    cards: dict[str, ListFigures]
    total: ListFigures
    attention_count: int
