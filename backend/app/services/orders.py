"""Customer Order Register rules: the automatic Draft order on Closed Won and the
order status lifecycle. Order values never change the opportunity's booking value."""

from datetime import UTC, date, datetime
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import Opportunity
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


def in_opportunity_currency(order: CustomerOrder, si: Opportunity) -> float:
    """The order's value in the opportunity's currency: as entered, else from its stored USD at the opportunity's rate."""
    if order.currency == si.currency:
        return float(order.order_value or 0)
    return float(order.order_value_usd or 0) / (float(si.exchange_rate) or 1.0)


async def check_variance(db: AsyncSession, order: CustomerOrder, reason: str | None) -> None:
    """Decision 2026-11-04 (review O1): when the opportunity's non-cancelled current orders (this one
    included, as it now stands) don't add up to its won value, a reason is required. No tolerance
    beyond rounding to the cent; historical orders are exempt. Comparing the total rather than
    each order lets phased orders that add up to the won value pass without a reason."""
    if order.order_type != OrderType.CURRENT.value or order.opportunity_id is None:
        return
    si = await db.get(Opportunity, order.opportunity_id)
    if si is None:
        return
    siblings = (await db.execute(select(CustomerOrder).where(
        CustomerOrder.opportunity_id == si.id, CustomerOrder.order_type == OrderType.CURRENT.value,
        CustomerOrder.status != OrderStatus.CANCELLED.value, CustomerOrder.id != order.id,
    ))).scalars()
    rows = [*siblings, *([order] if order.status != OrderStatus.CANCELLED.value else [])]
    total = round(sum(in_opportunity_currency(o, si) for o in rows), 2)
    won = round(float(si.estimated_value or 0), 2)
    if abs(total - won) < 0.005 or (reason or "").strip():
        return
    raise unprocessable(
        f"{si.code}'s orders total {total:,.2f} {si.currency} but it was won at {won:,.2f} {si.currency}. "
        "Give the reason for the difference.",
        "VARIANCE_REASON_REQUIRED", order_total=total, won_value=won, currency=si.currency,
    )


async def create_draft_for_won(db: AsyncSession, si: Opportunity, user_id) -> CustomerOrder:
    """One Draft order populated from the Closed Won opportunity: account, opportunity,
    salesperson, currency and the estimated value (to be replaced by the PO value)."""
    now = datetime.now(UTC)
    order = CustomerOrder(
        id=uuid4(), code=await generate_code(db, "ORDER"), account_id=si.account_id, opportunity_id=si.id,
        customer_reference=None, order_date=None, order_value=si.estimated_value, currency=si.currency,
        exchange_rate=si.exchange_rate, order_value_usd=si.estimated_value_usd,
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
