"""The one place that calculates pipeline, forecast, bookings and performance, used
by both dashboards and the predefined reports so every screen shows the same
numbers (docs/REQUIREMENTS.md, Pipeline / Forecast / Performance).

- Pipeline: open Opportunities (not Closed Won / Lost), not on hold; leads never count.
  Counted from their revenue rows (decision 2026-12-02; was the estimated value at the expected close date): a
  period holds the revenue dated in it (USD); weighted = that revenue x probability / 100. Every new opportunity
  gets a system revenue row (services/opportunity_delivery.add_system_revenue); a deal without revenue rows is
  "Not scheduled" and counts its estimated value only where the window covers no date.
- Forecast: pipeline revenue bucketed by the fiscal quarter of its revenue date.
- Measures (decision 2026-12-11, DashFilters.measure, services/bookings.py): sales = the whole opportunity value,
  won at the Actual Close Date and open at the Expected Close Date; revenue = the revenue rows at their revenue
  dates (open and won alike). Customer Order values are never added. Won / lost counts and win rates stay on the
  Actual Close Date. Targets are read of the measure's type.
- Attribution: Salesperson = owner; a reporting manager's branch = the owner is them or one of their reportees.
- Targets (decision 2026-11-04, resolve_target): the target defined for exactly the selected
  filter combination, else the targets underneath it rolled up (manager = their branch's
  salesperson targets, geography = its regions, no filter = company for whoever sees a whole
  organization, else the people in the caller's reporting branch). Overlapping dimensions are never added together.
- Pace: expected by today = sum of each quarter's target x share of that quarter elapsed.
- Forecast category (Pipeline & Forecast dashboard): Commit = funnel L1, Best case = L2,
  Pipeline = L3. Quarter forecast = Closed Won in the quarter + Commit expected to close in it.
- Needs attention (opportunities.attention_flags): no next step, expected close date passed, more
  than STALE_STAGE_DAYS in the stage, or open more than LONG_OPEN_DAYS.
- Everything is computed over the caller's scope."""

from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from uuid import UUID

from fastapi import Query
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope
from app.models.accounts import Account
from app.models.lead import Lead, LeadHistory
from app.models.opportunity import Opportunity, OpportunityHistory, OpportunityLineItem, OpportunityRevenueTerm
from app.models.access import SalesOrganization
from app.models.users import User
from app.models.target import Target
from app.schemas.analytics import (
    AttainmentRow,
    Bucket,
    ClosedRow,
    DealRow,
    ForecastSummary,
    Kpi,
    PerformanceDashboard,
    PeriodBucket,
    PipelineDashboard,
    PipelineView,
    QuarterForecast,
)
from app.schemas.common import Page
from app.schemas.enums import (
    AgeingBucket,
    ClosedOutcome,
    ClosedSort,
    CloseScope,
    ForecastCategory,
    FunnelCode,
    LeadStatus,
    LineStatus,
    MainStatus,
    Measure,
    OpportunityState,
    PipelineSort,
    StageType,
)
from app.services import bookings as booking_svc
from app.services import leads as lead_svc
from app.services.access import branches, manager_names
from app.services import opportunities as si_svc
from app.services import opportunity_lines as opp_lines
from app.services import sales_common as common
from app.services.reference import REPORTING_CURRENCY, ConfigSnapshot, Period, fy_quarters, unprocessable, user_names


@dataclass
class DashFilters:
    """Common filters of both dashboards and every report."""

    fy_id: UUID | None = None
    quarter: int | None = None
    owner_id: UUID | None = None
    manager_id: UUID | None = None  # owner in this user's reporting branch
    geography_id: UUID | None = None
    region_id: UUID | None = None
    classifications: dict[UUID, UUID] = field(default_factory=dict)
    # Pipeline dashboard only: narrows the open pipeline (never bookings) to these forecast categories.
    categories: frozenset[ForecastCategory] = frozenset()
    # Pipeline dashboard only: Older / Not set / All dates instead of the year's (or quarter's) close dates.
    close: CloseScope | None = None
    # Sales (whole value at the close date) or Revenue (revenue rows at their dates), decision 2026-12-11. Fixed by
    # the page (Sales Analysis / Revenue Analysis); also picks the target type.
    measure: Measure = Measure.REVENUE
    # Ask CRMpulse only ("pipeline for Acme", docs/AI_ASSISTANT.md S2): one account's deals. The dashboards and reports
    # never set it.
    account_id: UUID | None = None

    def opportunity_filters(self, **extra) -> si_svc.OpportunityFilters:
        return si_svc.OpportunityFilters(
            owner_id=self.owner_id, manager_id=self.manager_id, geography_id=self.geography_id,
            region_id=self.region_id, classifications=dict(self.classifications), account_id=self.account_id, **extra,
        )

    def drill(self, **extra) -> dict[str, str]:
        """Opportunity-list query string params reproducing these filters."""
        out = {k: str(v) for k, v in (
            ("owner_id", self.owner_id), ("manager_id", self.manager_id),
            ("geography_id", self.geography_id), ("region_id", self.region_id),
        ) if v}
        if self.classifications:
            out["cls"] = ",".join(f"{k}:{v}" for k, v in self.classifications.items())
        # The opportunity list filters by one funnel code; several categories can't be reproduced there.
        if len(self.categories) == 1:
            out["funnel_code"] = _FUNNEL_BY_CATEGORY[next(iter(self.categories))]
        if "booked_period" in extra:
            out["measure"] = self.measure.value
        out.update({k: str(v) for k, v in extra.items() if v is not None})
        return out

    def open_period_drill(self, key: str) -> dict[str, str]:
        """Opportunity-list params for open deals counting in a period: a revenue row dated in it (revenue), or the
        expected close date in it (sales). `key` may be 'before:<fy id>'."""
        return {"revenue_period" if self.measure == Measure.REVENUE else "expected_period": key}

    def unscheduled_drill(self) -> dict[str, str]:
        """Open deals the measure can't date: no revenue rows (revenue), no expected close date (sales)."""
        return {"not_scheduled" if self.measure == Measure.REVENUE else "no_close_date": "true"}

    def snapshot(self) -> "DashFilters":
        """No filters, same measure (the Pipeline header snapshot)."""
        return DashFilters(measure=self.measure)


def dash_filter_params(
    fy_id: UUID | None = Query(default=None, description="Financial year (default: current)."),
    quarter: int | None = Query(default=None, ge=1, le=4),
    owner_id: UUID | None = Query(default=None),
    manager_id: UUID | None = Query(default=None, description="Owned by this user or any of their reportees."),
    geography_id: UUID | None = Query(default=None),
    region_id: UUID | None = Query(default=None),
    cls: list[str] | None = Query(default=None, description="Repeatable '<classification id>:<value id>'."),
    close: CloseScope | None = Query(
        default=None, description="Pipeline: 'older', 'none' or 'all' expected close dates instead of the year / quarter."
    ),
    measure: Measure = Query(default=Measure.REVENUE, description="sales: whole value at close dates; revenue: revenue rows."),
) -> DashFilters:
    chosen: dict[UUID, UUID] = {}
    for item in cls or []:
        try:
            cls_id, _, value_id = item.partition(":")
            chosen[UUID(cls_id)] = UUID(value_id)
        except ValueError as exc:
            raise unprocessable("cls must be '<classification id>:<value id>'") from exc
    return DashFilters(fy_id=fy_id, quarter=quarter, owner_id=owner_id, manager_id=manager_id,
                       geography_id=geography_id, region_id=region_id, classifications=chosen, close=close,
                       measure=measure)


def resolve_period(cfg: ConfigSnapshot, f: DashFilters) -> tuple[Period, list[Period]]:
    """(selected period, the FY's quarters). Defaults to the current FY."""
    fy = cfg.fy(f.fy_id) if f.fy_id else cfg.current_fy
    if fy is None:
        raise unprocessable("Configure a financial year first.", "NO_FINANCIAL_YEAR")
    quarters = fy_quarters(fy)
    if f.quarter:
        return quarters[f.quarter - 1], quarters
    return Period(key=str(fy.id), label=fy.label, start=fy.start_date, end=fy.end_date), quarters


