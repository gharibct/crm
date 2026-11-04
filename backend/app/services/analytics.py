"""The one place that calculates pipeline, forecast, bookings and performance, used
by both dashboards and the predefined reports so every screen shows the same
numbers (docs/REQUIREMENTS.md, Pipeline / Forecast / Performance).

- Pipeline: Main Status Opportunity, open (not Closed Won / Lost, not disposed), not
  on hold. Value = current estimated value (USD); weighted = value x probability / 100.
- Forecast: pipeline records with an Expected Close Date, bucketed by its fiscal quarter.
- Bookings: Closed Won initiatives by Actual Close Date; value = the initiative's
  estimated value at closing (Customer Order values are never added).
- Attribution: Salesperson = owner, Sales Team = the team stored on the initiative.
- Targets (decision 2026-11-04, resolve_target): the target defined for exactly the selected
  filter combination, else the targets underneath it rolled up (team = its members'
  salesperson targets, geography = its regions, no filter = company for oversight roles or
  the people in the caller's view). Overlapping dimensions are never added together.
- Pace: expected by today = sum of each quarter's target x share of that quarter elapsed.
- Forecast category (Pipeline & Forecast dashboard): Commit = funnel L1, Best case = L2,
  Pipeline = L3. Quarter forecast = Closed Won in the quarter + Commit expected to close in it.
- Needs attention (initiatives.attention_flags): no next step, expected close date passed, more
  than STALE_STAGE_DAYS in the stage, or open more than LONG_OPEN_DAYS.
- Everything is computed over the caller's scope."""

from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from uuid import UUID

from fastapi import Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope
from app.models.accounts import Account
from app.models.initiative import InitiativeHistory, SalesInitiative
from app.models.sales_structure import SalesTeamMember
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
    QuarterForecast,
)
from app.schemas.common import Page
from app.schemas.enums import (
    AgeingBucket,
    ClosedOutcome,
    ForecastCategory,
    FunnelCode,
    InitiativeState,
    MainStatus,
    PipelineSort,
    StageType,
)
from app.services import initiatives as si_svc
from app.services.reference import REPORTING_CURRENCY, ConfigSnapshot, Period, fy_quarters, unprocessable, user_names


@dataclass
class DashFilters:
    """Common filters of both dashboards and every report."""

    fy_id: UUID | None = None
    quarter: int | None = None
    owner_id: UUID | None = None
    sales_team_id: UUID | None = None
    geography_id: UUID | None = None
    region_id: UUID | None = None
    classifications: dict[UUID, UUID] = field(default_factory=dict)

    def initiative_filters(self, **extra) -> si_svc.InitiativeFilters:
        return si_svc.InitiativeFilters(
            owner_id=self.owner_id, sales_team_id=self.sales_team_id, geography_id=self.geography_id,
            region_id=self.region_id, classifications=dict(self.classifications), **extra,
        )

    def drill(self, **extra) -> dict[str, str]:
        """Initiative-list query string params reproducing these filters."""
        out = {k: str(v) for k, v in (
            ("owner_id", self.owner_id), ("sales_team_id", self.sales_team_id),
            ("geography_id", self.geography_id), ("region_id", self.region_id),
        ) if v}
        if self.classifications:
            out["cls"] = ",".join(f"{k}:{v}" for k, v in self.classifications.items())
        out.update({k: str(v) for k, v in extra.items() if v is not None})
        return out


def dash_filter_params(
    fy_id: UUID | None = Query(default=None, description="Financial year (default: current)."),
    quarter: int | None = Query(default=None, ge=1, le=4),
    owner_id: UUID | None = Query(default=None),
    sales_team_id: UUID | None = Query(default=None),
    geography_id: UUID | None = Query(default=None),
    region_id: UUID | None = Query(default=None),
    cls: list[str] | None = Query(default=None, description="Repeatable '<classification id>:<value id>'."),
) -> DashFilters:
    chosen: dict[UUID, UUID] = {}
    for item in cls or []:
        try:
            cls_id, _, value_id = item.partition(":")
            chosen[UUID(cls_id)] = UUID(value_id)
        except ValueError as exc:
            raise unprocessable("cls must be '<classification id>:<value id>'") from exc
    return DashFilters(fy_id=fy_id, quarter=quarter, owner_id=owner_id, sales_team_id=sales_team_id,
                       geography_id=geography_id, region_id=region_id, classifications=chosen)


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
    si: SalesInitiative
    value: float  # USD
    weighted: float  # USD (open records)
    stage_name: str
    stage_type: str
    funnel: str | None
    days: int
    stage_color: str | None = None

    @property
    def category(self) -> ForecastCategory:
        return forecast_category(self.funnel)

    def overdue_days(self, today: date) -> int | None:
        close = self.si.expected_close_date
        return (today - close).days if close is not None and close < today else None

    def needs_attention(self, today: date) -> bool:
        return bool(si_svc.attention_flags(self.si, today))


