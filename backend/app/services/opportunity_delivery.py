"""An opportunity's Revenue projection and Sale Items (decision 2026-11-29, docs/REQUIREMENTS.md, Opportunities).

- **Revenue** (Revenue tab; Salesforce Revenue_Term__c): rows of description, revenue type (the Revenue stream list),
  the date it is expected on (decision 2026-12-16), value, status (set by the stage) and remarks, always for one line
  (no "All" rows, decision 2026-12-16). The open pipeline and the revenue reports are counted from these rows
  (services/analytics.revenue_slices), not from the expected close date.
  **One hidden system row per active line** (decision 2026-12-16): type "System Generated", Projected, the quarter of
  the expected close date (followed while open). Reports count it; the Revenue tab never shows it. Together they hold
  value - the rows people entered, shared over the lines by what each has left (`_sync_system_rows`).
- **Revenue always equals the value** (decision 2026-12-03; `reconcile_revenue`, `balance_revenue`): the counted rows
  (rows of active lines) add up to the estimated value on every open and Closed Won opportunity, and a
  line's own rows never exceed the line's value. Since 2026-12-17 a line's new value scales its rows in proportion,
  up or down, and a new expected close date moves them (services/revenue_planning.py); `reconcile_revenue` still
  scales down whatever no longer fits. Recognized rows are booked and never moved by the system.
- **Sale Items** (Sale Items tab): what is actually delivered as per the order, from L1 (Commit) onwards: item type
  (Sale item types list: Hardware, Software Licenses, ...), optional quantity and price, the value and remarks.

Revenue is finance data, so unlike the deal itself it stays editable after Closed Won; Sale Items lock at Closed Won
(decision 2026-12-03: only revenue and attachments after the win). Closed Lost and an Inactive account lock both. Rights: the same as editing the opportunity (services/sales_common.require_editable).
"""

from datetime import date
from uuid import UUID, uuid4

from sqlalchemy import func, inspect, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import Opportunity, OpportunityLineItem, OpportunityRevenueTerm, OpportunitySaleItem
from app.schemas.enums import FunnelCode, LineStatus, LookupCategory, RevenuePeriod, RevenueStatus, StageType
from app.schemas.sales import RevenueIn, RevenueRead, RevenueSummary, SaleItemIn, SaleItemRead, SaleItemsSummary
from app.services import usd
from app.services import sales_common as common
from app.services.opportunity_lines import SYSTEM_REVENUE_TYPE, dropped_line_ids
from app.services.reference import ConfigSnapshot, require_lookup, unprocessable

# Funnel codes from which Sale Items apply: Commit (L1) and won.
SALE_ITEM_FUNNELS = {FunnelCode.L1.value, FunnelCode.L0.value, FunnelCode.L0X.value}


