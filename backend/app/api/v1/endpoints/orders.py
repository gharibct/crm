"""Basic Customer Order Register: Draft orders arrive automatically on Closed Won
(see endpoints/opportunities.py); users confirm them with PO details, add further
orders against the same Closed Won opportunity, and authorized users register
Historical orders. Order changes are audited and re-derive Account engagement."""

from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    build_scope,
    get_scope,
    order_scope_conditions,
    pagination_params,
    require_permission,
)
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.accounts import Account
from app.models.opportunity import Opportunity
from app.models.order import CustomerOrder
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import OrderStatus, OrderType, StageType
from app.schemas.order import OrderCreate, OrderRead, OrderStatusChange, OrderSummary, OrderUpdate
from app.services import usd
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import opportunities as opportunity_svc
from app.services import orders as svc
from app.services.code_generator import generate_code
from app.services.reference import ConfigSnapshot, check_currency, load_config, require_active_user, unprocessable, user_names

router = APIRouter(prefix="/orders", tags=["Customer Orders"], dependencies=[Depends(require_permission("order.view"))])

_FINAL = (OrderStatus.COMPLETED.value, OrderStatus.CANCELLED.value)


def _check_order_date(value: date | None) -> None:
    """Decision 2026-11-04 (review O2): an order date can't be in the future, so Customer Value and
    the by-year figures never count business that hasn't happened."""
    if value and value > date.today():
        raise unprocessable("The order date can't be in the future.", "ORDER_DATE_IN_FUTURE")


async def _get_scoped(db: AsyncSession, scope: Scope, order_id: UUID) -> CustomerOrder:
    obj = (await db.execute(
        select(CustomerOrder).where(CustomerOrder.id == order_id, *order_scope_conditions(scope))
    )).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Order not found")
    return obj


async def _load(db: AsyncSession, user: User, order_id: UUID) -> CustomerOrder:
    return await _get_scoped(db, await build_scope(db, user), order_id)


attachment_svc.register_target("order", attachment_svc.AttachmentTarget(load=_load))


def _can_edit(scope: Scope, order: CustomerOrder) -> bool:
    """Order maintainers (order.view_all) change any order; otherwise the salesperson's reporting branch."""
    if not scope.can("order.edit"):
        return False
    return scope.can("order.view_all") or (order.salesperson_id is not None and scope.can_manage_owner(order.salesperson_id))


def _require_edit(scope: Scope, order: CustomerOrder) -> None:
    if not _can_edit(scope, order):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the responsible salesperson, their reporting managers or an order maintainer can change this order.")


async def _serialize(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, orders: list[CustomerOrder]) -> list[OrderRead]:
    accounts = dict((await db.execute(
        select(Account.id, Account.name).where(Account.id.in_({o.account_id for o in orders}))
    )).tuples().all()) if orders else {}
    si_ids = {o.opportunity_id for o in orders if o.opportunity_id}
    opportunities = {r.id: r for r in (await db.execute(
        select(Opportunity.id, Opportunity.code, Opportunity.name, Opportunity.estimated_value,
               Opportunity.currency, Opportunity.actual_close_date,
               Opportunity.exchange_rate).where(Opportunity.id.in_(si_ids))
    ))} if si_ids else {}
    names = await user_names(db, [o.salesperson_id for o in orders])
    today = date.today()

    def won(o: CustomerOrder) -> dict:
        si = opportunities.get(o.opportunity_id)
        if o.order_type != OrderType.CURRENT.value or si is None or si.actual_close_date is None:
            return {}
        waiting = (today - si.actual_close_date).days if o.status == OrderStatus.DRAFT.value else None
        return {"won_value": si.estimated_value, "won_currency": si.currency, "won_rate": si.exchange_rate,
                "days_waiting": waiting}

    return [
        OrderRead.model_validate(o).model_copy(update={
            **won(o),
            "account_name": accounts.get(o.account_id, ""),
            "opportunity_code": opportunities[o.opportunity_id].code if o.opportunity_id in opportunities else "",
            "opportunity_name": opportunities[o.opportunity_id].name if o.opportunity_id in opportunities else "",
            "salesperson_name": names.get(o.salesperson_id, ""),
            "can_edit": _can_edit(scope, o),
        })
        for o in orders
    ]


def filter_conditions(
    cfg: ConfigSnapshot, *, search=None, account_id=None, opportunity_id=None, status_=None, order_type=None,
    salesperson_id=None, period=None,
) -> list:
    conditions = []
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(
            CustomerOrder.code.ilike(pattern), CustomerOrder.customer_reference.ilike(pattern),
            CustomerOrder.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
        ))
    for column, value in ((CustomerOrder.account_id, account_id), (CustomerOrder.opportunity_id, opportunity_id),
                          (CustomerOrder.salesperson_id, salesperson_id)):
        if value is not None:
            conditions.append(column == value)
    if status_:
        conditions.append(CustomerOrder.status == status_.value)
    if order_type:
        conditions.append(CustomerOrder.order_type == order_type.value)
    if p := cfg.resolve_period(period):
        conditions.append(CustomerOrder.order_date.between(p.start, p.end))
    return conditions