# More days than this in one stage flags an open Opportunity as needing attention; the
# initiative list's "Need attention" filter uses the same constant.
STALE_STAGE_DAYS = si_svc.STALE_STAGE_DAYS

_CATEGORY_BY_FUNNEL = {FunnelCode.L1.value: ForecastCategory.COMMIT, FunnelCode.L2.value: ForecastCategory.BEST_CASE}


def forecast_category(funnel_code: str | None) -> ForecastCategory:
    return _CATEGORY_BY_FUNNEL.get(funnel_code or "", ForecastCategory.PIPELINE)


async def fetch(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters, **extra) -> list[Row]:
    conditions = si_svc.scoped_conditions(cfg, scope, f.initiative_filters(**extra))
    today = date.today()
    out = []
    for si in (await db.execute(select(SalesInitiative).where(*conditions))).scalars():
        stage = cfg.stage(si.sub_stage_id)
        value = cfg.to_usd(si.estimated_value, si.currency)
        out.append(Row(si=si, value=value, weighted=value * si.probability / 100, stage_name=stage.name,
                       stage_type=stage.stage_type, funnel=stage.funnel_code, days=max((today - si.stage_effective_date).days, 0),
                       stage_color=stage.color))
    return out


async def pipeline_rows(db, cfg, scope, f: DashFilters) -> list[Row]:
    return await fetch(db, cfg, scope, f, main_status=MainStatus.OPPORTUNITY, state=InitiativeState.ACTIVE)


def in_period(d: date | None, p: Period) -> bool:
    return d is not None and p.start <= d <= p.end


async def closed_rows(db, cfg, scope, f: DashFilters, period: Period) -> list[Row]:
    rows = await fetch(db, cfg, scope, f, state=InitiativeState.CLOSED)
    return [r for r in rows if in_period(r.si.actual_close_date, period)]


def _sum(rows: list[Row], weighted: bool = False) -> float:
    return sum(r.weighted if weighted else r.value for r in rows)


async def deal_rows(db: AsyncSession, cfg: ConfigSnapshot, rows: list[Row]) -> list[DealRow]:
    today = date.today()
    names = await user_names(db, [r.si.owner_id for r in rows])
    accounts = dict((await db.execute(select(Account.id, Account.name).where(
        Account.id.in_({r.si.account_id for r in rows})
    ))).tuples().all()) if rows else {}
    return [
        DealRow(id=r.si.id, code=r.si.code, name=r.si.name, account_name=accounts.get(r.si.account_id, ""),
                owner_name=names.get(r.si.owner_id, ""),
                sales_team_name=cfg.teams[r.si.sales_team_id].name if r.si.sales_team_id in cfg.teams else "",
                sub_stage_name=r.stage_name, funnel_code=r.funnel, value=r.value, probability=r.si.probability,
                weighted=r.weighted, expected_close_date=r.si.expected_close_date.isoformat() if r.si.expected_close_date else None,
                days_in_stage=r.days, stage_color=r.stage_color, forecast_category=r.category.value,
                overdue_days=r.overdue_days(today), days_open=si_svc.days_open(r.si, today),
                attention_flags=si_svc.attention_flags(r.si, today))
        for r in rows
    ]


def ageing_buckets(rows: list[Row], f: DashFilters) -> list[Bucket]:
    out = []
    labels = {AgeingBucket.D0_30: "0–30 days", AgeingBucket.D31_60: "31–60 days", AgeingBucket.D61_90: "61–90 days",
              AgeingBucket.D90_PLUS: "Over 90 days"}
    for bucket, label in labels.items():
        hits = [r for r in rows if si_svc.ageing_bucket(r.days) == bucket]
        out.append(Bucket(key=bucket.value, label=label, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                          drill=f.drill(main_status="Opportunity", state="active", ageing=bucket.value)))
    return out


def funnel_buckets(cfg: ConfigSnapshot, rows: list[Row], f: DashFilters) -> tuple[list[Bucket], list[Bucket]]:
    stages = [s for s in cfg.stages_of(MainStatus.OPPORTUNITY) if s.stage_type == StageType.OPEN.value]
    by_stage = []
    for s in stages:
        hits = [r for r in rows if r.si.sub_stage_id == s.id]
        if not s.is_active and not hits:
            continue
        by_stage.append(Bucket(key=str(s.id), label=s.name, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                               color=s.color, probability=s.probability, funnel_code=s.funnel_code,
                               drill=f.drill(main_status="Opportunity", state="active", sub_stage_id=s.id)))
    by_code = []
    for code in (FunnelCode.L3, FunnelCode.L2, FunnelCode.L1):
        hits = [r for r in rows if r.funnel == code.value]
        by_code.append(Bucket(key=code.value, label=code.value, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                              drill=f.drill(main_status="Opportunity", state="active", funnel_code=code.value)))
    return by_stage, by_code