@dataclass
class Row:
    si: Opportunity
    value: float  # USD
    weighted: float  # USD (open records)
    stage_name: str
    stage_type: str
    funnel: str | None
    days: int
    stage_color: str | None = None
    # Open rows (pipeline_rows): where the deal's value falls, as (date, USD amount). Revenue measure: its revenue
    # rows, narrowed by a line-level classification filter; sales measure: its whole value at the expected close
    # date. `scheduled` = it has such a date at all (else it is "Not scheduled").
    slices: tuple[tuple[date, float], ...] = ()
    scheduled: bool = False
    # Won rows (attach_bookings): (booked on, USD, L0 / L0-X) under the measure, see services/bookings.py.
    bookings: tuple[tuple[date, float, str], ...] = ()
    # False on a won row narrowed to revenue outside its close period (booked_in): it adds value but is not a new win.
    new_win: bool = True
    # Won rows narrowed by booked_in: the L0-X part of `value` (screens show L0 and L0-X apart, decision 2026-12-11).
    l0x: float = 0.0

    @property
    def category(self) -> ForecastCategory:
        return forecast_category(self.funnel)

    def in_window(self, covers: Callable[[date | None], bool]) -> "Row | None":
        """This open deal narrowed to its revenue in a window (value = the revenue dated in it, weighted pro rata), or
        None when none falls in it. A Not scheduled deal is in a window only when it covers "no date", at full value."""
        if not self.scheduled:
            return self if covers(None) else None
        hits = [v for d, v in self.slices if covers(d)]
        if not hits:
            return None
        value = sum(hits)
        return replace(self, value=value, weighted=value * self.si.probability / 100)

    def booked_in(self, period: Period) -> "Row | None":
        """This closed deal as it counts in `period`: a won deal narrowed to its bookings there (value = what the
        measure books in it, `funnel` = its code), a lost deal when it closed there; else None."""
        if self.stage_type != StageType.WON.value:
            return self if in_period(self.si.actual_close_date, period) else None
        value, code = booking_svc.in_window(self.bookings, period.start, period.end)
        if code is None:
            return None
        return replace(self, value=value, weighted=value, funnel=code, new_win=self.closed_in(period),
                       l0x=booking_svc.l0x_in_window(self.bookings, period.start, period.end))

    def closed_in(self, period: Period) -> bool:
        """Closed (won or lost) in the period: what deal counts and win rates use."""
        return in_period(self.si.actual_close_date, period)

    def overdue_days(self, today: date) -> int | None:
        close = self.si.expected_close_date
        return (today - close).days if close is not None and close < today else None

    def needs_attention(self, today: date) -> bool:
        return bool(si_svc.attention_flags(self.si, today))


# More days than this in one stage flags an open Opportunity as needing attention; the
# opportunity list's "Need attention" filter uses the same constant.
STALE_STAGE_DAYS = si_svc.STALE_STAGE_DAYS

_CATEGORY_BY_FUNNEL = {FunnelCode.L1.value: ForecastCategory.COMMIT, FunnelCode.L2.value: ForecastCategory.BEST_CASE}


_FUNNEL_BY_CATEGORY = {ForecastCategory.COMMIT: FunnelCode.L1.value, ForecastCategory.BEST_CASE: FunnelCode.L2.value,
                       ForecastCategory.PIPELINE: FunnelCode.L3.value}


def forecast_category(funnel_code: str | None) -> ForecastCategory:
    return _CATEGORY_BY_FUNNEL.get(funnel_code or "", ForecastCategory.PIPELINE)


def to_rows(cfg: ConfigSnapshot, opportunities) -> list[Row]:
    today = date.today()
    out = []
    for si in opportunities:
        stage = cfg.stage(si.sub_stage_id)
        value = float(si.estimated_value_usd or 0)
        out.append(Row(si=si, value=value, weighted=value * si.probability / 100, stage_name=stage.name,
                       stage_type=stage.stage_type, funnel=stage.funnel_code, days=max((today - si.stage_effective_date).days, 0),
                       stage_color=stage.color))
    return out


async def fetch(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters, **extra) -> list[Row]:
    """The filtered opportunities as rows. Filtered by a line-level classification (SBU / Service Offering /
    Product, decision 2026-11-27), each row's value is narrowed to the matching lines' share."""
    conditions = si_svc.scoped_conditions(cfg, scope, f.opportunity_filters(**extra))
    rows = to_rows(cfg, (await db.execute(select(Opportunity).where(*conditions))).scalars())
    fractions = await opp_lines.matching_fractions(db, cfg, [r.si.id for r in rows], f.classifications)
    if fractions is None:
        return rows
    return [replace(r, value=r.value * fractions[r.si.id], weighted=r.weighted * fractions[r.si.id]) for r in rows]


async def fetch_closed(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters,
                       state: OpportunityState = OpportunityState.CLOSED) -> list[Row]:
    """Closed (or only won) deals in the filters, won ones with their bookings under the measure attached."""
    return await attach_bookings(db, cfg, await fetch(db, cfg, scope, f, state=state), f)


async def attach_bookings(db: AsyncSession, cfg: ConfigSnapshot, rows: list[Row], f: DashFilters) -> list[Row]:
    """Each won row's bookings under the measure (services/bookings.split); other rows are returned as they are."""
    won = [r for r in rows if r.stage_type == StageType.WON.value]
    if f.measure == Measure.SALES:
        slices: dict = {r.si.id: () for r in won}
    else:
        slices = {r.si.id: r.slices for r in await attach_revenue(db, cfg, won, f)}
    return [
        replace(r, bookings=booking_svc.split(cfg, f.measure, r.si.actual_close_date, r.value, list(slices[r.si.id]), r.funnel))
        if r.si.id in slices else r
        for r in rows
    ]


def booked(rows: list[Row], period: Period) -> list[Row]:
    """The closed deals as they count in the period (Row.booked_in)."""
    return [b for r in rows if (b := r.booked_in(period)) is not None]


async def pipeline_rows(db, cfg, scope, f: DashFilters) -> list[Row]:
    """Open deals in the filters with their dated value attached (window them with `windowed`): the revenue schedule
    (revenue measure) or the whole value at the expected close date (sales measure)."""
    rows = await fetch(db, cfg, scope, f, state=OpportunityState.ACTIVE)
    rows = [r for r in rows if r.category in f.categories] if f.categories else rows
    return await attach_open(db, cfg, rows, f)


async def attach_open(db: AsyncSession, cfg: ConfigSnapshot, rows: list[Row], f: DashFilters) -> list[Row]:
    """Open rows dated under the measure: the whole value at the expected close date (sales), or the revenue rows
    (revenue, attach_revenue)."""
    if f.measure == Measure.SALES:
        return [replace(r, slices=((r.si.expected_close_date, r.value),) if r.si.expected_close_date else (),
                        scheduled=r.si.expected_close_date is not None) for r in rows]
    return await attach_revenue(db, cfg, rows, f)


async def attach_revenue(db: AsyncSession, cfg: ConfigSnapshot, rows: list[Row], f: DashFilters) -> list[Row]:
    """Each row's revenue rows as USD slices. Rows on a dropped line don't count. Under a line-level classification
    filter a row on one line counts only when that line matches, and an All row takes the opportunity's share."""
    if not rows:
        return rows
    ids = [r.si.id for r in rows]
    matched = await opp_lines.matching_lines(db, cfg, ids, f.classifications)
    found = await booking_svc.revenue_terms(db, ids)
    out = []
    for r in rows:
        terms = found.get(r.si.id, [])
        slices = []
        for line_id, when, amount in terms:
            share = 1.0
            if matched:
                fractions, hit = matched
                share = (1.0 if line_id in hit else 0.0) if line_id else fractions.get(r.si.id, 0.0)
            if share > 0:
                slices.append((when, amount * share))
        out.append(replace(r, slices=tuple(slices), scheduled=bool(terms)))
    return out


