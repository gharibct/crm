"""Revenue planning (decision 2026-12-17, docs/REQUIREMENTS.md "Revenue planning"): automation of the Revenue tab.

- **Split revenue** (`replace_schedule`): the schedule of a line in one go (recurring rows split evenly, or the
  line's milestones; the rows are built on the screen, which sends one line; the API accepts several). It **replaces** the lines' projected rows;
  Recognized rows are booked and stay.
- **Revenue impact** (`compute_impact` / `apply_impact`): when the expected close date or a line's value changes, the
  rows people entered follow:
  - a new expected close date moves every projected row **dated after today** by the same number of whole months
    (month-ends stay month-ends);
  - a line's new value scales its projected rows by the same proportion, up or down (Recognized rows are fixed, so
    only the rest of the line scales: a line 60% scheduled stays 60% scheduled).
  On screen the user sees the proposal, may edit the new dates and amounts, and confirms (Apply) or cancels; the
  record change and the revenue commit together. The screens must send the confirmed rows (`422
  REVENUE_IMPACT_REQUIRED` otherwise) with the preview's stamp (`409 REVENUE_CHANGED` if the revenue moved
  meanwhile). Paths without a screen (the AI capture agents, PUT /line-items) apply the proposal as it is.
The hidden system rows still take up whatever people's rows leave (services/opportunity_delivery._sync_system_rows).
"""

import calendar
import hashlib
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import Opportunity, OpportunityLineItem, OpportunityRevenueTerm
from app.schemas.enums import LineStatus, RevenueStatus, StageType
from app.schemas.sales import (
    LineItemIn,
    RevenueAdjustIn,
    RevenueImpactLine,
    RevenueImpactRead,
    RevenueImpactRow,
    RevenuePlanIn,
)
from app.services import opportunity_delivery as delivery
from app.services.opportunity_lines import line_value_of
from app.services.reference import ConfigSnapshot, unprocessable

# --- Pure rules -------------------------------------------------------------------------------------------------------


def _cents(x: float) -> float:
    return round(float(x or 0), 2)


def month_end(d: date) -> date:
    return d.replace(day=calendar.monthrange(d.year, d.month)[1])


def add_months(d: date, months: int) -> date:
    """`d` moved by whole months. A month-end stays a month-end (Salesforce schedules are month-ends); another day is
    kept, or the last day of a shorter month."""
    index = d.year * 12 + d.month - 1 + months
    year, month = divmod(index, 12)
    last = calendar.monthrange(year, month + 1)[1]
    day = last if d == month_end(d) else min(d.day, last)
    return date(year, month + 1, day)


def months_between(old: date, new: date) -> int:
    """Whole calendar months from `old`'s month to `new`'s (15 Jun -> 2 Aug = 2)."""
    return (new.year - old.year) * 12 + new.month - old.month


def scale_amounts(amounts: list[float], target: float) -> list[float]:
    """`amounts` scaled in proportion so they add up to `target` exactly (in cents; the rounding cent goes on the
    largest). All zero: left as they are (nothing to scale by)."""
    have = sum(amounts)
    if not amounts or not have:
        return [_cents(a) for a in amounts]
    target = max(_cents(target), 0.0)
    out = [_cents(a * target / have) for a in amounts]
    largest = max(range(len(out)), key=lambda i: amounts[i])
    out[largest] = _cents(out[largest] + target - sum(out))
    return out


# --- Revenue impact ---------------------------------------------------------------------------------------------------


@dataclass
class Change:
    row: OpportunityRevenueTerm
    new_date: date
    new_amount: float


@dataclass
class Impact:
    stamp: str
    months: int
    changes: list[Change] = field(default_factory=list)
    context: list[OpportunityRevenueTerm] = field(default_factory=list)  # Recognized rows of the lines concerned
    lines: dict[UUID, tuple[float, float]] = field(default_factory=dict)  # line: (old, new value) of the lines concerned

    @property
    def editable_ids(self) -> set[UUID]:
        return {c.row.id for c in self.changes}


def _projected(row: OpportunityRevenueTerm) -> bool:
    return row.status != RevenueStatus.RECOGNIZED.value


async def _people_rows(db: AsyncSession, opp_id: UUID) -> list[OpportunityRevenueTerm]:
    return list((await db.execute(
        select(OpportunityRevenueTerm).where(
            OpportunityRevenueTerm.opportunity_id == opp_id, OpportunityRevenueTerm.system_generated.is_(False))
        .order_by(OpportunityRevenueTerm.revenue_date, OpportunityRevenueTerm.sr_no)
    )).scalars())


