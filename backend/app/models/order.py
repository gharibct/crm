"""Basic Customer Order Register. See db/tables/09_customer_orders.sql."""

import uuid
from datetime import date

from sqlalchemy import ForeignKey, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class CustomerOrder(Base, UUIDPrimaryKey, TimestampColumns):
    """A confirmed or proposed customer PO / contract. Its value is the actual order
    value and never changes the originating opportunity's (booking) value."""

    __tablename__ = "customer_orders"

    code: Mapped[str] = mapped_column(unique=True)
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    opportunity_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("opportunities.id"))
    customer_reference: Mapped[str | None]
    order_date: Mapped[date | None]
    order_value: Mapped[float] = mapped_column(Numeric(18, 2, asdecimal=False))
    currency: Mapped[str]
    exchange_rate: Mapped[float] = mapped_column(Numeric(18, 10, asdecimal=False))
    order_value_usd: Mapped[float] = mapped_column(Numeric(18, 2, asdecimal=False))
    status: Mapped[str]  # schemas.enums.OrderStatus
    order_type: Mapped[str]  # schemas.enums.OrderType
    expected_completion_date: Mapped[date | None]
    actual_completion_date: Mapped[date | None]
    salesperson_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    cancellation_reason: Mapped[str | None]
    # Why the opportunity's current orders don't add up to its won value (services/orders.check_variance).
    variance_reason: Mapped[str | None]
    remarks: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