def windowed(rows: list[Row], covers: Callable[[date | None], bool]) -> list[Row]:
    """The open deals with revenue in the window, each valued at that revenue (Row.in_window)."""
    return [w for r in rows if (w := r.in_window(covers)) is not None]


def in_period(d: date | None, p: Period) -> bool:
    return d is not None and p.start <= d <= p.end


@dataclass
class CloseWindow:
    """The revenue dates the Pipeline dashboard's open deals cover (decision 2026-11-24: everything below the filter
    row follows it; revenue dates instead of expected close dates since 2026-12-02): the selected quarter, else the
    financial year; or Older / Not scheduled / All dates. `covers(None)` = a deal without revenue rows."""

    covers: Callable[[date | None], bool]
    label: str  # after "Open opportunities": "with revenue in FY 2026-27", "not scheduled", ...
    drill: dict[str, str]  # the same records in the Opportunities list


def close_window(cfg: ConfigSnapshot, f: DashFilters) -> CloseWindow:
    period, _ = resolve_period(cfg, f)  # also fails cleanly when no financial year is configured
    sales = f.measure == Measure.SALES
    match f.close:
        case CloseScope.ALL:
            return CloseWindow(lambda d: True, "with any close date" if sales else "with any revenue date", {})
        case CloseScope.NOT_SET:
            return CloseWindow(lambda d: d is None, "without an expected close date" if sales
                               else "not scheduled (no revenue rows)", f.unscheduled_drill())
        case CloseScope.OLDER:
            # Every configured year has its own entry in the list, so Older starts where the earliest one does.
            oldest = min(cfg.financial_years, key=lambda y: y.start_date)
            return CloseWindow(lambda d: d is not None and d < oldest.start_date,
                               f"{'closing' if sales else 'with revenue'} before {oldest.label}",
                               f.open_period_drill(f"before:{oldest.id}"))
    return CloseWindow(lambda d: in_period(d, period), f"{'closing' if sales else 'with revenue'} in {period.label}",
                       f.open_period_drill(period.key))


async def closed_rows(db, cfg, scope, f: DashFilters, period: Period) -> list[Row]:
    """Closed deals as they count in the period: lost ones closed in it, won ones with an L0 / L0-X booking in it
    (valued at that booking)."""
    return booked(await fetch_closed(db, cfg, scope, f), period)


def _sum(rows: list[Row], weighted: bool = False) -> float:
    return sum(r.weighted if weighted else r.value for r in rows)


def _l0x(rows: list[Row]) -> float:
    """The L0-X part of booked won rows (Row.booked_in); L0 = _sum - _l0x."""
    return sum(r.l0x for r in rows)


async def deal_rows(db: AsyncSession, cfg: ConfigSnapshot, rows: list[Row]) -> list[DealRow]:
    today = date.today()
    names = await user_names(db, [r.si.owner_id for r in rows])
    managers = await manager_names(db, {r.si.owner_id for r in rows})
    accounts = dict((await db.execute(select(Account.id, Account.name).where(
        Account.id.in_({r.si.account_id for r in rows})
    ))).tuples().all()) if rows else {}
    return [
        DealRow(id=r.si.id, code=r.si.code, legacy_code=r.si.legacy_code, name=r.si.name, account_name=accounts.get(r.si.account_id, ""),
                owner_name=names.get(r.si.owner_id, ""), manager_name=managers.get(r.si.owner_id, ""),
                sub_stage_name=r.stage_name, funnel_code=r.funnel, value=r.value, probability=r.si.probability,
                weighted=r.weighted, expected_close_date=r.si.expected_close_date.isoformat() if r.si.expected_close_date else None,
                days_in_stage=r.days, stage_color=r.stage_color, forecast_category=r.category.value,
                overdue_days=r.overdue_days(today), days_open=si_svc.days_open(r.si, today),
                attention_flags=si_svc.attention_flags(r.si, today))
        for r in rows
    ]


def ageing_buckets(rows: list[Row], f: DashFilters, period_drill: dict[str, str] | None = None) -> list[Bucket]:
    out = []
    labels = {AgeingBucket.D0_30: "0–30 days", AgeingBucket.D31_60: "31–60 days", AgeingBucket.D61_90: "61–90 days",
              AgeingBucket.D90_PLUS: "Over 90 days"}
    for bucket, label in labels.items():
        hits = [r for r in rows if common.ageing_bucket(r.days) == bucket]
        out.append(Bucket(key=bucket.value, label=label, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                          drill=f.drill(state="active", ageing=bucket.value,
                                        **(period_drill or {}))))
    return out


def funnel_buckets(
    cfg: ConfigSnapshot, rows: list[Row], f: DashFilters, period_drill: dict[str, str] | None = None
) -> tuple[list[Bucket], list[Bucket]]:
    extra = period_drill or {}
    stages = [s for s in cfg.stages_of(MainStatus.OPPORTUNITY) if s.stage_type == StageType.OPEN.value]
    by_stage = []
    for s in stages:
        hits = [r for r in rows if r.si.sub_stage_id == s.id]
        if not s.is_active and not hits:
            continue
        by_stage.append(Bucket(key=str(s.id), label=s.name, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                               color=s.color, probability=s.probability, funnel_code=s.funnel_code,
                               drill=f.drill(state="active", sub_stage_id=s.id, **extra)))
    by_code = []
    for code in (FunnelCode.L3, FunnelCode.L2, FunnelCode.L1):
        hits = [r for r in rows if r.funnel == code.value]
        by_code.append(Bucket(key=code.value, label=code.value, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                              drill=f.drill(state="active", funnel_code=code.value, **extra)))
    return by_stage, by_code


def category_buckets(rows: list[Row], f: DashFilters, period_drill: dict[str, str]) -> list[Bucket]:
    """Pipeline mix: Commit (L1), Best case (L2), Pipeline (L3 and any stage without a funnel code)."""
    out = []
    for cat in (ForecastCategory.COMMIT, ForecastCategory.BEST_CASE, ForecastCategory.PIPELINE):
        hits = [r for r in rows if r.category == cat]
        code = _FUNNEL_BY_CATEGORY[cat]
        out.append(Bucket(key=cat.value, label=cat.value, funnel_code=code, count=len(hits), value=_sum(hits),
                          weighted=_sum(hits, True), drill=_list_drill(f, period_drill, funnel_code=code)))
    return out


def geography_buckets(cfg: ConfigSnapshot, rows: list[Row], f: DashFilters, period_drill: dict[str, str]) -> list[Bucket]:
    """Open value by the geography stored on the opportunity; every active geography is listed, largest first."""
    out = []
    for g in cfg.geographies.values():
        hits = [r for r in rows if r.si.geography_id == g.id]
        if not g.is_active and not hits:
            continue
        out.append(Bucket(key=str(g.id), label=g.name, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                          drill=_list_drill(f, period_drill, geography_id=g.id)))
    unset = [r for r in rows if r.si.geography_id is None]
    if unset:
        out.append(Bucket(key="", label="No geography", count=len(unset), value=_sum(unset), weighted=_sum(unset, True)))
    return sorted(out, key=lambda b: (-b.value, b.label))


def forecast_buckets(rows: list[Row], quarters: list[Period], f: DashFilters) -> list[Bucket]:
    out = []
    for p in quarters:
        hits = windowed(rows, lambda d, p=p: in_period(d, p))  # value dated in the quarter under the measure
        out.append(Bucket(key=p.key, label=p.label, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                          drill=f.drill(state="active", **f.open_period_drill(p.key))))
    return out


