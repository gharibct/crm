"""Bookings of Closed Won opportunities under the two measures (decision 2026-12-11, docs/REQUIREMENTS.md
"Pipeline, forecast and performance: Sales and Revenue measures"). Replaces the L0 / L0-X financial-year split of
2026-12-03.

- **Sales**: the deal's whole value, booked once at its **actual close date**.
- **Revenue**: each revenue row (rows on dropped lines left out), booked at its **revenue date**. A won deal without
  revenue rows (legacy data) books its whole value at the actual close date, so it is never lost from the totals.

Funnel code of a booking: L0-X for a deal in the Closed Won - Extension stage. Under the revenue measure, with the
`l0x_mode` setting `later_year_and_extension`, revenue dated in a financial year after the close year is L0-X too;
everything else is L0.

Every screen that counts won value (Pipeline & Forecast, Sales Performance, Home, Sales targets, reports, the
Funnel & Performance Matrix, the Opportunities list's `booked_period` drill) uses `split` / `booked_condition`.
Deal counts and win rates stay on the actual close date: revenue in a later period is not a new win."""

from datetime import date, timedelta

from sqlalchemy import ColumnElement, and_, not_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import Opportunity, OpportunityLineItem, OpportunityRevenueTerm
from app.schemas.enums import FunnelCode, L0xMode, LineStatus, Measure, StageType
from app.services.reference import ConfigSnapshot, Period

L0, L0X = FunnelCode.L0.value, FunnelCode.L0X.value

# One booking: (date it counts on, USD amount, funnel code L0 / L0-X).
Booking = tuple[date, float, str]


def first_year_end(cfg: ConfigSnapshot, close: date) -> date | None:
    """Last day of the "first year": the financial year holding the close date. A close date outside every configured
    year: the day before the next configured year starts. None: no later year exists, so nothing is in a later year."""
    for fy in cfg.financial_years:
        if fy.start_date <= close <= fy.end_date:
            return fy.end_date
    later = [fy.start_date for fy in cfg.financial_years if fy.start_date > close]
    return min(later) - timedelta(days=1) if later else None


def later_year_is_l0x(cfg: ConfigSnapshot) -> bool:
    """The l0x_mode setting: does won revenue in a later financial year than the close count as L0-X?"""
    return (cfg.settings.l0x_mode or L0xMode.LATER_YEAR_AND_EXTENSION.value) == L0xMode.LATER_YEAR_AND_EXTENSION.value


def split(cfg: ConfigSnapshot, measure: Measure, close: date | None, value_usd: float,
          slices: list[tuple[date, float]] | tuple, close_code: str | None = None) -> tuple[Booking, ...]:
    """The deal's bookings under `measure` from its value and its revenue slices (date, USD; rows on dropped lines
    already left out). `close_code`: the stage's funnel code (L0, or L0-X for Closed Won - Extension)."""
    if close is None:
        return ()
    code = close_code or L0
    if measure == Measure.SALES or not slices:
        return ((close, value_usd, code),)
    end = first_year_end(cfg, close) if later_year_is_l0x(cfg) else None
    return tuple((d, v, L0X if code == L0X or (end is not None and d > end) else L0) for d, v in slices)


def in_window(bookings: tuple[Booking, ...], start: date, end: date) -> tuple[float, str | None]:
    """(amount booked in [start, end], its code). The code is L0-X when any part in the window is L0-X."""
    hits = [(v, c) for d, v, c in bookings if start <= d <= end]
    if not hits:
        return 0.0, None
    return sum(v for v, _ in hits), (L0X if any(c == L0X for _, c in hits) else hits[0][1])


def l0x_in_window(bookings: tuple[Booking, ...], start: date, end: date) -> float:
    """The L0-X part of what is booked in [start, end]: screens show L0 and L0-X apart (decision 2026-12-11)."""
    return sum(v for d, v, c in bookings if c == L0X and start <= d <= end)


def _live_term():
    term = OpportunityRevenueTerm
    return or_(term.line_item_id.is_(None), ~select(OpportunityLineItem.id).where(
        OpportunityLineItem.id == term.line_item_id, OpportunityLineItem.status == LineStatus.DROPPED.value).exists())


async def revenue_terms(db: AsyncSession, ids: list) -> dict:
    """{opportunity id: [(line id, revenue date, stored USD amount)]}, rows on dropped lines left out."""
    term = OpportunityRevenueTerm
    found: dict = {}
    for start in range(0, len(ids), 500):
        result = await db.execute(
            select(term.opportunity_id, term.line_item_id, term.revenue_date, term.amount_usd)
            .outerjoin(OpportunityLineItem, OpportunityLineItem.id == term.line_item_id)
            .where(term.opportunity_id.in_(ids[start:start + 500]),
                   or_(term.line_item_id.is_(None), OpportunityLineItem.status != LineStatus.DROPPED.value))
        )
        for opp_id, line_id, when, amount in result.tuples():
            found.setdefault(opp_id, []).append((line_id, when, float(amount or 0)))
    return found


def booked_condition(cfg: ConfigSnapshot, period: Period, measure: Measure) -> ColumnElement[bool]:
    """Closed deals that count in `period` under `measure`. Sales: closed in it. Revenue: lost ones closed in it; won
    ones with revenue dated in it, or closed in it without any revenue rows."""
    closed_in = Opportunity.actual_close_date.between(period.start, period.end)
    if measure == Measure.SALES:
        return closed_in
    term = OpportunityRevenueTerm
    live = select(term.id).where(term.opportunity_id == Opportunity.id, _live_term())
    won = Opportunity.sub_stage_id.in_(cfg.stage_ids(StageType.WON))
    return or_(
        and_(not_(won), closed_in),
        and_(won, live.where(term.revenue_date.between(period.start, period.end)).exists()),
        and_(won, closed_in, not_(live.exists())),
    )
