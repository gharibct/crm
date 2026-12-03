"""Bookings of Closed Won opportunities split by financial year (decision 2026-12-03, docs/REQUIREMENTS.md "Bookings:
L0 and L0-X").

A won deal whose revenue runs over two or more financial years is booked in parts:
- **L0**: the revenue of the financial year in which it was closed (any earlier-dated revenue too), booked at the
  **actual close date**, as all bookings were before;
- **L0-X**: each later financial year's revenue, booked at its **revenue date**, in that year and quarter.
The parts add up to the deal's value: L0 = value - L0-X. A deal without revenue in later years is all L0.

Every screen that counts won value (Pipeline & Forecast, Sales Performance, Home, Sales targets, reports, the
Funnel & Performance Matrix, the Opportunities list's `booked_period` drill) uses `split` / `booked_condition`.
Deal counts and win rates stay on the actual close date: an L0-X year is not a new win."""

from datetime import date, timedelta

from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import Opportunity, OpportunityLineItem, OpportunityRevenueTerm
from app.schemas.enums import FunnelCode, LineStatus, StageType
from app.services.reference import ConfigSnapshot, Period

L0, L0X = FunnelCode.L0.value, FunnelCode.L0X.value

# One booking: (date it counts on, USD amount, funnel code L0 / L0-X).
Booking = tuple[date, float, str]


def first_year_end(cfg: ConfigSnapshot, close: date) -> date | None:
    """Last day of the "first year": the financial year holding the close date. A close date outside every configured
    year: the day before the next configured year starts. None: no later year exists, so nothing is L0-X."""
    for fy in cfg.financial_years:
        if fy.start_date <= close <= fy.end_date:
            return fy.end_date
    later = [fy.start_date for fy in cfg.financial_years if fy.start_date > close]
    return min(later) - timedelta(days=1) if later else None


def split(cfg: ConfigSnapshot, close: date | None, value_usd: float, slices: list[tuple[date, float]] | tuple,
          close_code: str | None = None) -> tuple[Booking, ...]:
    """The deal's bookings from its value and its revenue slices (date, USD; rows on dropped lines already left out).
    `close_code`: the funnel code of the close-year part (L0, or L0-X for a deal in the Closed Won - Extension
    sub-stage, which behaves like Closed Won)."""
    if close is None:
        return ()
    end = first_year_end(cfg, close)
    later = [(d, v) for d, v in slices if end is not None and d > end]
    first = max(value_usd - sum(v for _, v in later), 0.0)
    return ((close, first, close_code or L0), *((d, v, L0X) for d, v in later))


def in_window(bookings: tuple[Booking, ...], start: date, end: date) -> tuple[float, str | None]:
    """(amount booked in [start, end], its code). A window inside one financial year holds L0 or L0-X, never both."""
    hits = [(v, c) for d, v, c in bookings if start <= d <= end]
    return sum(v for v, _ in hits), (hits[0][1] if hits else None)


def _live_term():
    term = OpportunityRevenueTerm
    return or_(term.line_item_id.is_(None), ~select(OpportunityLineItem.id).where(
        OpportunityLineItem.id == term.line_item_id, OpportunityLineItem.status == LineStatus.DROPPED.value).exists())


async def revenue_terms(db: AsyncSession, ids: list) -> dict:
    """{opportunity id: [(line id, revenue date, amount in the deal's currency)]}, rows on dropped lines left out."""
    term = OpportunityRevenueTerm
    found: dict = {}
    for start in range(0, len(ids), 500):
        result = await db.execute(
            select(term.opportunity_id, term.line_item_id, term.revenue_date, term.amount)
            .outerjoin(OpportunityLineItem, OpportunityLineItem.id == term.line_item_id)
            .where(term.opportunity_id.in_(ids[start:start + 500]),
                   or_(term.line_item_id.is_(None), OpportunityLineItem.status != LineStatus.DROPPED.value))
        )
        for opp_id, line_id, when, amount in result.tuples():
            found.setdefault(opp_id, []).append((line_id, when, float(amount or 0)))
    return found


def booked_condition(cfg: ConfigSnapshot, period: Period) -> ColumnElement[bool]:
    """Won (or lost) deals that count in `period` (inside one financial year): closed in it, or Closed Won in an
    earlier financial year with revenue dated in it (L0-X)."""
    fy_start = next((fy.start_date for fy in cfg.financial_years if fy.start_date <= period.start <= fy.end_date), period.start)
    term = OpportunityRevenueTerm
    later_revenue = select(term.id).where(
        term.opportunity_id == Opportunity.id, _live_term(), term.revenue_date.between(period.start, period.end)
    ).exists()
    return or_(
        Opportunity.actual_close_date.between(period.start, period.end),
        and_(Opportunity.sub_stage_id.in_(cfg.stage_ids(StageType.WON)), Opportunity.actual_close_date < fy_start, later_revenue),
    )