def forecast_buckets(rows: list[Row], quarters: list[Period], f: DashFilters) -> list[Bucket]:
    out = []
    for p in quarters:
        hits = [r for r in rows if in_period(r.si.expected_close_date, p)]
        out.append(Bucket(key=p.key, label=p.label, count=len(hits), value=_sum(hits), weighted=_sum(hits, True),
                          drill=f.drill(main_status="Opportunity", state="active", expected_period=p.key)))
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
    """Open pipeline under the filters; a selected quarter keeps only records expected to close in it."""
    rows = await pipeline_rows(db, cfg, scope, f)
    if f.quarter:
        period, _ = resolve_period(cfg, f)
        rows = [r for r in rows if in_period(r.si.expected_close_date, period)]
    return rows


def _list_drill(f: DashFilters, quarters: list[Period], **extra) -> dict[str, str]:
    expected = quarters[f.quarter - 1].key if f.quarter else None
    return f.drill(main_status="Opportunity", state="active", expected_period=expected, **extra)


def quarter_forecasts(
    open_rows: list[Row], won_rows: list[Row], quarters: list[Period], f: DashFilters,
    targets: list[float | None], today: date,
) -> list[QuarterForecast]:
    out = []
    for p, target in zip(quarters, targets, strict=True):
        hits = [r for r in open_rows if in_period(r.si.expected_close_date, p)]
        by_cat = {c: _sum([r for r in hits if r.category == c]) for c in ForecastCategory}
        out.append(QuarterForecast(
            key=p.key, label=p.label, start=p.start.isoformat(), end=p.end.isoformat(),
            is_past=p.end < today, is_current=p.start <= today <= p.end,
            won=_sum([r for r in won_rows if in_period(r.si.actual_close_date, p)]),
            commit=by_cat[ForecastCategory.COMMIT], best_case=by_cat[ForecastCategory.BEST_CASE],
            pipeline=by_cat[ForecastCategory.PIPELINE], weighted=_sum(hits, True), count=len(hits), target=target,
            drill=f.drill(main_status="Opportunity", state="active", expected_period=p.key),
        ))
    return out


def forecast_summary(q: QuarterForecast) -> ForecastSummary:
    forecast = q.won + q.commit
    open_value = q.commit + q.best_case + q.pipeline
    remaining = (q.target - q.won) if q.target is not None else None
    return ForecastSummary(
        **q.model_dump(), forecast=forecast,
        gap=q.target - forecast if q.target is not None else None,
        coverage=open_value / remaining if remaining and remaining > 0 else None,
    )


