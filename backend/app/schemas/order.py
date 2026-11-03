from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import OrderStatus, OrderType


class OrderCreate(BaseModel):
    """Current orders hang off a Closed Won initiative; Historical orders only need an
    account (migration / maintenance of past business)."""

    order_type: OrderType = OrderType.CURRENT
    initiative_id: UUID | None = None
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


class OrderStatusChange(BaseModel):
    status: OrderStatus
    cancellation_reason: str | None = None
    completion_date: date | None = None


class OrderRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    account_id: UUID
    account_name: str = ""
    initiative_id: UUID | None = None
    initiative_code: str = ""
    initiative_name: str = ""
    customer_reference: str | None = None
    order_date: date | None = None
    order_value: float
    currency: str
    order_value_usd: float = 0
    status: OrderStatus
    order_type: OrderType
    expected_completion_date: date | None = None
    actual_completion_date: date | None = None
    salesperson_id: UUID | None = None
    salesperson_name: str = ""
    cancellation_reason: str | None = None
    remarks: str | None = None
    can_edit: bool = False
    created_at: datetime
    updated_at: datetime
