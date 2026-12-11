from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import OrderStatus, OrderType


class OrderCreate(BaseModel):
    """Current orders hang off a Closed Won opportunity; Historical orders only need an
    account (migration / maintenance of past business)."""

    order_type: OrderType = OrderType.CURRENT
    opportunity_id: UUID | None = None
    account_id: UUID | None = None
    customer_reference: str | None = None
    order_date: date | None = None
    order_value: float = Field(ge=0)
    currency: str | None = None
    expected_completion_date: date | None = None
    salesperson_id: UUID | None = None
    remarks: str | None = None
    # Historical orders are usually already confirmed / completed.
    status: OrderStatus = OrderStatus.DRAFT


class OrderUpdate(BaseModel):
    customer_reference: str | None = None
    order_date: date | None = None
    order_value: float | None = Field(default=None, ge=0)
    currency: str | None = None
    expected_completion_date: date | None = None
    salesperson_id: UUID | None = None
    remarks: str | None = None
    variance_reason: str | None = None


class OrderStatusChange(BaseModel):
    status: OrderStatus
    cancellation_reason: str | None = None
    completion_date: date | None = None
    # Confirming (Open) when the opportunity's orders differ from the won value.
    variance_reason: str | None = None


class OrderRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    account_id: UUID
    account_name: str = ""
    opportunity_id: UUID | None = None
    opportunity_code: str = ""
    opportunity_name: str = ""
    customer_reference: str | None = None
    order_date: date | None = None
    order_value: float
    currency: str
    exchange_rate: float
    order_value_usd: float = 0
    status: OrderStatus
    order_type: OrderType
    expected_completion_date: date | None = None
    actual_completion_date: date | None = None
    salesperson_id: UUID | None = None
    salesperson_name: str = ""
    cancellation_reason: str | None = None
    variance_reason: str | None = None
    remarks: str | None = None
    # Current orders of a won opportunity: its won value (opportunity currency) and, for a Draft,
    # the days since it was won (waiting for the PO).
    won_value: float | None = None
    won_currency: str = ""
    won_rate: float | None = None
    days_waiting: int | None = None
    can_edit: bool = False
    created_at: datetime
    updated_at: datetime


class OrderSummary(BaseModel):
    """Register header figures (USD at the configured rates), computed server-side over every order the
    caller may see: tab counts and the total of the selected tab, the historical section, and the drafts
    still waiting for a PO (which ignore the other filters so the strip never disappears while searching)."""

    counts: dict[str, int]  # "all" plus one key per status, current orders only
    count: int  # rows in the selected tab
    total_usd: float  # the selected tab; Cancelled orders only count in their own tab
    historical_count: int
    historical_total_usd: float
    drafts_count: int
    drafts_total_usd: float
