"""Customer Order Register rules: the automatic Draft order on Closed Won and the
order status lifecycle. Order values never change the initiative's booking value."""

from datetime import UTC, date, datetime
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.initiative import SalesInitiative
from app.models.order import CustomerOrder
from app.schemas.enums import OrderStatus, OrderType
from app.services.code_generator import generate_code
from app.services.reference import unprocessable

# Allowed manual moves (Draft -> Open is "confirm"); Completed and Cancelled are final.
TRANSITIONS: dict[str, set[str]] = {
    OrderStatus.DRAFT.value: {OrderStatus.OPEN.value, OrderStatus.CANCELLED.value},
    OrderStatus.OPEN.value: {OrderStatus.COMPLETED.value, OrderStatus.CANCELLED.value},
    OrderStatus.COMPLETED.value: set(),
    OrderStatus.CANCELLED.value: set(),
}


async def create_draft_for_won(db: AsyncSession, si: SalesInitiative, user_id) -> CustomerOrder:
    """One Draft order populated from the Closed Won initiative: account, initiative,
    salesperson, currency and the estimated value (to be replaced by the PO value)."""
    now = datetime.now(UTC)
    order = CustomerOrder(
        id=uuid4(), code=await generate_code(db, "ORDER"), account_id=si.account_id, initiative_id=si.id,
        customer_reference=None, order_date=None, order_value=si.estimated_value, currency=si.currency,
        status=OrderStatus.DRAFT.value, order_type=OrderType.CURRENT.value, expected_completion_date=None,
        actual_completion_date=None, salesperson_id=si.owner_id, cancellation_reason=None,
        remarks=f"Created automatically when {si.code} was Closed Won.", created_by=user_id, created_at=now,
        updated_at=now,
    )
    db.add(order)
    await db.flush()
    return order


def apply_status(order: CustomerOrder, new_status: OrderStatus, *, cancellation_reason: str | None, completion_date: date | None) -> None:
    current = order.status
    if new_status.value not in TRANSITIONS[current]:
        raise unprocessable(f"A {current} order cannot be moved to {new_status.value}.", "ORDER_STATUS")
    if new_status == OrderStatus.OPEN:
        missing = [label for label, value in (("Order Date", order.order_date), ("Customer PO / Contract Reference", order.customer_reference)) if not value]
        if missing:
            raise unprocessable(f"Confirming an order needs: {', '.join(missing)}.", "ORDER_INCOMPLETE", missing=missing)
    if new_status == OrderStatus.CANCELLED and current == OrderStatus.OPEN.value and not (cancellation_reason or "").strip():
        raise unprocessable("A cancellation reason is mandatory when cancelling an Open order.", "CANCELLATION_REASON_REQUIRED")
    order.status = new_status.value
    if new_status == OrderStatus.CANCELLED:
        order.cancellation_reason = (cancellation_reason or "").strip() or None
    if new_status == OrderStatus.COMPLETED:
        order.actual_completion_date = completion_date or date.today()
    order.updated_at = datetime.now(UTC)