async def delivery_lock(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> tuple[str, str] | None:
    """(code, message) when revenue rows and sale items can't change: a lost opportunity or an Inactive account."""
    stage = cfg.stage(opp.sub_stage_id)
    if stage.stage_type == StageType.LOST.value:
        return "OPPORTUNITY_CLOSED", f"This opportunity is {stage.name}: its revenue and sale items can't change."
    if await common.account_inactive(db, opp.account_id):
        return "ACCOUNT_INACTIVE", "The account is Inactive: reactivate it before changing revenue or sale items."
    return None


def won_sale_items_lock(cfg: ConfigSnapshot, opp: Opportunity) -> str | None:
    """After Closed Won only revenue and attachments may change (decision 2026-12-03); sale items are locked."""
    stage = cfg.stage(opp.sub_stage_id)
    if stage.stage_type == StageType.WON.value:
        return f"This opportunity is {stage.name}: its sale items can't change. Only revenue and attachments can."
    return None


def require_sale_items_editable(cfg: ConfigSnapshot, opp: Opportunity) -> None:
    if reason := won_sale_items_lock(cfg, opp):
        raise unprocessable(reason, "OPPORTUNITY_CLOSED")


def sale_items_reason(cfg: ConfigSnapshot, opp: Opportunity) -> str | None:
    """Why the stage doesn't allow Sale Items yet, or None."""
    stage = cfg.stage(opp.sub_stage_id)
    if stage.funnel_code in SALE_ITEM_FUNNELS:
        return None
    first = next((s.name for s in sorted(cfg.sub_stages.values(), key=lambda s: s.sort_order)
                  if s.funnel_code == FunnelCode.L1.value and s.is_active), "L1")
    return f"Sale Items apply from L1 (Commit, {first} onwards); this opportunity is at {stage.name}."


async def require_delivery_editable(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> None:
    if lock := await delivery_lock(db, cfg, opp):
        raise unprocessable(lock[1], lock[0])


async def _check_line(db: AsyncSession, opp_id: UUID, line_id: UUID | None) -> None:
    if line_id is None:
        return
    line = await db.get(OpportunityLineItem, line_id)
    if line is None or line.opportunity_id != opp_id:
        raise unprocessable("Unknown line item for this opportunity.")
    if line.status == LineStatus.DROPPED.value:
        raise unprocessable("This line was dropped: restore it before scheduling revenue or sale items against it.")


async def _line_numbers(db: AsyncSession, opp_id: UUID) -> dict[UUID, int]:
    rows = await db.execute(
        select(OpportunityLineItem.id, OpportunityLineItem.line_number).where(OpportunityLineItem.opportunity_id == opp_id)
    )
    return dict(rows.tuples().all())


# --- Revenue --------------------------------------------------------------------------------------------------------


async def _revenue_rows(db: AsyncSession, opp_id: UUID) -> list[OpportunityRevenueTerm]:
    return list((await db.execute(
        select(OpportunityRevenueTerm).where(OpportunityRevenueTerm.opportunity_id == opp_id)
        .order_by(OpportunityRevenueTerm.revenue_date, OpportunityRevenueTerm.sr_no)
    )).scalars())


async def revenue_summary(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> RevenueSummary:
    """What people scheduled. The system rows are left out (only reports count them, decision 2026-12-16); their total
    comes as `auto_scheduled`."""
    every = await _revenue_rows(db, opp.id)
    rows = [r for r in every if not r.system_generated]
    numbers = await _line_numbers(db, opp.id)
    items = []
    for r in rows:
        items.append(RevenueRead.model_validate(r).model_copy(update={
            "line_number": numbers.get(r.line_item_id) if r.line_item_id else None,
            "revenue_type": cfg.lookup_label(r.revenue_type_id), "payment_term": cfg.lookup_label(r.payment_term_id),
        }))
    dropped = await dropped_line_ids(db, opp.id)  # a dropped line's schedule is kept but not counted
    total = round(sum(float(r.amount) for r in rows if r.line_item_id not in dropped), 2)
    value = float(opp.estimated_value or 0)
    return RevenueSummary(
        items=items, total=total, estimated_value=value, unscheduled=round(value - total, 2),
        auto_scheduled=round(sum(float(r.amount) for r in every if r.system_generated and r.line_item_id not in dropped), 2),
        total_usd=round(sum(float(r.amount_usd) for r in rows if r.line_item_id not in dropped), 2),
        estimated_value_usd=float(opp.estimated_value_usd or 0),
    )


async def _check_revenue(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, item: RevenueIn,
                         existing: OpportunityRevenueTerm | None) -> None:
    await _check_line(db, opp.id, item.line_item_id)
    require_lookup(cfg, item.revenue_type_id, LookupCategory.REVENUE_STREAM, "milestone type",
                   allow=existing.revenue_type_id if existing else None)
    if item.revenue_type_id is not None and item.revenue_type_id == system_type_id(cfg):
        raise unprocessable(f"{SYSTEM_TYPE} is used only by the system rows. Choose another milestone type.",
                            "REVENUE_TYPE_RESERVED")


SYSTEM_DESCRIPTION = "System generated revenue record"
SYSTEM_TYPE = SYSTEM_REVENUE_TYPE  # REVENUE_STREAM value reserved for the system row (seeded; can't be renamed)


def system_type_id(cfg: ConfigSnapshot) -> UUID | None:
    return next((lv.id for lv in cfg.lookups_of(LookupCategory.REVENUE_STREAM) if lv.label.lower() == SYSTEM_TYPE.lower()), None)


def require_user_row(row: OpportunityRevenueTerm) -> None:
    """System rows are kept by the system alone (decision 2026-12-03)."""
    if row.system_generated:
        raise unprocessable("The system generated row can't be edited or removed: it is updated as revenue is added.",
                            "REVENUE_SYSTEM_ROW")


def _system_period(cfg: ConfigSnapshot, opp: Opportunity) -> date:
    """End of the (fiscal, else calendar) quarter holding the expected close date."""
    return cfg.quarter_of(opp.expected_close_date).end


async def add_system_revenue(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> None:
    """The system revenue rows of a new opportunity (or one that has none yet). Its lines must be flushed."""
    await _sync_system_rows(db, cfg, opp)


# --- Revenue = value (decision 2026-12-03) ---------------------------------------------------------------------------
# All critical reports are built on revenue rows, so the system keeps them equal to the opportunity value through its
# system rows (one per line): after a change to the lines, the value or the stage (`reconcile_revenue`), and after a person adds,
# edits or deletes a row (`balance_revenue`).


def _cents(x: float) -> float:
    return round(float(x or 0), 2)


def _live(row: OpportunityRevenueTerm) -> bool:
    state = inspect(row)
    return not (state.deleted or state.was_deleted)


def _adjustable(row: OpportunityRevenueTerm) -> bool:
    return row.status != RevenueStatus.RECOGNIZED.value  # booked revenue is never moved by the system


async def _scale_down(db: AsyncSession, rows: list[OpportunityRevenueTerm], target: float) -> None:
    """Scales people's adjustable rows down proportionally so that all `rows` add up to `target` at most (the rounding
    cent goes on the largest row); never up. When the Recognized rows alone exceed it, the others go to 0."""
    fixed = sum(float(r.amount) for r in rows if not _adjustable(r))
    movable = [r for r in rows if _adjustable(r)]
    have = _cents(sum(float(r.amount) for r in movable))
    want = max(_cents(target - fixed), 0.0)
    if have <= want:
        return
    for r in movable:
        r.amount = _cents(float(r.amount) * want / have) if have else 0.0
    if movable and want:
        largest = max(movable, key=lambda r: float(r.amount))
        largest.amount = _cents(float(largest.amount) + want - sum(float(r.amount) for r in movable))
    await db.flush()


def _system_row(cfg: ConfigSnapshot, opp: Opportunity, line_id: UUID, sr: int) -> OpportunityRevenueTerm:
    # Dated like the expected close; a legacy record without one uses its close date, else today.
    when = opp.expected_close_date or opp.actual_close_date or date.today()
    return OpportunityRevenueTerm(
        id=uuid4(), opportunity_id=opp.id, line_item_id=line_id, sr_no=sr, description=SYSTEM_DESCRIPTION,
        revenue_type_id=system_type_id(cfg), period_type=RevenuePeriod.QUARTER.value, revenue_date=cfg.quarter_of(when).end,
        amount=0, amount_usd=0, status=RevenueStatus.PROJECTED.value, remarks=None, system_generated=True, auto_sync=True,
    )


def revenue_status(cfg: ConfigSnapshot, opp: Opportunity) -> str:
    """Set by the stage, never entered (decision 2026-12-16): Confirmed once Closed Won (L0 / L0-X), else Projected."""
    won = cfg.stage(opp.sub_stage_id).funnel_code in (FunnelCode.L0.value, FunnelCode.L0X.value)
    return RevenueStatus.CONFIRMED.value if won else RevenueStatus.PROJECTED.value


async def _active_lines(db: AsyncSession, opp_id: UUID) -> dict[UUID, float]:
    return {i: float(v or 0) for i, v in (await db.execute(
        select(OpportunityLineItem.id, OpportunityLineItem.line_value)
        .where(OpportunityLineItem.opportunity_id == opp_id, OpportunityLineItem.status == LineStatus.ACTIVE.value)
        .order_by(OpportunityLineItem.line_number)
    )).tuples()}


def _reconciled(cfg: ConfigSnapshot, opp: Opportunity) -> bool:
    """Open and Closed Won records; Closed Lost revenue is locked history."""
    return cfg.stage(opp.sub_stage_id).stage_type != StageType.LOST.value


def _counted(rows: list[OpportunityRevenueTerm], active: dict[UUID, float]) -> list[OpportunityRevenueTerm]:
    """People's rows that count: rows of active lines (and any older All row) (a dropped line's schedule is history)."""
    return [r for r in rows if not r.system_generated and _live(r) and (r.line_item_id is None or r.line_item_id in active)]


def line_shares(total: float, lines: dict[UUID, float], own: dict[UUID, float]) -> dict[UUID, float]:
    """Splits `total` over the lines (id: value) by what each has left after its own rows (`own`), so a line's rows
    normally add up to its value. When nothing is left anywhere but the total isn't 0 (the opportunity value differs
    from its lines, as on some migrated deals): by line value, else onto the first line. The shares add up exactly."""
    weights = {i: max(v - own.get(i, 0.0), 0.0) for i, v in lines.items()}
    if not sum(weights.values()):
        weights = dict(lines)
    if not sum(weights.values()):
        weights = {i: float(n == 0) for n, i in enumerate(lines)}
    whole = sum(weights.values())
    shares = {i: _cents(total * w / whole) for i, w in weights.items()}
    largest = max(weights, key=weights.get)
    shares[largest] = _cents(shares[largest] + total - sum(shares.values()))
    return shares


async def _sync_system_rows(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> None:
    """Gives every active line its one system row, together holding value - people's counted rows (0 at least). An
    older All-lines system row is replaced; a dropped line's system row stays as history."""
    rows = await _revenue_rows(db, opp.id)
    status = revenue_status(cfg, opp)
    for row in rows:
        if _adjustable(row):  # Recognized revenue keeps its status
            row.status = status
    active = await _active_lines(db, opp.id)
    if not active:  # legacy data without lines: nothing to hang rows on, leave what is there
        await restate_revenue_usd(db, cfg, opp)
        return
    by_line: dict[UUID, OpportunityRevenueTerm] = {}
    for row in sorted((r for r in rows if r.system_generated), key=lambda r: r.sr_no):
        if row.line_item_id in active and row.line_item_id not in by_line:
            by_line[row.line_item_id] = row
        elif row.line_item_id is None or row.line_item_id in active:
            await db.delete(row)
    counted = _counted(rows, active)
    own: dict[UUID, float] = {}
    for r in counted:
        if r.line_item_id is not None:
            own[r.line_item_id] = own.get(r.line_item_id, 0.0) + float(r.amount)
    target = max(_cents(float(opp.estimated_value or 0) - sum(float(r.amount) for r in counted)), 0.0)
    sr = await _next_sr(db, OpportunityRevenueTerm, opp.id)
    follows = cfg.stage(opp.sub_stage_id).stage_type == StageType.OPEN.value and opp.expected_close_date is not None
    for line_id, share in line_shares(target, active, own).items():
        row = by_line.get(line_id)
        if row is None:
            row = _system_row(cfg, opp, line_id, sr)
            sr += 1
            db.add(row)
        row.amount, row.description, row.revenue_type_id = share, SYSTEM_DESCRIPTION, system_type_id(cfg)
        row.status, row.remarks, row.auto_sync = status, None, True
        if follows:
            row.revenue_date, row.period_type = _system_period(cfg, opp), RevenuePeriod.QUARTER.value
    await db.flush()
    await restate_revenue_usd(db, cfg, opp)


async def restate_revenue_usd(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> None:
    """Sets each revenue row's stored USD after its opportunity's revenue or lines changed: in the same proportion as
    its line (an All row: as the opportunity), and the system rows share what is left of the opportunity's USD value,
    so the rows add up to it as they do in the opportunity's currency."""
    lines = {i: (float(v or 0), float(u or 0)) for i, v, u in (await db.execute(
        select(OpportunityLineItem.id, OpportunityLineItem.line_value, OpportunityLineItem.line_value_usd)
        .where(OpportunityLineItem.opportunity_id == opp.id))).tuples()}
    header = (float(opp.estimated_value or 0), float(opp.estimated_value_usd or 0))

    def proportional(row: OpportunityRevenueTerm) -> float:
        value, in_usd = lines.get(row.line_item_id, header) if row.line_item_id else header
        return _cents(float(row.amount) * (in_usd / value if value else float(opp.exchange_rate)))

    rows = [r for r in await _revenue_rows(db, opp.id) if _live(r)]
    for row in rows:
        if not row.system_generated:
            row.amount_usd = proportional(row)
    counted = _counted(rows, await _active_lines(db, opp.id))
    # A dropped line's system row is history: restated like any row, outside the share-out.
    system = [r for r in rows if r.system_generated]
    for row in system:
        row.amount_usd = proportional(row)
    dropped = await dropped_line_ids(db, opp.id)
    live = [r for r in system if r.line_item_id in lines and r.line_item_id not in dropped]
    total = sum(float(r.amount) for r in live)
    if _reconciled(cfg, opp) and total:
        left = max(_cents(header[1] - sum(float(r.amount_usd) for r in counted)), 0.0)
        for row in live:
            row.amount_usd = _cents(left * float(row.amount) / total)
        largest = max(live, key=lambda r: float(r.amount))
        largest.amount_usd = _cents(float(largest.amount_usd) + left - sum(float(r.amount_usd) for r in live))
    await db.flush()


async def reconcile_revenue(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> None:
    """Brings the revenue rows back to the opportunity's value after its lines, value or stage changed (the value
    must already be recomputed). People's rows are left as entered unless they no longer fit: a line's own rows are
    scaled down to the line's value, then any All rows down to what the lines leave of the value. The system rows
    take up the rest (`_sync_system_rows`), so a new line or a higher value only raises it."""
    if not _reconciled(cfg, opp):
        await restate_revenue_usd(db, cfg, opp)
        return
    active = await _active_lines(db, opp.id)
    people = _counted(await _revenue_rows(db, opp.id), active)
    on_lines = 0.0
    for line_id, value in active.items():
        own = [r for r in people if r.line_item_id == line_id]
        await _scale_down(db, own, value)
        on_lines += sum(float(r.amount) for r in own)
    await _scale_down(db, [r for r in people if r.line_item_id is None], float(opp.estimated_value or 0) - on_lines)
    await _sync_system_rows(db, cfg, opp)


async def balance_revenue(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, edited: OpportunityRevenueTerm | None) -> None:
    """After a person added, edited or deleted a row (`edited`: the row they kept, None after a delete): their rows
    stay as entered and the system rows take up the difference. When their rows would exceed a line's value or the
    opportunity's value the change is refused (`REVENUE_EXCEEDS_LINE` / `REVENUE_EXCEEDS_VALUE`) and the caller's
    transaction rolls back."""
    if not _reconciled(cfg, opp):
        await restate_revenue_usd(db, cfg, opp)
        return
    active = await _active_lines(db, opp.id)
    people = _counted(await _revenue_rows(db, opp.id), active)
    if edited is not None and edited.line_item_id in active:
        line_value = active[edited.line_item_id]
        if _cents(sum(float(r.amount) for r in people if r.line_item_id == edited.line_item_id)) > _cents(line_value):
            raise unprocessable(
                f"The revenue of this line would exceed its value ({line_value:,.2f}): reduce another row of the line first.",
                "REVENUE_EXCEEDS_LINE")
    value = float(opp.estimated_value or 0)
    if _cents(sum(float(r.amount) for r in people)) > _cents(value):
        raise unprocessable(
            f"Revenue can't exceed the opportunity value ({value:,.2f} {opp.currency}): reduce another row first.",
            "REVENUE_EXCEEDS_VALUE")
    await _sync_system_rows(db, cfg, opp)


async def _next_sr(db: AsyncSession, model, opp_id: UUID) -> int:
    return int(await db.scalar(select(func.max(model.sr_no)).where(model.opportunity_id == opp_id)) or 0) + 1


async def add_revenue(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, item: RevenueIn) -> OpportunityRevenueTerm:
    await _check_revenue(db, cfg, opp, item, None)
    row = OpportunityRevenueTerm(
        id=uuid4(), opportunity_id=opp.id, line_item_id=item.line_item_id, sr_no=await _next_sr(db, OpportunityRevenueTerm, opp.id),
        description=item.description.strip(), revenue_type_id=item.revenue_type_id,
        revenue_date=item.revenue_date, amount=item.amount, amount_usd=usd.at_rate(item.amount, opp.exchange_rate),
        status=revenue_status(cfg, opp), remarks=(item.remarks or "").strip() or None,
    )
    db.add(row)
    await db.flush()
    return row


async def get_revenue(db: AsyncSession, opp: Opportunity, row_id: UUID) -> OpportunityRevenueTerm:
    row = await db.get(OpportunityRevenueTerm, row_id)
    if row is None or row.opportunity_id != opp.id:
        raise unprocessable("Unknown revenue row for this opportunity.")
    return row


async def update_revenue(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, row: OpportunityRevenueTerm,
                         item: RevenueIn) -> dict:
    await _check_revenue(db, cfg, opp, item, row)
    new = {
        "line_item_id": item.line_item_id, "description": item.description.strip(), "revenue_type_id": item.revenue_type_id,
        "revenue_date": item.revenue_date, "amount": item.amount,
        "remarks": (item.remarks or "").strip() or None,
    }
    delta = {k: [_plain(getattr(row, k)), _plain(v)] for k, v in new.items() if getattr(row, k) != v}
    for k, v in new.items():
        setattr(row, k, v)
    row.amount_usd = usd.at_rate(item.amount, opp.exchange_rate)  # settled by restate_revenue_usd
    await db.flush()
    return delta


def _plain(v):
    return v.isoformat() if isinstance(v, date) else str(v) if isinstance(v, UUID) else v


# --- Sale Items -----------------------------------------------------------------------------------------------------


async def sale_items_summary(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity) -> SaleItemsSummary:
    rows = list((await db.execute(
        select(OpportunitySaleItem).where(OpportunitySaleItem.opportunity_id == opp.id).order_by(OpportunitySaleItem.sr_no)
    )).scalars())
    numbers = await _line_numbers(db, opp.id)
    reason = won_sale_items_lock(cfg, opp) or sale_items_reason(cfg, opp)
    dropped = await dropped_line_ids(db, opp.id)
    return SaleItemsSummary(
        items=[SaleItemRead.model_validate(r).model_copy(update={
            "line_number": numbers.get(r.line_item_id) if r.line_item_id else None,
            "item_type": cfg.lookup_label(r.item_type_id),
        }) for r in rows],
        total=round(sum(float(r.value) for r in rows if r.line_item_id not in dropped), 2), estimated_value=float(opp.estimated_value or 0),
        open=reason is None, reason=reason,
    )


async def _check_sale_item(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, item: SaleItemIn,
                           existing: OpportunitySaleItem | None) -> None:
    if reason := sale_items_reason(cfg, opp):
        raise unprocessable(reason, "SALE_ITEMS_NOT_YET")
    await _check_line(db, opp.id, item.line_item_id)
    require_lookup(cfg, item.item_type_id, LookupCategory.SALES_ITEM_CATEGORY, "item type",
                   allow=existing.item_type_id if existing else None)


async def add_sale_item(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, item: SaleItemIn) -> OpportunitySaleItem:
    await _check_sale_item(db, cfg, opp, item, None)
    row = OpportunitySaleItem(
        id=uuid4(), opportunity_id=opp.id, sr_no=await _next_sr(db, OpportunitySaleItem, opp.id),
        **_sale_values(item),
    )
    db.add(row)
    await db.flush()
    return row


def _sale_values(item: SaleItemIn) -> dict:
    return {
        "line_item_id": item.line_item_id, "item_type_id": item.item_type_id, "quantity": item.quantity,
        "unit_price": item.unit_price, "value": item.value, "remarks": (item.remarks or "").strip() or None,
    }


async def get_sale_item(db: AsyncSession, opp: Opportunity, row_id: UUID) -> OpportunitySaleItem:
    row = await db.get(OpportunitySaleItem, row_id)
    if row is None or row.opportunity_id != opp.id:
        raise unprocessable("Unknown sale item for this opportunity.")
    return row


async def update_sale_item(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, row: OpportunitySaleItem,
                           item: SaleItemIn) -> dict:
    await _check_sale_item(db, cfg, opp, item, row)
    new = _sale_values(item)
    delta = {k: [_plain(getattr(row, k)), _plain(v)] for k, v in new.items() if getattr(row, k) != v}
    for k, v in new.items():
        setattr(row, k, v)
    await db.flush()
    return delta


async def move_with_lines(db: AsyncSession, line_ids: list[UUID], to_opp: UUID) -> None:
    """Split: revenue rows and sale items of the moved lines move with them."""
    if not line_ids:
        return
    for model in (OpportunityRevenueTerm, OpportunitySaleItem):
        for row in (await db.execute(select(model).where(model.line_item_id.in_(line_ids)))).scalars():
            row.opportunity_id = to_opp
    await db.flush()
