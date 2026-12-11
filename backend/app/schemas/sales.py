"""Schemas shared by Leads and Opportunities (contacts with roles, list totals) and the opportunity's line items,
revenue projection and sale items."""

from datetime import date
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.enums import LineItemType, RevenuePeriod, RevenueStatus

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


class RevenueIn(BaseModel):
    """One revenue projection row (Revenue tab): a line or the whole opportunity (`line_item_id` null = All), what it
    is, its type (Revenue stream list), a financial-year month or quarter, the value, a status and remarks."""

    line_item_id: UUID | None = None
    description: str = Field(min_length=1, max_length=300)
    revenue_type_id: UUID
    fy_id: UUID
    period_type: RevenuePeriod
    period: int = Field(ge=1, le=12, description="Month 1-12 or quarter 1-4 of the financial year.")
    amount: float = Field(ge=0)
    status: RevenueStatus = RevenueStatus.PROJECTED
    remarks: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _quarter(self):
        if self.period_type == RevenuePeriod.QUARTER and self.period > 4:
            raise ValueError("A quarter is 1 to 4.")
        return self


class RevenueRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    sr_no: int
    line_item_id: UUID | None = None
    line_number: int | None = None  # None = All
    description: str | None = None
    revenue_type_id: UUID | None = None
    revenue_type: str = ""
    period_type: RevenuePeriod
    revenue_date: date  # end of the period
    fy_id: UUID | None = None  # None when no financial year covers the date (old Salesforce rows)
    period: int | None = None
    period_label: str = ""  # "Q2" or "Jun 2026"
    fy_label: str = ""  # "FY26-27"; empty when no financial year covers the date
    amount: float
    amount_usd: float
    status: RevenueStatus
    remarks: str | None = None
    milestone: str | None = None
    payment_term: str = ""
    recognized_amount: float | None = None
    system_generated: bool = False
    auto_sync: bool = False  # still follows the opportunity's value and expected close


class RevenueSummary(BaseModel):
    """The Revenue tab: rows by date, their total and the gap to the estimated value (a warning, never blocked:
    Salesforce schedules differ from the line value on about 1 line in 8)."""

    items: list[RevenueRead]
    total: float
    estimated_value: float
    unscheduled: float  # estimated value - total
    total_usd: float
    estimated_value_usd: float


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