def group_by(rows: list[Row], key_fn, label_fn, drill_fn, *, weighted_value: bool = False) -> list[Bucket]:
    groups: dict[str, list[Row]] = {}
    for r in rows:
        groups.setdefault(key_fn(r), []).append(r)
    out = [Bucket(key=k, label=label_fn(k), count=len(v), value=_sum(v), weighted=_sum(v, True), drill=drill_fn(k))
           for k, v in groups.items()]
    return sorted(out, key=lambda b: -(b.weighted if weighted_value else b.value))


def _quarter_index(quarters: list[Period], key: str) -> int:
    return next(i for i, q in enumerate(quarters, start=1) if q.key == key)


async def pipeline_base(db, cfg, scope, f: DashFilters) -> list[Row]:
    """Open pipeline under the filters; a quarter keeps only records expected to close in it. Used for a quarter's
    own deals (its bar's drill-down) and everything below the filter row: Older / Not set / All dates replace the
    year (close_window)."""
    window = close_window(cfg, f)
    return windowed(await pipeline_rows(db, cfg, scope, f), window.covers)


def _list_drill(f: DashFilters, period_drill: dict[str, str], **extra) -> dict[str, str]:
    """Drill to the same open opportunities in the Opportunities list, close period included."""
    return f.drill(state="active", **period_drill, **extra)


def quarter_forecasts(
    open_rows: list[Row], won_rows: list[Row], quarters: list[Period], f: DashFilters,
    targets: list[float | None], today: date,
) -> list[QuarterForecast]:
    out = []
    for p, target in zip(quarters, targets, strict=True):
        hits = windowed(open_rows, lambda d, p=p: in_period(d, p))  # open revenue dated in the quarter
        by_cat = {c: _sum([r for r in hits if r.category == c]) for c in ForecastCategory}
        out.append(QuarterForecast(
            key=p.key, label=p.label, start=p.start.isoformat(), end=p.end.isoformat(),
            is_past=p.end < today, is_current=p.start <= today <= p.end,
            won=_sum(q_won := booked(won_rows, p)), won_l0x=_l0x(q_won),
            commit=by_cat[ForecastCategory.COMMIT], best_case=by_cat[ForecastCategory.BEST_CASE],
            pipeline=by_cat[ForecastCategory.PIPELINE], weighted=_sum(hits, True), count=len(hits), target=target,
            drill=f.drill(state="active", **f.open_period_drill(p.key)),
        ))
    return out


def year_forecast(quarters: list[QuarterForecast], fy: Period, target: float | None, f: DashFilters,
                  today: date, count: int) -> QuarterForecast:
    """The four quarters added up: the financial year's bookings, open pipeline by category and target."""
    def total(attr: str) -> float:
        return sum(getattr(q, attr) for q in quarters)
    return QuarterForecast(
        key=fy.key, label=fy.label, start=fy.start.isoformat(), end=fy.end.isoformat(),
        is_past=fy.end < today, is_current=fy.start <= today <= fy.end,
        won=total("won"), won_l0x=total("won_l0x"), commit=total("commit"), best_case=total("best_case"),
        pipeline=total("pipeline"),
        # A deal with revenue in several quarters is one deal of the year: the caller counts distinct deals.
        weighted=total("weighted"), count=count, target=target,
        drill=f.drill(state="active", **f.open_period_drill(fy.key)),
    )


def forecast_summary(q: QuarterForecast, span: str = "quarter") -> ForecastSummary:
    forecast = q.won + q.commit
    open_value = q.commit + q.best_case + q.pipeline
    remaining = (q.target - q.won) if q.target is not None else None
    return ForecastSummary(
        **q.model_dump(), span=span, forecast=forecast,
        gap=q.target - forecast if q.target is not None else None,
        coverage=open_value / remaining if remaining and remaining > 0 else None,
    )


async def pipeline_dashboard(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters) -> PipelineDashboard:
    period, quarters = resolve_period(cfg, f)
    fy_id = UUID(quarters[0].key.split("|")[0])
    today = date.today()
    all_open = await pipeline_rows(db, cfg, scope, f)
    # Decision 2026-11-24: the header KPIs sit above the filter row, so no filter applies to them: a snapshot of every
    # open opportunity the caller can see, whatever its revenue dates (scope still applies). Everything below the row
    # follows it: Pipeline now and the deals table cover the revenue in the selected period (the quarter, else the
    # year, or Older / Not scheduled / All dates; revenue dates since 2026-12-02). Target & forecast always shows a
    # year (the current one under Older / Not scheduled / All), so it and the quarter chart use every open deal.
    top = windowed(await pipeline_rows(db, cfg, scope, f.snapshot()), lambda d: True)
    top_drill = _list_drill(f.snapshot(), {})
    window = close_window(cfg, f)
    rows = windowed(all_open, window.covers)
    closed = await fetch_closed(db, cfg, scope, f)
    won = [r for r in closed if r.stage_type == StageType.WON.value]
    won_in_period = booked(won, period)  # won value the measure books in the period
    lost_in_period = [r for r in closed if r.stage_type == StageType.LOST.value and r.closed_in(period)]

    index = await target_index(db, cfg, {fy_id}, f.measure)
    basis = resolve_target(index, filter_signature(f), scope, fy_slots(quarters))
    targets = [basis.amount(index, [(fy_id, i)]) for i in range(1, 5)]
    quarter_rows = quarter_forecasts(all_open, won, quarters, f, targets, today)
    # The header's Quarterly Forecast KPI: the selected quarter, else the current one when it is in the FY, else Q1.
    current = cfg.quarter_of(today)
    forecast_q = period if f.quarter else next((q for q in quarters if current and q.key == current.key), quarters[0])
    kpi_q = quarter_rows[_quarter_index(quarters, forecast_q.key) - 1]
    # Target & forecast follows the period chosen: the selected quarter, else the full year (decision 2026-12-02;
    # before, the full year still showed the current quarter).
    if f.quarter:
        hero = forecast_summary(kpi_q)
    else:
        fy_target = basis.amount(index, fy_slots(quarters))
        year_count = len(windowed(all_open, lambda d: in_period(d, period)))
        hero = forecast_summary(year_forecast(quarter_rows, period, fy_target, f, today, year_count), span="year")

    over_90 = [r for r in rows if si_svc.days_open(r.si, today) > si_svc.LONG_OPEN_DAYS]
    funnel, codes = funnel_buckets(cfg, rows, f, window.drill)
    attention = sorted((r for r in rows if r.needs_attention(today)), key=lambda r: -r.value)
    no_date = [r for r in all_open if not r.scheduled]
    fy_period = Period(key="", label="", start=quarters[0].start, end=quarters[-1].end)
    outside = windowed(all_open, lambda d: d is not None and not in_period(d, fy_period))
    open_drill = _list_drill(f, window.drill)
    owner_name = await user_names(db, [r.si.owner_id for r in rows])
    return PipelineDashboard(
        reporting_currency=REPORTING_CURRENCY, period_label=period.label, period_start=period.start.isoformat(),
        period_end=period.end.isoformat(), forecast_quarter_label=forecast_q.label, close_label=window.label,
        target_note=basis.note, target_basis=basis.kind,
        kpis=[
            Kpi(key="open", label="Open Opportunities", value=len(top), kind="count", drill=top_drill),
            Kpi(key="pipeline", label="Total Pipeline Value", value=_sum(top), drill=top_drill),
            Kpi(key="weighted", label="Weighted Pipeline", value=_sum(top, True), drill=top_drill),
            Kpi(key="forecast", label="Quarterly Forecast", value=kpi_q.weighted, hint=forecast_q.label, drill=kpi_q.drill),
            Kpi(key="over90", label="Open Over 90 Days", kind="count",
                value=sum(1 for r in top if si_svc.days_open(r.si, today) > si_svc.LONG_OPEN_DAYS),
                drill=_list_drill(f.snapshot(), {}, long_open="true")),
            Kpi(key="avg_deal", label="Average Deal Size", value=_sum(top) / len(top) if top else None,
                drill=top_drill),
            Kpi(key="largest", label="Largest Opportunity", value=max((r.value for r in top), default=None),
                drill=top_drill),
            Kpi(key="past_due", label="Past Expected Close", kind="count",
                value=sum(1 for r in top if r.overdue_days(today) is not None)),
        ],
        in_view=PipelineView(count=len(rows), value=_sum(rows), weighted=_sum(rows, True), over90=len(over_90),
                             over90_drill=_list_drill(f, window.drill, long_open="true")),
        hero=hero,
        quarters=quarter_rows,
        funnel=funnel, funnel_codes=codes,
        closed=[
            Bucket(key="won", label="Closed Won", count=len(won_in_period), value=_sum(won_in_period),
                   value_l0x=_l0x(won_in_period), drill=f.drill(state="won", booked_period=period.key)),
            Bucket(key="lost", label="Closed Lost", count=len(lost_in_period), value=_sum(lost_in_period),
                   drill=f.drill(state="lost", closed_period=period.key)),
        ],
        # Follows the filter row, Owner filter included (decision 2026-12-02; it used to ignore the Owner filter).
        by_owner=group_by(rows, lambda r: str(r.si.owner_id), lambda k: owner_name.get(UUID(k), "Unknown"),
                          lambda k: _list_drill(f, window.drill, owner_id=k)),
        by_category=category_buckets(rows, f, window.drill),
        by_geography=geography_buckets(cfg, rows, f, window.drill),
        ageing=ageing_buckets(rows, f, window.drill),
        outside_fy=Bucket(key="outside", label=("Closing" if f.measure == Measure.SALES else "Revenue")
                          + " outside the financial year", count=len(outside),
                          value=_sum(outside), weighted=_sum(outside, True)),
        no_close_date=Bucket(key="none", label="Not scheduled", count=len(no_date), value=_sum(no_date),
                             weighted=_sum(no_date, True),
                             drill=f.drill(state="active", **f.unscheduled_drill())),
        attention=await deal_rows(db, cfg, attention[:5]),
        attention_count=len(attention),
        list_drill=open_drill,
    )


