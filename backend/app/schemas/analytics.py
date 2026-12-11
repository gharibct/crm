from uuid import UUID

from pydantic import BaseModel


class Bucket(BaseModel):
    """One category of a chart / table: label, figures (USD) and the opportunity-list
    query that shows the records behind it (drill-down)."""

    key: str
    label: str
    count: int = 0
    value: float = 0
    weighted: float = 0
    target: float | None = None
    color: str | None = None
    probability: int | None = None  # stage buckets: the sub-stage default probability
    funnel_code: str | None = None  # stage buckets
    value_l0x: float = 0  # won buckets: the L0-X part of value (L0 = value - value_l0x)
    drill: dict[str, str] = {}


class Kpi(BaseModel):
    key: str
    label: str
    value: float | None  # None = N/A
    kind: str = "money"  # money | count | pct
    hint: str = ""
    drill: dict[str, str] = {}


class DealRow(BaseModel):
    id: UUID
    code: str
    legacy_code: str | None = None  # for the grid's Excel export; not shown on screen
    name: str
    account_name: str
    owner_name: str
    manager_name: str  # the owner's reporting manager
    sub_stage_name: str
    funnel_code: str | None = None
    value: float
    probability: int
    weighted: float
    expected_close_date: str | None = None
    days_in_stage: int
    stage_color: str | None = None
    forecast_category: str | None = None  # ForecastCategory
    overdue_days: int | None = None  # expected close date passed by this many days
    days_open: int = 0  # since the record was created
    # Why it needs attention (opportunities.attention_flags): no_next_step | past_close | stale_stage | long_open
    attention_flags: list[str] = []


class QuarterForecast(BaseModel):
    """One fiscal quarter: bookings so far plus open pipeline expected to close in it, by forecast category."""

    key: str  # '<fy id>|Q<n>'
    label: str
    start: str
    end: str
    is_past: bool
    is_current: bool
    won: float = 0  # Closed Won (L0 + L0-X) booked in the quarter under the measure
    won_l0x: float = 0  # its L0-X part; L0 = won - won_l0x
    commit: float = 0
    best_case: float = 0
    pipeline: float = 0
    weighted: float = 0  # open records expected to close in the quarter (the spec's Quarterly Forecast)
    count: int = 0  # open records expected to close in the quarter
    target: float | None = None  # rolled-up target; None = no target for this selection or anything under it
    drill: dict[str, str] = {}


class ForecastSummary(QuarterForecast):
    """Target & forecast headline: the selected quarter, else the whole financial year (decision 2026-12-02;
    was the current quarter). forecast = won + commit. `key` / `label` are the quarter's or the year's."""

    span: str = "quarter"  # "quarter" | "year"
    forecast: float = 0
    gap: float | None = None  # target - forecast; negative = ahead
    coverage: float | None = None  # open pipeline in the period / (target - won)


class PipelineView(BaseModel):
    """Totals of the open deals below the filter row (Pipeline now and the deals table)."""

    count: int
    value: float
    weighted: float
    over90: int
    over90_drill: dict[str, str]


class PipelineDashboard(BaseModel):
    reporting_currency: str
    period_label: str
    period_start: str
    period_end: str
    forecast_quarter_label: str
    # What Pipeline now and the deals table cover: "closing in Q3 FY 2026-27", "with any close date", ...
    close_label: str = ""
    target_note: str = ""  # which targets make up the quarter targets (services/analytics.resolve_target)
    target_basis: str = "none"
    # Header KPIs, above the filter row: every open opportunity in the caller's scope, no filter applied.
    kpis: list[Kpi]
    in_view: PipelineView  # the same totals below the filter row, under the filters
    hero: ForecastSummary
    quarters: list[QuarterForecast]  # every quarter of the FY; ignores the quarter filter
    funnel: list[Bucket]  # by open Opportunity sub-stage
    funnel_codes: list[Bucket]  # L3 / L2 / L1 (Opportunities funnel view)
    closed: list[Bucket]  # Closed Won / Closed Lost in the period, reported separately
    by_owner: list[Bucket]  # every sales owner, ignoring the owner filter, so an owner can be picked
    by_category: list[Bucket] = []  # pipeline mix: Commit / Best case / Pipeline, funnel_code L1 / L2 / L3
    by_geography: list[Bucket] = []  # by the opportunity's geography, largest first
    ageing: list[Bucket]
    outside_fy: Bucket | None = None  # open records expected to close outside the selected FY
    no_close_date: Bucket
    attention: list[DealRow]  # largest records needing attention (max 5)
    attention_count: int
    list_drill: dict[str, str]  # Opportunity list query for the open pipeline under these filters


class PeriodBucket(Bucket):
    """A fiscal quarter's bookings (value) against its applicable target."""

    start: str
    end: str
    is_past: bool
    is_current: bool