@router.get("", response_model=Page[OrderRead])
async def list_orders(
    search: str | None = Query(default=None, description="Matches order number, PO reference or account."),
    account_id: UUID | None = None,
    opportunity_id: UUID | None = None,
    status_: OrderStatus | None = Query(default=None, alias="status"),
    order_type: OrderType | None = None,
    salesperson_id: UUID | None = None,
    period: str | None = Query(default=None, description="'<fy id>' or '<fy id>|Q1'..: order date."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    cfg = await load_config(db)
    conditions = order_scope_conditions(scope) + filter_conditions(
        cfg, search=search, account_id=account_id, opportunity_id=opportunity_id, status_=status_, order_type=order_type,
        salesperson_id=salesperson_id, period=period,
    )
    total = (await db.execute(select(func.count()).select_from(CustomerOrder).where(*conditions))).scalar_one()
    rows = list((await db.execute(
        select(CustomerOrder).where(*conditions).order_by(CustomerOrder.created_at.desc())
        .offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    return Page(items=await _serialize(db, cfg, scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/summary", response_model=OrderSummary)
async def order_summary(
    search: str | None = None,
    account_id: UUID | None = None,
    salesperson_id: UUID | None = None,
    status_: OrderStatus | None = Query(default=None, alias="status", description="The selected tab; counts ignore it."),
    period: str | None = None,
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Tab counts, totals and the drafts-waiting strip for the Customer Orders register (review items 29, 32, 34)."""
    cfg = await load_config(db)
    visible = order_scope_conditions(scope)
    base = visible + filter_conditions(cfg, search=search, account_id=account_id, salesperson_id=salesperson_id, period=period)

    async def grouped(conditions: list) -> list[tuple[str, str, int, float]]:
        rows = await db.execute(
            select(CustomerOrder.order_type, CustomerOrder.status, func.count(), func.sum(CustomerOrder.order_value_usd))
            .where(*conditions).group_by(CustomerOrder.order_type, CustomerOrder.status)
        )
        return [(t, s, n, float(v or 0)) for t, s, n, v in rows]

    current = OrderType.CURRENT.value
    rows = await grouped(base)
    counts = {"all": 0, **{s.value: 0 for s in OrderStatus}}
    count = 0
    total = 0.0
    historical_count = 0
    historical_total = 0.0
    for order_type, st, n, in_usd in rows:
        if order_type == current:
            counts["all"] += n
            counts[st] += n
            if (status_ and st == status_.value) or (not status_ and st != OrderStatus.CANCELLED.value):
                count += n
                total += in_usd
        elif st != OrderStatus.CANCELLED.value:
            historical_count += n
            historical_total += in_usd
    drafts = await grouped(visible + [CustomerOrder.order_type == current, CustomerOrder.status == OrderStatus.DRAFT.value])
    return OrderSummary(
        counts=counts, count=count, total_usd=total, historical_count=historical_count, historical_total_usd=historical_total,
        drafts_count=sum(r[2] for r in drafts), drafts_total_usd=sum(r[3] for r in drafts),
    )


@router.get("/{order_id}", response_model=OrderRead)
async def get_order(order_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _serialize(db, await load_config(db), scope, [await _get_scoped(db, scope, order_id)]))[0]


@router.post("", response_model=OrderRead, status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_permission("order.create"))])
async def create_order(payload: OrderCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    si = None
    if payload.opportunity_id:
        si = await opportunity_svc.get_scoped(db, scope, payload.opportunity_id)
    if payload.order_type == OrderType.CURRENT:
        # New business only through the Opportunity lifecycle.
        if si is None or cfg.stage(si.sub_stage_id).stage_type != StageType.WON.value:
            raise unprocessable("Current orders are created against a Closed Won opportunity.", "OPPORTUNITY_NOT_WON")
        if not (scope.can("order.view_all") or scope.can_manage_owner(si.owner_id)):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the opportunity owner, their reporting managers or an order maintainer can add orders.")
        if payload.status != OrderStatus.DRAFT:
            raise unprocessable("New current orders start as Draft; confirm them with the PO details.")
        account_id = si.account_id
    else:
        if not scope.can("order.view_all"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an order maintainer can register historical orders.")
        account_id = payload.account_id or (si.account_id if si else None)
        if account_id is None or await db.get(Account, account_id) is None:
            raise unprocessable("Historical orders must be linked to an account.")
        if si is not None and si.account_id != account_id:
            raise unprocessable("The linked opportunity belongs to another account.")
    currency = payload.currency or (si.currency if si else "USD")
    await check_currency(db, currency)
    salesperson_id = payload.salesperson_id or (si.owner_id if si else None)
    if salesperson_id:
        await require_active_user(db, salesperson_id, "Salesperson")
    if payload.status == OrderStatus.CANCELLED:
        raise unprocessable("An order cannot be registered as Cancelled.")
    _check_order_date(payload.order_date)
    now = datetime.now(UTC)
    # In the opportunity's currency an order keeps the opportunity's rate (and its USD when it is the won value).
    from_opportunity = si is not None and currency == si.currency
    rate = si.exchange_rate if from_opportunity else usd.current_rate(cfg, currency)
    order_usd = si.estimated_value_usd if from_opportunity and payload.order_value == si.estimated_value else usd.entered(
        currency, payload.order_value, rate, None)
    order = CustomerOrder(
        exchange_rate=rate, order_value_usd=order_usd,
        id=uuid4(), code=await generate_code(db, "ORDER"), account_id=account_id, opportunity_id=si.id if si else None,
        customer_reference=payload.customer_reference, order_date=payload.order_date, order_value=payload.order_value,
        currency=currency, status=payload.status.value, order_type=payload.order_type.value,
        expected_completion_date=payload.expected_completion_date,
        actual_completion_date=payload.order_date if payload.status == OrderStatus.COMPLETED else None,
        salesperson_id=salesperson_id, cancellation_reason=None, remarks=payload.remarks, created_by=scope.user_id,
        created_at=now, updated_at=now,
    )
    if payload.status == OrderStatus.OPEN and not (order.order_date and order.customer_reference):
        raise unprocessable("Confirmed orders need an Order Date and a Customer PO / Contract Reference.", "ORDER_INCOMPLETE")
    db.add(order)
    await db.flush()
    await account_svc.recalc_engagement(db, await db.get(Account, account_id))
    await record_audit(db, user_id=scope.user_id, action="order.create", entity_type="order", entity_id=order.id,
                       details={"code": order.code, "order_type": order.order_type, "status": order.status})
    return (await _serialize(db, cfg, scope, [order]))[0]


@router.patch("/{order_id}", response_model=OrderRead)
async def update_order(order_id: UUID, payload: OrderUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Order values are independent of the opportunity: editing never changes its booking value."""
    cfg = await load_config(db)
    order = await _get_scoped(db, scope, order_id)
    _require_edit(scope, order)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("order_value", "currency"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    if order.status in _FINAL and set(changes) - {"remarks"}:
        raise unprocessable(f"This order is {order.status}: only remarks can be edited.", "ORDER_CLOSED")
    if changes.get("currency"):
        await check_currency(db, changes["currency"], existing=order.currency)
    if "order_date" in changes:
        _check_order_date(changes["order_date"])
    if changes.get("salesperson_id"):
        await require_active_user(db, changes["salesperson_id"], "Salesperson")
    if order.status == OrderStatus.OPEN.value and ("order_date" in changes or "customer_reference" in changes) and not (
        changes.get("order_date", order.order_date) and changes.get("customer_reference", order.customer_reference)
    ):
        raise unprocessable("A confirmed order keeps its Order Date and Customer PO / Contract Reference.", "ORDER_INCOMPLETE")
    if "variance_reason" in changes:
        changes["variance_reason"] = (changes["variance_reason"] or "").strip() or None
    delta = diff(order, changes)
    recurrency = "currency" in delta
    for name, value in changes.items():
        setattr(order, name, value)
    if recurrency:
        order.exchange_rate = usd.current_rate(cfg, order.currency)
    if recurrency or "order_value" in delta:
        order.order_value_usd = usd.entered(order.currency, order.order_value, order.exchange_rate, None)
    # An Open order whose value changes needs the reason in the same request (review O1).
    if order.status == OrderStatus.OPEN.value and {"order_value", "currency"} & set(delta):
        await svc.check_variance(db, order, changes.get("variance_reason"))
    order.updated_at = datetime.now(UTC)
    await db.flush()
    if delta:
        await record_audit(db, user_id=scope.user_id, action="order.update", entity_type="order", entity_id=order.id, details={"changes": delta})
    return (await _serialize(db, cfg, scope, [order]))[0]


@router.post("/{order_id}/status", response_model=OrderRead)
async def change_status(order_id: UUID, payload: OrderStatusChange, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    order = await _get_scoped(db, scope, order_id)
    _require_edit(scope, order)
    previous = order.status
    previous_reason = order.variance_reason
    svc.apply_status(order, payload.status, cancellation_reason=payload.cancellation_reason, completion_date=payload.completion_date)
    if order.status == OrderStatus.OPEN.value:  # confirming: the reason may come now or be saved already
        if (payload.variance_reason or "").strip():
            order.variance_reason = payload.variance_reason.strip()
        await svc.check_variance(db, order, order.variance_reason)
    await db.flush()
    await account_svc.recalc_engagement(db, await db.get(Account, order.account_id))
    changes = {"status": [previous, order.status]}
    if order.variance_reason != previous_reason:
        changes["variance_reason"] = [previous_reason, order.variance_reason]
    await record_audit(db, user_id=scope.user_id, action="order.status", entity_type="order", entity_id=order.id,
                       details={"changes": changes, "cancellation_reason": order.cancellation_reason})
    return (await _serialize(db, cfg, scope, [order]))[0]