_SORTS = {
    PipelineSort.VALUE: lambda r: (-r.value,),
    PipelineSort.CLOSE: lambda r: (r.si.expected_close_date is None, r.si.expected_close_date or date.max, -r.value),
    PipelineSort.DAYS: lambda r: (-r.days, -r.value),
    PipelineSort.NAME: lambda r: (r.si.name.casefold(), -r.value),
    PipelineSort.WEIGHTED: lambda r: (-r.weighted, -r.value),
}


async def pipeline_opportunities(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters, *, sub_stage_id: UUID | None,
    ageing: AgeingBucket | None, attention: bool, sort: PipelineSort, page: PaginationParams,
    long_open: bool = False, funnel_code: FunnelCode | None = None,
) -> Page[DealRow]:
    """The dashboard's opportunity list: the dashboard's rows narrowed by the picked stage, ageing bucket or
    needs-attention flag. Sorted and paged here so the client never receives the whole pipeline."""
    today = date.today()
    rows = [
        r for r in await pipeline_base(db, cfg, scope, f)
        if (sub_stage_id is None or r.si.sub_stage_id == sub_stage_id)
        and (funnel_code is None or r.category == forecast_category(funnel_code.value))
        and (ageing is None or common.ageing_bucket(r.days) == ageing)
        and (not attention or r.needs_attention(today))
        and (not long_open or si_svc.days_open(r.si, today) > si_svc.LONG_OPEN_DAYS)
    ]
    rows.sort(key=_SORTS[sort])
    items = await deal_rows(db, cfg, rows[page.skip : page.skip + page.limit])
    return Page[DealRow](items=items, total=len(rows), skip=page.skip, limit=page.limit)


# --- Targets for comparison ---------------------------------------------------------


@dataclass
class TargetIndex:
    """Targets keyed by their exact dimension signature, in USD per (fy, quarter), plus the
    structure needed to roll them up (regions under a geography, a manager's reporting branch)."""

    by_signature: dict[tuple, dict[tuple[UUID, int], float]]
    region_geography: dict[UUID, UUID] = field(default_factory=dict)
    branches: dict[UUID, set[UUID]] = field(default_factory=dict)  # sales user -> self + all reportees

    def total(self, signature: tuple, periods: list[tuple[UUID, int]], company: bool = False) -> float | None:
        """Exact lookup (reports). company=True: the unfiltered signature resolves to the sum of the geography targets."""
        if company and signature == NO_FILTER:
            return self.sum_of(self.of_dimension(0), periods)
        return self.sum_of([signature], periods)

    def sum_of(self, signatures: list[tuple], periods: list[tuple[UUID, int]]) -> float | None:
        found = [values[p] for s in signatures if (values := self.by_signature.get(s)) for p in periods if p in values]
        return sum(found) if found else None

    def of_dimension(self, position: int) -> list[tuple]:
        """Signatures of single-dimension targets on one dimension (0 geography, 1 region, 2 salesperson)."""
        return [s for s in self.by_signature if s[position] is not None]


def signature(geography_id=None, region_id=None, salesperson_id=None, manager_id=None, classes: dict | None = None) -> tuple:
    return (geography_id, region_id, salesperson_id, manager_id, tuple(sorted((classes or {}).items())))


NO_FILTER = signature()


@dataclass
class TargetBasis:
    """Which targets make up the Sales Target for one filter combination (docs/REQUIREMENTS.md, Target roll-up).
    Resolved once per FY so every quarter, the period total and the pace use the same targets."""

    kind: str  # exact | company | salesperson | manager | region | geography | classification | people | none
    note: str
    signatures: list[tuple]

    def amount(self, index: TargetIndex, periods: list[tuple[UUID, int]]) -> float | None:
        """USD target over the periods; 0 when the basis has targets in other quarters only; None = no basis."""
        if self.kind == "none":
            return None
        return index.sum_of(self.signatures, periods) or 0.0


def resolve_target(index: TargetIndex, sig: tuple, scope: Scope, fy_slots: list[tuple[UUID, int]]) -> TargetBasis:
    """Decision 2026-11-04 (replaces "applicable target only, else N/A"): use the target defined for exactly the
    filter combination; otherwise roll up the targets underneath it. With several filters the most specific
    person filter (salesperson, then reporting manager) wins, then region, geography, classification; the other filters then
    narrow the bookings only. The first candidate with a target anywhere in the FY is used."""
    geo, reg, person, manager, classes = sig
    candidates: list[tuple[str, list[tuple], str]] = []
    if sig != NO_FILTER:
        candidates.append(("exact", [sig], "Sales Target is the target defined for exactly this filter combination."))
    if person:
        candidates.append(("salesperson", [signature(salesperson_id=person)], "Sales Target is the salesperson's own target."))
    if manager:
        members = sorted(index.branches.get(manager, {manager}))
        candidates.append(("manager", [signature(salesperson_id=m) for m in members],
                           "Sales Target rolls up the salesperson targets of the manager and everyone reporting to them."))
    if reg:
        candidates.append(("region", [signature(region_id=reg)], "Sales Target is the region's target."))
    if geo:
        regions = [s for s in index.of_dimension(1) if index.region_geography.get(s[1]) == geo]
        candidates.append(("geography", [signature(geography_id=geo)], "Sales Target is the geography's target."))
        candidates.append(("geography", regions, "Sales Target rolls up the targets of the geography's regions."))
    if len(classes) == 1:
        candidates.append(("classification", [signature(classes=dict(classes))],
                           "Sales Target is the classification value's target."))
    if sig == NO_FILTER and scope.whole_org:
        candidates += [
            ("company", index.of_dimension(0), "Sales Target is the company target: the sum of the geography targets."),
            ("company", index.of_dimension(1), "Sales Target is the company target: the sum of the region targets."),
            ("company", index.of_dimension(2), "Sales Target is the company target: the sum of the salesperson targets."),
        ]
    elif sig == NO_FILTER:
        candidates.append(("people", [signature(salesperson_id=p) for p in sorted(scope.people)],
                           "Sales Target rolls up the salesperson targets of you and everyone reporting to you."))
    narrowed = sum(1 for v in (geo, reg, person, manager) if v) + len(classes) > 1
    for kind, sigs, note in candidates:
        if index.sum_of(sigs, fy_slots) is not None:
            if narrowed and kind != "exact":
                note += " The other filters narrow the bookings only."
            return TargetBasis(kind, note, sigs)
    return TargetBasis("none", "No target is defined for this selection or anything under it.", [])