async def pipeline_dashboard(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters) -> PipelineDashboard:
    period, quarters = resolve_period(cfg, f)
    fy_id = UUID(quarters[0].key.split("|")[0])
    today = date.today()
    all_open = await pipeline_rows(db, cfg, scope, f)
    rows = [r for r in all_open if in_period(r.si.expected_close_date, period)] if f.quarter else all_open
    # Teams are listed whatever team is selected, so the user can switch between them.
    team_rows = await pipeline_base(db, cfg, scope, replace(f, sales_team_id=None))
    closed = await fetch(db, cfg, scope, f, state=InitiativeState.CLOSED)
    won = [r for r in closed if r.stage_type == StageType.WON.value]
    closed_in_period = [r for r in closed if in_period(r.si.actual_close_date, period)]
    won_in_period = [r for r in closed_in_period if r.stage_type == StageType.WON.value]
    lost_in_period = [r for r in closed_in_period if r.stage_type == StageType.LOST.value]

    index = await target_index(db, cfg, {fy_id})
    basis = resolve_target(index, filter_signature(f), scope, fy_slots(quarters))
    targets = [basis.amount(index, [(fy_id, i)]) for i in range(1, 5)]
    quarter_rows = quarter_forecasts(all_open, won, quarters, f, targets, today)
    # The selected quarter, else the current one when it is in the FY, else Q1.
    current = cfg.quarter_of(today)
    forecast_q = period if f.quarter else next((q for q in quarters if current and q.key == current.key), quarters[0])
    hero = forecast_summary(quarter_rows[_quarter_index(quarters, forecast_q.key) - 1])

    over_90 = [r for r in rows if si_svc.days_open(r.si, today) > si_svc.LONG_OPEN_DAYS]
    funnel, codes = funnel_buckets(cfg, rows, f)
    attention = sorted((r for r in rows if r.needs_attention(today)), key=lambda r: -r.value)
    no_date = [r for r in all_open if r.si.expected_close_date is None]
    open_drill = _list_drill(f, quarters)
    team_name = {str(t.id): t.name for t in cfg.teams.values()}
    return PipelineDashboard(
        reporting_currency=REPORTING_CURRENCY, period_label=period.label, period_start=period.start.isoformat(),
        period_end=period.end.isoformat(), forecast_quarter_label=forecast_q.label,
        target_note=basis.note, target_basis=basis.kind,
        kpis=[
            Kpi(key="open", label="Open Opportunities", value=len(rows), kind="count", drill=open_drill),
            Kpi(key="pipeline", label="Total Pipeline Value", value=_sum(rows), drill=open_drill),
            Kpi(key="weighted", label="Weighted Pipeline", value=_sum(rows, True), drill=open_drill),
            Kpi(key="forecast", label="Quarterly Forecast", value=hero.weighted, hint=forecast_q.label, drill=hero.drill),
            Kpi(key="over90", label="Open Over 90 Days", value=len(over_90), kind="count",
                drill=_list_drill(f, quarters, long_open="true")),
            Kpi(key="avg_deal", label="Average Deal Size", value=_sum(rows) / len(rows) if rows else None,
                drill=open_drill),
            Kpi(key="largest", label="Largest Opportunity", value=max((r.value for r in rows), default=None),
                drill=open_drill),
            Kpi(key="past_due", label="Past Expected Close", kind="count",
                value=sum(1 for r in rows if r.overdue_days(today) is not None)),
        ],
        hero=hero,
        quarters=quarter_rows,
        funnel=funnel, funnel_codes=codes,
        closed=[
            Bucket(key="won", label="Closed Won", count=len(won_in_period), value=_sum(won_in_period),
                   drill=f.drill(state="won", closed_period=period.key)),
            Bucket(key="lost", label="Closed Lost", count=len(lost_in_period), value=_sum(lost_in_period),
                   drill=f.drill(state="lost", closed_period=period.key)),
        ],
        by_team=group_by(team_rows, lambda r: str(r.si.sales_team_id or ""), lambda k: team_name.get(k, "No team"),
                         lambda k: _list_drill(f, quarters, sales_team_id=k or None)),
        ageing=ageing_buckets(rows, f),
        no_close_date=Bucket(key="none", label="No expected close date", count=len(no_date), value=_sum(no_date),
                             weighted=_sum(no_date, True),
                             drill=f.drill(main_status="Opportunity", state="active", no_close_date="true")),
        attention=await deal_rows(db, cfg, attention[:5]),
        attention_count=len(attention),
        list_drill=open_drill,
    )


_SORTS = {
    PipelineSort.VALUE: lambda r: (-r.value,),
    PipelineSort.CLOSE: lambda r: (r.si.expected_close_date is None, r.si.expected_close_date or date.max, -r.value),
    PipelineSort.DAYS: lambda r: (-r.days, -r.value),
}