async def _active_lines(db: AsyncSession, opp_id: UUID) -> dict[UUID, OpportunityLineItem]:
    return {line.id: line for line in (await db.execute(
        select(OpportunityLineItem).where(
            OpportunityLineItem.opportunity_id == opp_id, OpportunityLineItem.status == LineStatus.ACTIVE.value)
        .order_by(OpportunityLineItem.line_number)
    )).scalars()}


def _stamp(opp: Opportunity, lines: dict[UUID, OpportunityLineItem], rows: list[OpportunityRevenueTerm]) -> str:
    """Fingerprint of what the preview was computed from: the rows, the lines' values and the expected close."""
    parts = [str(opp.expected_close_date)]
    parts += sorted(f"L{i}:{_cents(line.line_value)}" for i, line in lines.items())
    parts += sorted(f"R{r.id}:{r.line_item_id}:{r.revenue_date}:{_cents(r.amount)}:{r.status}" for r in rows)
    return hashlib.sha256("|".join(parts).encode()).hexdigest()[:24]


def new_line_values(items: list[LineItemIn] | None) -> dict[UUID, float] | None:
    """{kept line id: value as it would be saved}; None when the lines don't change."""
    if items is None:
        return None
    return {i.id: line_value_of(i) for i in items if i.id is not None}


async def compute_impact(
    db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, *, new_close: date | None,
    line_values: dict[UUID, float] | None, today: date | None = None,
) -> Impact:
    """What the change would do to the rows people entered, without changing anything. `line_values`: the kept lines'
    new values (lines left out are being removed, with their rows); None when the lines don't change."""
    today = today or date.today()
    lines = await _active_lines(db, opp.id)
    rows = await _people_rows(db, opp.id)
    impact = Impact(stamp=_stamp(opp, lines, rows), months=0)
    if cfg.stage(opp.sub_stage_id).stage_type == StageType.LOST.value:
        return impact  # lost revenue is locked history
    old_close = opp.expected_close_date
    if new_close and old_close and new_close != old_close:
        impact.months = months_between(old_close, new_close)
    kept = set(lines) if line_values is None else {i for i in line_values if i in lines}

    for line_id in kept:
        own = [r for r in rows if r.line_item_id == line_id]
        old_value = _cents(lines[line_id].line_value)
        new_value = _cents(line_values[line_id]) if line_values is not None else old_value
        movable = [r for r in own if _projected(r)]
        amounts = [float(r.amount) for r in movable]
        if new_value != old_value:
            fixed = sum(float(r.amount) for r in own if not _projected(r))
            room_before = old_value - fixed
            if room_before > 0:  # nothing projected can scale on a line its Recognized rows fill
                amounts = scale_amounts(amounts, sum(amounts) * max(new_value - fixed, 0.0) / room_before)
        changed = False
        for row, amount in zip(movable, amounts, strict=True):
            new_date = add_months(row.revenue_date, impact.months) if impact.months and row.revenue_date > today else row.revenue_date
            if new_date != row.revenue_date or _cents(amount) != _cents(row.amount):
                impact.changes.append(Change(row, new_date, _cents(amount)))
                changed = True
        if changed:
            impact.lines[line_id] = (old_value, new_value)
            impact.context += [r for r in own if not _projected(r)]
    return impact


async def impact_read(db: AsyncSession, cfg: ConfigSnapshot, impact: Impact, opp: Opportunity) -> RevenueImpactRead:
    lines = await _active_lines(db, opp.id)
    listed = impact.editable_ids | {r.id for r in impact.context}
    rows = await _people_rows(db, opp.id)

    def row(r: OpportunityRevenueTerm, new_date: date, new_amount: float, editable: bool) -> RevenueImpactRow:
        return RevenueImpactRow(
            id=r.id, line_item_id=r.line_item_id, line_number=lines[r.line_item_id].line_number, description=r.description,
            revenue_type=cfg.lookup_label(r.revenue_type_id), status=r.status, editable=editable,
            old_date=r.revenue_date, new_date=new_date, old_amount=_cents(r.amount), new_amount=new_amount,
        )

    out = [row(c.row, c.new_date, c.new_amount, True) for c in impact.changes]
    out += [row(r, r.revenue_date, _cents(r.amount), False) for r in impact.context]
    out.sort(key=lambda x: (x.line_number, x.old_date))
    return RevenueImpactRead(
        stamp=impact.stamp, months=impact.months, rows=out,
        lines=[RevenueImpactLine(
            line_item_id=i, line_number=lines[i].line_number, description=lines[i].description, old_value=old, new_value=new,
            other_total=_cents(sum(float(r.amount) for r in rows if r.line_item_id == i and r.id not in listed)),
        ) for i, (old, new) in sorted(impact.lines.items(), key=lambda kv: lines[kv[0]].line_number)],
    )