async def target_index(db: AsyncSession, cfg: ConfigSnapshot, fy_ids: set[UUID], measure: Measure) -> TargetIndex:
    """The targets of the measure's type. Targets are single-dimension (no manager or team targets), so a signature
    carries one value."""
    targets = list((await db.execute(
        select(Target).where(Target.fy_id.in_(fy_ids), Target.target_type == measure.value)
    )).scalars())
    index: dict[tuple, dict[tuple[UUID, int], float]] = {}
    for t in targets:
        classes = {t.classification_id: t.classification_value_id} if t.classification_value_id else {}
        sig = signature(t.geography_id, t.region_id, t.salesperson_id, None, classes)
        slot = index.setdefault(sig, {})
        slot[(t.fy_id, t.quarter)] = slot.get((t.fy_id, t.quarter), 0) + float(t.target_value)  # targets are in USD
    return TargetIndex(by_signature=index, region_geography={r.id: r.geography_id for r in cfg.regions.values()},
                       branches=await branches(db))


def filter_signature(f: DashFilters, **override) -> tuple:
    values = {"geography_id": f.geography_id, "region_id": f.region_id, "salesperson_id": f.owner_id,
              "manager_id": f.manager_id, "classes": f.classifications, **override}
    return signature(**values)


def fy_slots(quarters: list[Period]) -> list[tuple[UUID, int]]:
    fy_id = UUID(quarters[0].key.split("|")[0])
    return [(fy_id, i) for i in range(1, len(quarters) + 1)]


def period_slots(period: Period, quarters: list[Period]) -> list[tuple[UUID, int]]:
    fy_id = UUID(quarters[0].key.split("|")[0])
    return [(fy_id, i + 1) for i, q in enumerate(quarters) if q.start >= period.start and q.end <= period.end]


def pct(a: float, b: float | None) -> float | None:
    return round(a / b * 100, 1) if b else None


def _pace(period: Period, today: date) -> tuple[int, int, int]:
    """(elapsed days, total days, days remaining) of the period as of today."""
    total = (period.end - period.start).days + 1
    elapsed = 0 if today < period.start else min((today - period.start).days + 1, total)
    remaining = 0 if today > period.end else (period.end - max(today, period.start)).days
    return elapsed, total, remaining


def expected_by_today(quarter_targets: list[tuple[Period, float]], today: date) -> float:
    """Pace: each quarter's target x the share of that quarter elapsed (FY April to March), summed, so an
    uneven quarterly plan sets the pace rather than a straight line across the year."""
    out = 0.0
    for q, target in quarter_targets:
        elapsed, total, _ = _pace(q, today)
        out += target * elapsed / total
    return out


def _won(rows: list[Row]) -> list[Row]:
    return [r for r in rows if r.stage_type == StageType.WON.value]


def _lost(rows: list[Row]) -> list[Row]:
    return [r for r in rows if r.stage_type == StageType.LOST.value]


def people_under(index: TargetIndex, f: DashFilters, scope: Scope) -> set[UUID]:
    """Salespeople the Salespeople tab lists even without a closure: the filtered person, the filtered
    manager's branch, everyone with a target (whole organization) or the caller's reporting branch."""
    if f.owner_id:
        return {f.owner_id}
    if f.manager_id:
        return set(index.branches.get(f.manager_id, {f.manager_id}))
    if scope.whole_org:
        return {s[2] for s in index.of_dimension(2)}
    return set(scope.people)


async def branch_roots(db: AsyncSession, f: DashFilters, scope: Scope) -> tuple[UUID | None, list[UUID]]:
    """(anchor, roots) for the By reporting manager tab: one row per direct reportee of the anchor, which is the
    filtered manager, else the caller when they have reportees, else (a whole-organization view without a place
    in the hierarchy) the Sales Heads' direct reportees."""
    anchor = f.manager_id or (scope.user_id if scope.has_reportees else None)
    if anchor is not None:
        managers = [anchor]
    elif scope.whole_org:
        heads = select(SalesOrganization.head_user_id).where(SalesOrganization.head_user_id.is_not(None))
        if not scope.sees_all:
            heads = heads.where(SalesOrganization.id.in_([o for o in scope.all_data_orgs if o] + [scope.sales_org_id]))
        managers = list((await db.execute(heads)).scalars())
    else:
        return None, []
    roots = (await db.execute(select(User.id).where(User.reports_to_id.in_(managers)))).scalars()
    return anchor, sorted(roots)


def attainment_rows(closed: list[Row], period: Period, keys: set[str], key_fn, label_fn, sub_fn, target_fn) -> list[AttainmentRow]:
    out = []
    for k in keys | {key_fn(r) for r in closed}:
        mine = [r for r in closed if key_fn(r) == k]
        won, lost = _won(mine), _lost(mine)
        value = _sum(won)  # L0 + L0-X booked in the period
        wins = [r for r in won if r.closed_in(period)]  # an L0-X year is not a new win
        decided = len(wins) + len(lost)
        out.append(AttainmentRow(
            key=k, label=label_fn(k), sub=sub_fn(k, mine), target=target_fn(k), booked=value, booked_l0x=_l0x(won),
            won=len(wins),
            lost=len(lost), win_rate=pct(len(wins), decided) if decided else None,
            avg_deal=value / len(wins) if wins else None,
        ))
    # Best attainment first; rows without a target after, by bookings.
    return sorted(out, key=lambda a: (a.target is None, -(a.booked / a.target) if a.target else -a.booked))