async def pipeline_opportunities(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters, *, sub_stage_id: UUID | None,
    ageing: AgeingBucket | None, attention: bool, sort: PipelineSort, page: PaginationParams,
    long_open: bool = False,
) -> Page[DealRow]:
    """The dashboard's opportunity list: the dashboard's rows narrowed by the picked stage, ageing bucket or
    needs-attention flag. Sorted and paged here so the client never receives the whole pipeline."""
    today = date.today()
    rows = [
        r for r in await pipeline_base(db, cfg, scope, f)
        if (sub_stage_id is None or r.si.sub_stage_id == sub_stage_id)
        and (ageing is None or si_svc.ageing_bucket(r.days) == ageing)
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
    structure needed to roll them up (regions under a geography, members under a team)."""

    by_signature: dict[tuple, dict[tuple[UUID, int], float]]
    region_geography: dict[UUID, UUID] = field(default_factory=dict)
    team_members: dict[UUID, set[UUID]] = field(default_factory=dict)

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


def signature(geography_id=None, region_id=None, salesperson_id=None, sales_team_id=None, classes: dict | None = None) -> tuple:
    return (geography_id, region_id, salesperson_id, sales_team_id, tuple(sorted((classes or {}).items())))


NO_FILTER = signature()


@dataclass
class TargetBasis:
    """Which targets make up the Sales Target for one filter combination (docs/REQUIREMENTS.md, Target roll-up).
    Resolved once per FY so every quarter, the period total and the pace use the same targets."""

    kind: str  # exact | company | salesperson | team | region | geography | classification | people | none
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
    person filter (salesperson, then team) wins, then region, geography, classification; the other filters then
    narrow the bookings only. The first candidate with a target anywhere in the FY is used."""
    geo, reg, person, team, classes = sig
    candidates: list[tuple[str, list[tuple], str]] = []
    if sig != NO_FILTER:
        candidates.append(("exact", [sig], "Sales Target is the target defined for exactly this filter combination."))
    if person:
        candidates.append(("salesperson", [signature(salesperson_id=person)], "Sales Target is the salesperson's own target."))
    if team:
        members = sorted(index.team_members.get(team, set()))
        candidates.append(("team", [signature(salesperson_id=m) for m in members],
                           "Sales Target rolls up the salesperson targets of the team's members (there are no team targets)."))
    if reg:
        candidates.append(("region", [signature(region_id=reg)], "Sales Target is the region's target."))
    if geo:
        regions = [s for s in index.of_dimension(1) if index.region_geography.get(s[1]) == geo]
        candidates.append(("geography", [signature(geography_id=geo)], "Sales Target is the geography's target."))
        candidates.append(("geography", regions, "Sales Target rolls up the targets of the geography's regions."))
    if len(classes) == 1:
        candidates.append(("classification", [signature(classes=dict(classes))],
                           "Sales Target is the classification value's target."))
    if sig == NO_FILTER and scope.is_oversight:
        candidates += [
            ("company", index.of_dimension(0), "Sales Target is the company target: the sum of the geography targets."),
            ("company", index.of_dimension(1), "Sales Target is the company target: the sum of the region targets."),
            ("company", index.of_dimension(2), "Sales Target is the company target: the sum of the salesperson targets."),
        ]
    elif sig == NO_FILTER:
        candidates.append(("people", [signature(salesperson_id=p) for p in sorted(scope.people)],
                           "Sales Target rolls up the salesperson targets of the people in your view."))
    narrowed = sum(1 for v in (geo, reg, person, team) if v) + len(classes) > 1
    for kind, sigs, note in candidates:
        if index.sum_of(sigs, fy_slots) is not None:
            if narrowed and kind != "exact":
                note += " The other filters narrow the bookings only."
            return TargetBasis(kind, note, sigs)
    return TargetBasis("none", "No target is defined for this selection or anything under it.", [])


async def target_index(db: AsyncSession, cfg: ConfigSnapshot, fy_ids: set[UUID]) -> TargetIndex:
    """Targets are single-dimension (no team targets), so a signature carries one value."""
    targets = list((await db.execute(select(Target).where(Target.fy_id.in_(fy_ids)))).scalars())
    index: dict[tuple, dict[tuple[UUID, int], float]] = {}
    for t in targets:
        classes = {t.classification_id: t.classification_value_id} if t.classification_value_id else {}
        sig = signature(t.geography_id, t.region_id, t.salesperson_id, None, classes)
        slot = index.setdefault(sig, {})
        slot[(t.fy_id, t.quarter)] = slot.get((t.fy_id, t.quarter), 0) + cfg.to_usd(t.target_value, t.currency)
    members: dict[UUID, set[UUID]] = {}
    for team_id, user_id in (await db.execute(select(SalesTeamMember.team_id, SalesTeamMember.user_id))).tuples():
        members.setdefault(team_id, set()).add(user_id)
    return TargetIndex(by_signature=index, region_geography={r.id: r.geography_id for r in cfg.regions.values()},
                       team_members=members)


def filter_signature(f: DashFilters, **override) -> tuple:
    values = {"geography_id": f.geography_id, "region_id": f.region_id, "salesperson_id": f.owner_id,
              "sales_team_id": f.sales_team_id, "classes": f.classifications, **override}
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
    team's members, everyone with a target (oversight) or the people in the caller's view."""
    if f.owner_id:
        return {f.owner_id}
    if f.sales_team_id:
        return set(index.team_members.get(f.sales_team_id, set()))
    if scope.is_oversight:
        return {s[2] for s in index.of_dimension(2)}
    return set(scope.people)


def teams_under(cfg: ConfigSnapshot, f: DashFilters, scope: Scope) -> set[UUID]:
    """Teams the Teams tab lists even without a closure."""
    if f.sales_team_id:
        return {f.sales_team_id}
    if scope.is_oversight:
        return {t.id for t in cfg.teams.values() if t.is_active}
    return set(scope.managed_team_ids)


def attainment_rows(closed: list[Row], keys: set[str], key_fn, label_fn, sub_fn, target_fn) -> list[AttainmentRow]:
    out = []
    for k in keys | {key_fn(r) for r in closed}:
        mine = [r for r in closed if key_fn(r) == k]
        won, lost = _won(mine), _lost(mine)
        booked = _sum(won)
        out.append(AttainmentRow(
            key=k, label=label_fn(k), sub=sub_fn(k, mine), target=target_fn(k), booked=booked, won=len(won),
            lost=len(lost), win_rate=pct(len(won), len(mine)) if mine else None,
            avg_deal=booked / len(won) if won else None,
        ))
    # Best attainment first; rows without a target after, by bookings.
    return sorted(out, key=lambda a: (a.target is None, -(a.booked / a.target) if a.target else -a.booked))


async def performance_dashboard(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters) -> PerformanceDashboard:
    period, quarters = resolve_period(cfg, f)
    fy_id = UUID(quarters[0].key.split("|")[0])
    fy = cfg.fy(fy_id)
    today = date.today()
    previous = next((p for p in reversed(cfg.financial_years) if p.end_date < fy.start_date), None)
    index = await target_index(db, cfg, {fy_id} | ({previous.id} if previous else set()))
    sig = filter_signature(f)
    closed_all = await fetch(db, cfg, scope, f, state=InitiativeState.CLOSED)
    won_all = _won(closed_all)
    closed = [r for r in closed_all if in_period(r.si.actual_close_date, period)]
    won, lost = _won(closed), _lost(closed)
    booked = _sum(won)
    slots, all_slots = period_slots(period, quarters), fy_slots(quarters)
    basis = resolve_target(index, sig, scope, all_slots)
    target = basis.amount(index, slots)
    won_drill = f.drill(state="won", closed_period=period.key)
    lost_drill = f.drill(state="lost", closed_period=period.key)

    elapsed, total_days, remaining = _pace(period, today)
    quarterly = []
    for i, q in enumerate(quarters, start=1):
        q_won = [r for r in won_all if in_period(r.si.actual_close_date, q)]
        quarterly.append(PeriodBucket(
            key=q.key, label=q.label, count=len(q_won), value=_sum(q_won), target=basis.amount(index, [(fy_id, i)]),
            drill=f.drill(state="won", closed_period=q.key), start=q.start.isoformat(), end=q.end.isoformat(),
            is_past=q.end < today, is_current=q.start <= today <= q.end,
        ))

    previous_quarterly: list[Bucket] = []
    previous_to_date = None
    if previous:
        previous_quarters = fy_quarters(previous)
        for q in previous_quarters:
            q_won = [r for r in won_all if in_period(r.si.actual_close_date, q)]
            previous_quarterly.append(Bucket(key=q.key, label=q.label, count=len(q_won), value=_sum(q_won),
                                             drill=f.drill(state="won", closed_period=q.key)))
        # The same stretch of last year: same quarter (or the whole FY), same number of elapsed days.
        same_start = previous_quarters[f.quarter - 1].start if f.quarter else previous.start_date
        window = Period(key="", label="", start=same_start, end=same_start + timedelta(days=elapsed - 1))
        previous_to_date = _sum([r for r in won_all if elapsed and in_period(r.si.actual_close_date, window)])

    people = people_under(index, f, scope)
    names = await user_names(db, list({r.si.owner_id for r in closed} | people))
    team_name = {str(t.id): t.name for t in cfg.teams.values()}

    def owner_team(_k: str, mine: list[Row]) -> str:
        teams = [team_name.get(str(r.si.sales_team_id), "") for r in mine if r.si.sales_team_id]
        return max(set(teams), key=teams.count) if teams else ""

    def team_people(_k: str, mine: list[Row]) -> str:
        n = len({r.si.owner_id for r in mine})
        return f"{n} salesperson" if n == 1 else f"{n} salespeople"

    def row_target(**override) -> float | None:
        return resolve_target(index, filter_signature(f, **override), scope, all_slots).amount(index, slots)

    by_person = attainment_rows(
        closed, {str(k) for k in people}, lambda r: str(r.si.owner_id),
        lambda k: names.get(UUID(k), ""), owner_team, lambda k: row_target(salesperson_id=UUID(k)),
    )
    by_team = attainment_rows(
        closed, {str(k) for k in teams_under(cfg, f, scope)}, lambda r: str(r.si.sales_team_id or ""),
        lambda k: team_name.get(k, "No team"), team_people, lambda k: row_target(sales_team_id=UUID(k)) if k else None,
    )
    loss = group_by(lost, lambda r: str(r.si.loss_reason_id or ""), lambda k: cfg.lookup_label(UUID(k)) if k else "Not recorded",
                    lambda k: f.drill(state="lost", closed_period=period.key, loss_reason_id=k or None))
    closed_count = len(won) + len(lost)
    lost_value = _sum(lost)
    return PerformanceDashboard(
        reporting_currency=REPORTING_CURRENCY, period_label=period.label, period_start=period.start.isoformat(),
        period_end=period.end.isoformat(),
        target_note=basis.note, target_basis=basis.kind,
        elapsed_pct=round(elapsed / total_days * 100, 1), days_remaining=remaining,
        expected_to_date=expected_by_today(
            [(q, b.target) for q, b in zip(quarters, quarterly, strict=True) if b.target is not None and in_period(q.start, period)],
            today,
        ) if target is not None else None,
        kpis=[
            Kpi(key="booked", label="Booking Achievement", value=booked, drill=won_drill),
            Kpi(key="target", label="Sales Target", value=target),
            Kpi(key="achievement", label="Achievement %", value=pct(booked, target), kind="pct"),
            Kpi(key="variance", label="Target Variance", value=booked - target if target is not None else None),
            Kpi(key="won", label="Opportunities Won", value=len(won), kind="count", drill=won_drill),
            Kpi(key="lost", label="Opportunities Lost", value=len(lost), kind="count", drill=lost_drill),
            Kpi(key="win_rate", label="Win Rate", value=pct(len(won), closed_count) if closed_count else None, kind="pct"),
            Kpi(key="avg_deal", label="Average Deal Size", value=booked / len(won) if won else None, drill=won_drill),
            Kpi(key="lost_value", label="Lost Value", value=lost_value, drill=lost_drill),
            Kpi(key="win_rate_value", label="Win Rate by Value", kind="pct",
                value=pct(booked, booked + lost_value) if closed_count else None),
            Kpi(key="largest_win", label="Largest Win", value=max((r.value for r in won), default=None), drill=won_drill),
        ],
        quarterly=quarterly, previous_fy_label=previous.label if previous else None,
        previous_quarterly=previous_quarterly, previous_to_date=previous_to_date,
        by_salesperson=by_person, by_team=by_team,
        won_lost=[
            Bucket(key="won", label="Won", count=len(won), value=booked, drill=won_drill),
            Bucket(key="lost", label="Lost", count=len(lost), value=lost_value, drill=lost_drill),
        ],
        loss_reasons=sorted(loss, key=lambda b: -b.value),
    )


async def performance_closed(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: DashFilters, *, outcome: ClosedOutcome | None,
    loss_reason_id: UUID | None, page: PaginationParams,
) -> Page[ClosedRow]:
    """The closed records behind the Sales Performance figures, newest closure first, paged here."""
    period, _ = resolve_period(cfg, f)
    rows = [
        r for r in await fetch(db, cfg, scope, f, state=InitiativeState.CLOSED)
        if in_period(r.si.actual_close_date, period)
        and (outcome is None or (r.stage_type == StageType.WON.value) == (outcome == ClosedOutcome.WON))
        and (loss_reason_id is None or r.si.loss_reason_id == loss_reason_id)
    ]
    rows.sort(key=lambda r: (r.si.actual_close_date, r.value), reverse=True)
    chunk = rows[page.skip : page.skip + page.limit]
    names = await user_names(db, [r.si.owner_id for r in chunk])
    accounts = dict((await db.execute(select(Account.id, Account.name).where(
        Account.id.in_({r.si.account_id for r in chunk})
    ))).tuples().all()) if chunk else {}
    items = [
        ClosedRow(
            id=r.si.id, code=r.si.code, name=r.si.name, account_name=accounts.get(r.si.account_id, ""),
            owner_name=names.get(r.si.owner_id, ""),
            sales_team_name=cfg.teams[r.si.sales_team_id].name if r.si.sales_team_id in cfg.teams else "",
            outcome=ClosedOutcome.WON.value if r.stage_type == StageType.WON.value else ClosedOutcome.LOST.value,
            loss_reason=cfg.lookup_label(r.si.loss_reason_id) or None, value=r.value,
            actual_close_date=r.si.actual_close_date.isoformat() if r.si.actual_close_date else None,
        )
        for r in chunk
    ]
    return Page[ClosedRow](items=items, total=len(rows), skip=page.skip, limit=page.limit)


# --- Sales Initiative funnel (list "Funnel" view) ---------------------------------------
# Decision 2026-11-03 (redesign): "reached" comes from stage history. Stages may be skipped,
# so an initiative reached a band when its FURTHEST stage ever recorded is that band or a
# later one (monotonic: a funnel never widens). Lost and discontinued records count up to the
# band they reached and are reported separately; they are never "here now".

FUNNEL_BANDS: list[tuple[str, str, dict[str, str]]] = [
    ("prospect", "Prospect", {"state": "open", "main_status": "Prospect"}),
    ("lead", "Lead", {"state": "open", "main_status": "Lead"}),
    ("l3", "Opportunity · L3", {"state": "open", "funnel_code": "L3"}),
    ("l2", "Opportunity · L2", {"state": "open", "funnel_code": "L2"}),
    ("l1", "Opportunity · L1", {"state": "open", "funnel_code": "L1"}),
    ("won", "Closed won", {"state": "won"}),
]
_WON_BAND = len(FUNNEL_BANDS) - 1


def funnel_band(cfg: ConfigSnapshot, sub_stage_id: UUID) -> int | None:
    """Band index of a sub-stage; None for Closed Lost (no position in the funnel)."""
    stage = cfg.sub_stages.get(sub_stage_id)
    if stage is None or stage.stage_type == StageType.LOST.value:
        return None
    if stage.stage_type == StageType.WON.value:
        return _WON_BAND
    if stage.main_status == MainStatus.PROSPECT.value:
        return 0
    if stage.main_status == MainStatus.LEAD.value:
        return 1
    return {FunnelCode.L2.value: 3, FunnelCode.L1.value: 4}.get(stage.funnel_code or "", 2)


async def initiative_funnel(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: si_svc.InitiativeFilters, today: date | None = None) -> dict:
    today = today or date.today()
    # The funnel spans every stage, so the list's stage / state filters don't apply here.
    f = replace(f, state=None, main_status=None, sub_stage_id=None, funnel_code=None, attention=False)
    conditions = si_svc.scoped_conditions(cfg, scope, f)
    rows = list((await db.execute(select(SalesInitiative).where(*conditions))).scalars())
    furthest: dict[UUID, int] = {}
    history = await db.execute(
        select(InitiativeHistory.initiative_id, InitiativeHistory.to_sub_stage_id)
        .where(InitiativeHistory.initiative_id.in_(select(SalesInitiative.id).where(*conditions)))
    )
    for si_id, stage_id in history.tuples():
        band = funnel_band(cfg, stage_id)
        if band is not None:
            furthest[si_id] = max(furthest.get(si_id, -1), band)

    n = len(FUNNEL_BANDS)
    reached = [0] * n
    now_count, now_value = [0] * n, [0.0] * n
    now_days: list[list[int]] = [[] for _ in range(n)]
    won = lost = disposed = 0
    won_value = lost_value = open_value = open_weighted = 0.0
    open_days: list[int] = []
    attention = 0
    for si in rows:
        usd = cfg.to_usd(si.estimated_value, si.currency)
        current = funnel_band(cfg, si.sub_stage_id)
        top = max(furthest.get(si.id, -1), -1 if current is None else current)
        for k in range(top + 1):
            reached[k] += 1
        stage_type = cfg.stage(si.sub_stage_id).stage_type
        days = max((today - si.stage_effective_date).days, 0)
        if stage_type == StageType.WON.value:
            won += 1
            won_value += usd
            now_count[_WON_BAND] += 1
            now_value[_WON_BAND] += usd
        elif stage_type == StageType.LOST.value:
            lost += 1
            lost_value += usd
        elif si.disposition is not None:
            disposed += 1
        elif current is not None:
            now_count[current] += 1
            now_value[current] += usd
            now_days[current].append(days)
            open_value += usd
            open_weighted += usd * si.probability / 100
            open_days.append(days)
            attention += si_svc.needs_attention(cfg, si, today)

    def avg(values: list[int]) -> int | None:
        return round(sum(values) / len(values)) if values else None

    bands = [
        {
            "key": key, "label": label, "reached": reached[k],
            "conversion": (reached[k + 1] / reached[k] if reached[k] else 0.0) if k < n - 1 else None,
            "now_count": now_count[k], "now_value_usd": now_value[k],
            "avg_days_in_stage": avg(now_days[k]) if k < _WON_BAND else None, "drill": drill,
        }
        for k, (key, label, drill) in enumerate(FUNNEL_BANDS)
    ]
    return {
        "bands": bands, "won_count": won, "won_value_usd": won_value, "lost_count": lost, "lost_value_usd": lost_value,
        "win_rate": won / (won + lost) if won + lost else None, "discontinued_count": disposed,
        "open_count": sum(now_count[:_WON_BAND]), "open_value_usd": open_value, "open_weighted_usd": open_weighted,
        "avg_days_in_stage": avg(open_days), "attention_count": attention,
    }