def apply_impact(impact: Impact, confirmed: list[RevenueAdjustIn] | None, stamp: str | None, *, require: bool) -> list:
    """Applies the change to the rows: as the user confirmed them, or (no screen, `require` False) as proposed.
    Returns the audit entries. Call it before `reconcile_revenue`, which then balances the hidden rows."""
    if not impact.changes:
        return []
    if confirmed is None:
        if require:
            raise unprocessable("This change moves the revenue schedule: review it and confirm.", "REVENUE_IMPACT_REQUIRED")
        confirmed = []
    elif stamp != impact.stamp:
        raise HTTPException(status.HTTP_409_CONFLICT, {
            "code": "REVENUE_CHANGED", "message": "The revenue changed since it was shown: review it again."})
    by_id = {c.id: c for c in confirmed}
    unknown = set(by_id) - impact.editable_ids
    if unknown:
        raise unprocessable("Only the revenue rows this change moves can be adjusted here.")
    audit = []
    for change in impact.changes:
        row, chosen = change.row, by_id.get(change.row.id)
        new_date = chosen.revenue_date if chosen else change.new_date
        new_amount = _cents(chosen.amount) if chosen else change.new_amount
        audit.append({"revenue": row.description, "date": [row.revenue_date.isoformat(), new_date.isoformat()],
                      "amount": [_cents(row.amount), new_amount]})
        row.revenue_date, row.amount = new_date, new_amount
    return audit


async def check_line_totals(db: AsyncSession, opp: Opportunity, line_ids: set[UUID] | None = None) -> None:
    """A line's rows never exceed its value (`422 REVENUE_EXCEEDS_LINE`, naming the line)."""
    lines = await _active_lines(db, opp.id)
    rows = await _people_rows(db, opp.id)
    for line_id, line in lines.items():
        if line_ids is not None and line_id not in line_ids:
            continue
        total = _cents(sum(float(r.amount) for r in rows if r.line_item_id == line_id))
        if total > _cents(line.line_value):
            raise unprocessable(
                f"Line {line.line_number}'s revenue ({total:,.2f}) would exceed its value ({float(line.line_value):,.2f}).",
                "REVENUE_EXCEEDS_LINE", line_number=line.line_number)


# --- Split revenue ----------------------------------------------------------------------------------------------------


async def replace_schedule(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, plan: RevenuePlanIn) -> dict:
    """Replaces the projected rows of the chosen lines with `plan.rows`; Recognized rows stay. A split must schedule the
    whole line (user, 2026-12-17): its rows add up to the line's value less its Recognized rows (`422
    REVENUE_SPLIT_UNEQUAL`, naming the line). The caller balances the hidden rows (`delivery.balance_revenue`). Returns
    the audit details."""
    lines = await _active_lines(db, opp.id)
    chosen = set(plan.line_item_ids)
    for line_id in chosen:
        if line_id not in lines:
            raise unprocessable("Choose active lines of this opportunity.")
    if any(r.line_item_id not in chosen for r in plan.rows):
        raise unprocessable("Every row must be on one of the chosen lines.")
    existing = await _people_rows(db, opp.id)
    for line_id in chosen:
        line = lines[line_id]
        booked = sum(float(r.amount) for r in existing if r.line_item_id == line_id and not _projected(r))
        room = max(_cents(float(line.line_value) - booked), 0.0)
        split = _cents(sum(r.amount for r in plan.rows if r.line_item_id == line_id))
        if abs(split - room) >= 0.005:
            raise unprocessable(
                f"Line {line.line_number}'s split ({split:,.2f}) must equal what the line can schedule ({room:,.2f}).",
                "REVENUE_SPLIT_UNEQUAL", line_number=line.line_number)
    removed = [r for r in existing if r.line_item_id in chosen and _projected(r)]
    for r in removed:
        await db.delete(r)
    await db.flush()
    for item in plan.rows:
        await delivery.add_revenue(db, cfg, opp, item)
    await check_line_totals(db, opp, chosen)
    return {
        "lines": sorted(lines[i].line_number for i in chosen), "removed": len(removed), "added": len(plan.rows),
        "total": _cents(sum(r.amount for r in plan.rows)),
    }