async def performance_dashboard(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters) -> PerformanceDashboard:
    period, quarters = resolve_period(cfg, f)
    fy_id = UUID(quarters[0].key.split("|")[0])
    fy = cfg.fy(fy_id)
    today = date.today()
    previous = next((p for p in reversed(cfg.financial_years) if p.end_date < fy.start_date), None)
    index = await target_index(db, cfg, {fy_id} | ({previous.id} if previous else set()), f.measure)
    sig = filter_signature(f)
    closed_all = await fetch_closed(db, cfg, scope, f)
    won_all = _won(closed_all)
    # Won value under the measure (sales: at the close date; revenue: at the revenue dates): `closed` holds each deal
    # as it counts in the period. Won / lost counts and win rates use only deals closed in it.
    closed = booked(closed_all, period)
    won, lost = _won(closed), _lost(closed)
    won_closed = [r for r in won if r.closed_in(period)]
    booked_value = _sum(won)
    slots, all_slots = period_slots(period, quarters), fy_slots(quarters)
    basis = resolve_target(index, sig, scope, all_slots)
    target = basis.amount(index, slots)
    won_drill = f.drill(state="won", booked_period=period.key)
    lost_drill = f.drill(state="lost", closed_period=period.key)

    elapsed, total_days, remaining = _pace(period, today)
    quarterly = []
    for i, q in enumerate(quarters, start=1):
        q_won = booked(won_all, q)
        quarterly.append(PeriodBucket(
            key=q.key, label=q.label, count=len(q_won), value=_sum(q_won), value_l0x=_l0x(q_won),
            target=basis.amount(index, [(fy_id, i)]),
            drill=f.drill(state="won", booked_period=q.key), start=q.start.isoformat(), end=q.end.isoformat(),
            is_past=q.end < today, is_current=q.start <= today <= q.end,
        ))

    previous_quarterly: list[Bucket] = []
    previous_to_date = None
    if previous:
        previous_quarters = fy_quarters(previous)
        for q in previous_quarters:
            q_won = booked(won_all, q)
            previous_quarterly.append(Bucket(key=q.key, label=q.label, count=len(q_won), value=_sum(q_won),
                                             value_l0x=_l0x(q_won), drill=f.drill(state="won", booked_period=q.key)))
        # The same stretch of last year: same quarter (or the whole FY), same number of elapsed days.
        same_start = previous_quarters[f.quarter - 1].start if f.quarter else previous.start_date
        window = Period(key="", label="", start=same_start, end=same_start + timedelta(days=elapsed - 1))
        previous_to_date = _sum(booked(won_all, window)) if elapsed else 0.0

    people = people_under(index, f, scope)
    anchor, roots = await branch_roots(db, f, scope)
    names = await user_names(db, list({r.si.owner_id for r in closed} | people | set(roots) | {anchor}))
    managers = await manager_names(db, {r.si.owner_id for r in closed} | people)
    # Owner -> the branch row it rolls up into; the anchor's own deals get their own row.
    branch_of = {o: str(root) for root in roots for o in index.branches.get(root, {root})}
    own_key = f"own:{anchor}" if anchor else ""

    def owner_manager(k: str, _mine: list[Row]) -> str:
        return managers.get(UUID(k), "")

    def branch_people(k: str, _mine: list[Row]) -> str:
        if k.startswith("own:"):
            return "Own deals"
        n = len(index.branches.get(UUID(k), {UUID(k)}))
        return f"{n} person" if n == 1 else f"{n} people"

    def branch_key(r: Row) -> str:
        return branch_of.get(r.si.owner_id) or (own_key if r.si.owner_id == anchor else "other")

    def branch_label(k: str) -> str:
        if k.startswith("own:"):
            return names.get(anchor, "")
        return names.get(UUID(k), "") if k != "other" else "Others"

    def branch_target(k: str) -> float | None:
        if k.startswith("own:"):
            return row_target(salesperson_id=anchor, manager_id=None)
        return row_target(manager_id=UUID(k), salesperson_id=None) if k != "other" else None

    def row_target(**override) -> float | None:
        return resolve_target(index, filter_signature(f, **override), scope, all_slots).amount(index, slots)

    by_person = attainment_rows(
        closed, period, {str(k) for k in people}, lambda r: str(r.si.owner_id),
        lambda k: names.get(UUID(k), ""), owner_manager, lambda k: row_target(salesperson_id=UUID(k)),
    )
    branch_keys = {str(k) for k in roots} | ({own_key} if anchor else set())
    if f.owner_id:
        # A salesperson is selected: only the branch row they roll up into, not every branch with zero bookings
        # (decision 2026-12-02).
        own = branch_of.get(f.owner_id) or (own_key if f.owner_id == anchor else None)
        branch_keys = {own} if own else set()
    by_manager = attainment_rows(
        [r for r in closed if branch_key(r) != "other"] if roots or anchor else [], period,
        branch_keys, branch_key, branch_label, branch_people, branch_target,
    )
    loss = group_by(lost, lambda r: str(r.si.loss_reason_id or ""), lambda k: cfg.lookup_label(UUID(k)) if k else "Not recorded",
                    lambda k: f.drill(state="lost", closed_period=period.key, loss_reason_id=k or None))
    closed_count = len(won_closed) + len(lost)
    lost_value = _sum(lost)
    return PerformanceDashboard(
        reporting_currency=REPORTING_CURRENCY, period_label=period.label, period_start=period.start.isoformat(),
        period_end=period.end.isoformat(),
        target_note=basis.note, target_basis=basis.kind, booked_l0x=_l0x(won),
        elapsed_pct=round(elapsed / total_days * 100, 1), days_remaining=remaining,
        expected_to_date=expected_by_today(
            [(q, b.target) for q, b in zip(quarters, quarterly, strict=True) if b.target is not None and in_period(q.start, period)],
            today,
        ) if target is not None else None,
        kpis=[
            Kpi(key="booked", label="Booking Achievement", value=booked_value, drill=won_drill),
            Kpi(key="target", label="Revenue Target" if f.measure == Measure.REVENUE else "Sales Target", value=target),
            Kpi(key="achievement", label="Achievement %", value=pct(booked_value, target), kind="pct"),
            Kpi(key="variance", label="Target Variance", value=booked_value - target if target is not None else None),
            Kpi(key="won", label="Opportunities Won", value=len(won_closed), kind="count",
                drill=f.drill(state="won", closed_period=period.key)),
            Kpi(key="lost", label="Opportunities Lost", value=len(lost), kind="count", drill=lost_drill),
            Kpi(key="win_rate", label="Win Rate", value=pct(len(won_closed), closed_count) if closed_count else None, kind="pct"),
            Kpi(key="avg_deal", label="Average Deal Size", value=booked_value / len(won_closed) if won_closed else None,
                drill=won_drill),
            Kpi(key="lost_value", label="Lost Value", value=lost_value, drill=lost_drill),
            Kpi(key="win_rate_value", label="Win Rate by Value", kind="pct",
                value=pct(booked_value, booked_value + lost_value) if closed_count else None),
            Kpi(key="largest_win", label="Largest Win", value=max((r.value for r in won), default=None), drill=won_drill),
        ],
        quarterly=quarterly, previous_fy_label=previous.label if previous else None,
        previous_quarterly=previous_quarterly, previous_to_date=previous_to_date,
        by_salesperson=by_person, by_manager=by_manager,
        won_lost=[
            Bucket(key="won", label="Won", count=len(won_closed), value=booked_value, value_l0x=_l0x(won),
                   drill=won_drill),
            Bucket(key="lost", label="Lost", count=len(lost), value=lost_value, drill=lost_drill),
        ],
        loss_reasons=sorted(loss, key=lambda b: -b.value),
    )


async def performance_closed(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters, *, outcome: ClosedOutcome | None,
    loss_reason_id: UUID | None, page: PaginationParams, sort: ClosedSort = ClosedSort.CLOSED,
) -> Page[ClosedRow]:
    """The closed records behind the Sales Performance figures, newest closure first, paged here."""
    period, _ = resolve_period(cfg, f)
    rows = [
        r for r in booked(await fetch_closed(db, cfg, scope, f), period)  # won: valued at what it books in the period
        if (outcome is None or (r.stage_type == StageType.WON.value) == (outcome == ClosedOutcome.WON))
        and (loss_reason_id is None or r.si.loss_reason_id == loss_reason_id)
    ]
    if sort == ClosedSort.NAME:
        rows.sort(key=lambda r: (r.si.name.casefold(), -r.value))
    elif sort == ClosedSort.VALUE:
        rows.sort(key=lambda r: (-r.value, r.si.name.casefold()))
    else:
        rows.sort(key=lambda r: (r.si.actual_close_date, r.value), reverse=True)
    chunk = rows[page.skip : page.skip + page.limit]
    names = await user_names(db, [r.si.owner_id for r in chunk])
    managers = await manager_names(db, {r.si.owner_id for r in chunk})
    accounts = dict((await db.execute(select(Account.id, Account.name).where(
        Account.id.in_({r.si.account_id for r in chunk})
    ))).tuples().all()) if chunk else {}
    items = [
        ClosedRow(
            id=r.si.id, code=r.si.code, legacy_code=r.si.legacy_code, name=r.si.name,
            account_name=accounts.get(r.si.account_id, ""),
            owner_name=names.get(r.si.owner_id, ""), manager_name=managers.get(r.si.owner_id, ""),
            outcome=ClosedOutcome.WON.value if r.stage_type == StageType.WON.value else ClosedOutcome.LOST.value,
            loss_reason=cfg.lookup_label(r.si.loss_reason_id) or None, value=r.value,
            funnel_code=r.funnel if r.stage_type == StageType.WON.value else None,
            actual_close_date=r.si.actual_close_date.isoformat() if r.si.actual_close_date else None,
        )
        for r in chunk
    ]
    return Page[ClosedRow](items=items, total=len(rows), skip=page.skip, limit=page.limit)