class AttainmentRow(BaseModel):
    """One reporting branch or salesperson: bookings and win / loss in the period against that dimension's own target."""

    key: str  # team / user id
    label: str
    sub: str = ""  # teams: "N salespeople"; salespeople: their team
    target: float | None = None
    booked: float = 0
    booked_l0x: float = 0  # the L0-X part of booked
    won: int = 0
    lost: int = 0
    win_rate: float | None = None
    avg_deal: float | None = None


class ClosedRow(BaseModel):
    id: UUID
    code: str
    legacy_code: str | None = None  # for the grid's Excel export; not shown on screen
    name: str
    account_name: str
    owner_name: str
    manager_name: str  # the owner's reporting manager
    outcome: str  # won | lost
    loss_reason: str | None = None
    value: float
    funnel_code: str | None = None  # won rows: L0 or L0-X as booked in the period
    actual_close_date: str | None = None


class PerformanceDashboard(BaseModel):
    reporting_currency: str
    period_label: str
    period_start: str
    period_end: str
    target_note: str  # which targets make up the Sales Target (services/analytics.resolve_target)
    target_basis: str = "none"  # exact | company | salesperson | team | region | geography | classification | people | none
    booked_l0x: float = 0  # the L0-X part of the booked KPI
    # Pace: each quarter's target x share of that quarter elapsed, summed over the period.
    elapsed_pct: float
    days_remaining: int
    expected_to_date: float | None = None
    kpis: list[Kpi]
    quarterly: list[PeriodBucket]  # target vs achievement per quarter (target None = no applicable target)
    previous_fy_label: str | None = None
    previous_quarterly: list[Bucket] = []  # bookings per quarter of the previous FY
    previous_to_date: float | None = None  # bookings in the same stretch of the previous FY
    by_salesperson: list[AttainmentRow]
    by_manager: list[AttainmentRow]  # one row per reporting branch under the viewer (or the filtered manager)
    won_lost: list[Bucket]
    loss_reasons: list[Bucket]


class ReportColumn(BaseModel):
    key: str
    label: str
    kind: str = "text"  # text | money | count | pct | date


class ReportResult(BaseModel):
    id: str
    title: str
    description: str
    reporting_currency: str
    period_label: str = ""
    columns: list[ReportColumn]
    rows: list[dict]  # may carry "_link" (record URL) and "_drill" (opportunity-list query)
    kpis: list[Kpi] = []
    truncated: bool = False


class ReportInfo(BaseModel):
    id: str
    title: str
    description: str
    group: str
    params: list[str] = []


class FunnelBand(BaseModel):
    """One band of a funnel: L3 / L2 / L1 / Closed won for opportunities; each Lead sub-stage and Converted for
    leads."""

    key: str
    label: str
    reached: int  # records whose furthest stage (from stage history) is this band or later
    conversion: float | None = None  # reached in the next band / reached here; None for the last band
    now_count: int  # currently in this band (open, or won for the last band)
    now_value_usd: float
    avg_days_in_stage: int | None = None  # open records here now
    drill: dict[str, str] = {}  # list filters for "in this band now"


class OpportunityFunnel(BaseModel):
    """GET /dashboards/opportunity-funnel: reached per band and conversion from stage history, over the caller's
    scope and the list's filters (stage / state filters ignored). On-hold opportunities count nowhere."""

    bands: list[FunnelBand]
    won_count: int
    won_value_usd: float
    lost_count: int
    lost_value_usd: float
    win_rate: float | None = None  # won / (won + lost), by count
    on_hold_count: int
    open_count: int
    open_value_usd: float
    open_weighted_usd: float
    avg_days_in_stage: int | None = None
    attention_count: int


class LeadFunnel(BaseModel):
    """GET /dashboards/lead-funnel: reached per Lead sub-stage and Converted, from lead stage history."""

    bands: list[FunnelBand]
    converted_count: int
    disqualified_count: int
    conversion_rate: float | None = None  # converted / (converted + disqualified), by count
    open_count: int
    open_value_usd: float  # indicative
    avg_days_in_stage: int | None = None
    attention_count: int


class MatrixColumn(BaseModel):
    key: str
    label: str


class MatrixCell(BaseModel):
    count: int = 0
    value: float = 0  # USD


class MatrixRow(BaseModel):
    kind: str  # row | subtotal | grand
    owner_id: UUID | None = None
    owner: str
    bucket: str  # L3 / L2 / L1 / Hold / L0 / L0-X / Lost, All, or Total
    cells: dict[str, MatrixCell]  # by period key
    total: MatrixCell


class FunnelMatrix(BaseModel):
    """Funnel & Performance Matrix: the pivot and the deals behind it (rows carry "_link")."""

    outcome: str
    grain: str
    all_years: bool
    team: str  # me | team | all (what was applied)
    by_person: bool
    fy_label: str
    reporting_currency: str = "USD"
    periods: list[MatrixColumn]
    pivot: list[MatrixRow]
    detail_columns: list[ReportColumn]
    detail: list[dict]
    deal_count: int
    truncated: bool = False