# --- Funnels (list "Funnel" views) -------------------------------------------------------
# Decision 2026-11-03 (redesign): "reached" comes from stage history. Stages may be skipped, so a record reached a
# band when its FURTHEST stage ever recorded is that band or a later one (monotonic: a funnel never widens). Lost /
# disqualified records count up to the band they reached and are reported separately; they are never "here now".
# Leads and Opportunities have one funnel each (decision 2026-11-27); the Lead funnel ends in "Converted".

OPPORTUNITY_BANDS: list[tuple[str, str, dict[str, str]]] = [
    ("l3", "L3", {"state": "open", "funnel_code": "L3"}),
    ("l2", "L2", {"state": "open", "funnel_code": "L2"}),
    ("l1", "L1", {"state": "open", "funnel_code": "L1"}),
    ("won", "Closed won", {"state": "won"}),
]
_WON_BAND = len(OPPORTUNITY_BANDS) - 1


def funnel_band(cfg: ConfigSnapshot, sub_stage_id: UUID) -> int | None:
    """Band index of an Opportunity sub-stage; None for Closed Lost (no position in the funnel)."""
    stage = cfg.sub_stages.get(sub_stage_id)
    if stage is None or stage.stage_type == StageType.LOST.value:
        return None
    if stage.stage_type == StageType.WON.value:
        return _WON_BAND
    return {FunnelCode.L2.value: 1, FunnelCode.L1.value: 2}.get(stage.funnel_code or "", 0)


def _avg(values: list[int]) -> int | None:
    return round(sum(values) / len(values)) if values else None


def _bands(spec, reached, now_count, now_value, now_days, last_is_outcome: bool) -> list[dict]:
    n = len(spec)
    return [
        {
            "key": key, "label": label, "reached": reached[k],
            "conversion": (reached[k + 1] / reached[k] if reached[k] else 0.0) if k < n - 1 else None,
            "now_count": now_count[k], "now_value_usd": now_value[k],
            "avg_days_in_stage": _avg(now_days[k]) if not (last_is_outcome and k == n - 1) else None, "drill": drill,
        }
        for k, (key, label, drill) in enumerate(spec)
    ]


async def opportunity_funnel(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: si_svc.OpportunityFilters, today: date | None = None) -> dict:
    today = today or date.today()
    # The funnel spans every stage, so the list's stage / state filters don't apply here.
    f = replace(f, state=None, sub_stage_id=None, funnel_code=None, attention=False)
    conditions = si_svc.scoped_conditions(cfg, scope, f)
    rows = list((await db.execute(select(Opportunity).where(*conditions))).scalars())
    furthest: dict[UUID, int] = {}
    history = await db.execute(
        select(OpportunityHistory.opportunity_id, OpportunityHistory.to_sub_stage_id)
        .where(OpportunityHistory.opportunity_id.in_(select(Opportunity.id).where(*conditions)))
    )
    for opp_id, stage_id in history.tuples():
        band = funnel_band(cfg, stage_id)
        if band is not None:
            furthest[opp_id] = max(furthest.get(opp_id, -1), band)

    n = len(OPPORTUNITY_BANDS)
    reached = [0] * n
    now_count, now_value = [0] * n, [0.0] * n
    now_days: list[list[int]] = [[] for _ in range(n)]
    won = lost = held = 0
    won_value = lost_value = open_value = open_weighted = 0.0
    open_days: list[int] = []
    attention = 0
    for opp in rows:
        usd = float(opp.estimated_value_usd or 0)
        current = funnel_band(cfg, opp.sub_stage_id)
        top = max(furthest.get(opp.id, -1), -1 if current is None else current)
        for k in range(top + 1):
            reached[k] += 1
        stage_type = cfg.stage(opp.sub_stage_id).stage_type
        days = max((today - opp.stage_effective_date).days, 0)
        if stage_type == StageType.WON.value:
            won += 1
            won_value += usd
            now_count[_WON_BAND] += 1
            now_value[_WON_BAND] += usd
        elif stage_type == StageType.LOST.value:
            lost += 1
            lost_value += usd
        elif opp.on_hold:
            held += 1  # counts nowhere until resumed (decision 2026-11-27)
        elif current is not None:
            now_count[current] += 1
            now_value[current] += usd
            now_days[current].append(days)
            open_value += usd
            open_weighted += usd * opp.probability / 100
            open_days.append(days)
            attention += si_svc.needs_attention(cfg, opp, today)

    return {
        "bands": _bands(OPPORTUNITY_BANDS, reached, now_count, now_value, now_days, True),
        "won_count": won, "won_value_usd": won_value, "lost_count": lost, "lost_value_usd": lost_value,
        "win_rate": won / (won + lost) if won + lost else None, "on_hold_count": held,
        "open_count": sum(now_count[:_WON_BAND]), "open_value_usd": open_value, "open_weighted_usd": open_weighted,
        "avg_days_in_stage": _avg(open_days), "attention_count": attention,
    }


async def lead_funnel(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: lead_svc.LeadFilters, today: date | None = None) -> dict:
    """One band per Lead sub-stage (in configured order) plus "Converted"; reached from Lead stage history.
    Conversion rate = converted / (converted + disqualified), by count. Values are indicative (never pipeline)."""
    today = today or date.today()
    f = replace(f, status=None, sub_stage_id=None, attention=False)
    conditions = lead_svc.scoped_conditions(scope, f)
    stages = [s for s in cfg.stages_of(MainStatus.LEAD) if s.is_active]
    index = {s.id: k for k, s in enumerate(stages)}
    spec = [(str(s.id), s.name, {"status": "open", "sub_stage_id": str(s.id)}) for s in stages]
    spec.append(("converted", "Converted", {"status": LeadStatus.CONVERTED.value}))
    converted_band = len(spec) - 1
    rows = list((await db.execute(select(Lead).where(*conditions))).scalars())
    furthest: dict[UUID, int] = {}
    history = await db.execute(
        select(LeadHistory.lead_id, LeadHistory.to_sub_stage_id).where(LeadHistory.lead_id.in_(select(Lead.id).where(*conditions)))
    )
    for lead_id, stage_id in history.tuples():
        if stage_id in index:
            furthest[lead_id] = max(furthest.get(lead_id, -1), index[stage_id])

    n = len(spec)
    reached = [0] * n
    now_count, now_value = [0] * n, [0.0] * n
    now_days: list[list[int]] = [[] for _ in range(n)]
    converted = disqualified = attention = 0
    open_value = 0.0
    open_days: list[int] = []
    for lead in rows:
        usd = float(lead.indicative_value_usd or 0)
        current = index.get(lead.sub_stage_id)
        top = max(furthest.get(lead.id, -1), -1 if current is None else current)
        if lead.status == LeadStatus.CONVERTED.value:
            top = converted_band
            converted += 1
            now_count[converted_band] += 1
            now_value[converted_band] += usd
        elif lead.status == LeadStatus.DISQUALIFIED.value:
            disqualified += 1
        elif current is not None:
            days = max((today - lead.stage_effective_date).days, 0)
            now_count[current] += 1
            now_value[current] += usd
            now_days[current].append(days)
            open_value += usd
            open_days.append(days)
            attention += lead_svc.needs_attention(lead, today)
        for k in range(top + 1):
            reached[k] += 1

    return {
        "bands": _bands(spec, reached, now_count, now_value, now_days, True),
        "converted_count": converted, "disqualified_count": disqualified,
        "conversion_rate": converted / (converted + disqualified) if converted + disqualified else None,
        "open_count": sum(now_count[:converted_band]), "open_value_usd": open_value,
        "avg_days_in_stage": _avg(open_days), "attention_count": attention,
    }
