from uuid import UUID

from pydantic import BaseModel


class Bucket(BaseModel):
    """One category of a chart / table: label, figures (USD) and the initiative-list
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
    name: str
    account_name: str
    owner_name: str
    sales_team_name: str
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
    # Why it needs attention (initiatives.attention_flags): no_next_step | past_close | stale_stage | long_open
    attention_flags: list[str] = []


class QuarterForecast(BaseModel):
    """One fiscal quarter: bookings so far plus open pipeline expected to close in it, by forecast category."""

    key: str  # '<fy id>|Q<n>'
    label: str
    start: str
    end: str
    is_past: bool
    is_current: bool
    won: float = 0  # Closed Won, by actual close date
    commit: float = 0
    best_case: float = 0
    pipeline: float = 0
    weighted: float = 0  # open records expected to close in the quarter (the spec's Quarterly Forecast)
    count: int = 0  # open records expected to close in the quarter
    target: float | None = None  # rolled-up target; None = no target for this selection or anything under it
    drill: dict[str, str] = {}


class ForecastSummary(QuarterForecast):
    """The headline quarter (selected, else current): forecast = won + commit."""

    forecast: float = 0
    gap: float | None = None  # target - forecast; negative = ahead
    coverage: float | None = None  # open pipeline in the quarter / (target - won)


class PipelineDashboard(BaseModel):
    reporting_currency: str
    period_label: str
    period_start: str
    period_end: str
    forecast_quarter_label: str
    target_note: str = ""  # which targets make up the quarter targets (services/analytics.resolve_target)
    target_basis: str = "none"
    kpis: list[Kpi]
    hero: ForecastSummary
    quarters: list[QuarterForecast]  # every quarter of the FY; ignores the quarter filter
    funnel: list[Bucket]  # by open Opportunity sub-stage
    funnel_codes: list[Bucket]  # L3 / L2 / L1 (Sales Initiatives funnel view)
    closed: list[Bucket]  # Closed Won / Closed Lost in the period, reported separately
    by_team: list[Bucket]  # every team, ignoring the team filter, so a team can be picked
    ageing: list[Bucket]
    no_close_date: Bucket
    attention: list[DealRow]  # largest records needing attention (max 5)
    attention_count: int
    list_drill: dict[str, str]  # Sales Initiative list query for the open pipeline under these filters


class PeriodBucket(Bucket):
    """A fiscal quarter's bookings (value) against its applicable target."""

    start: str
    end: str
    is_past: bool
    is_current: bool


class AttainmentRow(BaseModel):
    """One team or salesperson: bookings and win / loss in the period against that dimension's own target."""

    key: str  # team / user id
    label: str
    sub: str = ""  # teams: "N salespeople"; salespeople: their team
    target: float | None = None
    booked: float = 0
    won: int = 0
    lost: int = 0
    win_rate: float | None = None
    avg_deal: float | None = None


class ClosedRow(BaseModel):
    id: UUID
    code: str
    name: str
    account_name: str
    owner_name: str
    sales_team_name: str
    outcome: str  # won | lost
    loss_reason: str | None = None
    value: float
    actual_close_date: str | None = None


class PerformanceDashboard(BaseModel):
    reporting_currency: str
    period_label: str
    period_start: str
    period_end: str
    target_note: str  # which targets make up the Sales Target (services/analytics.resolve_target)
    target_basis: str = "none"  # exact | company | salesperson | team | region | geography | classification | people | none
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
    by_team: list[AttainmentRow]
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
    rows: list[dict]  # may carry "_link" (record URL) and "_drill" (initiative-list query)
    kpis: list[Kpi] = []
    truncated: bool = False


class ReportInfo(BaseModel):
    id: str
    title: str
    description: str
    group: str
    params: list[str] = []


class FunnelBand(BaseModel):
    """One band of the Sales Initiative funnel (Prospect, Lead, L3, L2, L1, Closed won)."""

    key: str
    label: str
    reached: int  # initiatives whose furthest stage (from stage history) is this band or later
    conversion: float | None = None  # reached in the next band / reached here; None for the last band
    now_count: int  # currently in this band (open, or won for the last band)
    now_value_usd: float
    avg_days_in_stage: int | None = None  # open records here now
    drill: dict[str, str] = {}  # list filters for "in this band now"


class InitiativeFunnel(BaseModel):
    """GET /dashboards/initiative-funnel: reached per band and conversion from stage history,
    over the caller's scope and the list's filters (stage / state filters ignored)."""

    bands: list[FunnelBand]
    won_count: int
    won_value_usd: float
    lost_count: int
    lost_value_usd: float
    win_rate: float | None = None  # won / (won + lost), by count
    discontinued_count: int
    open_count: int
    open_value_usd: float
    open_weighted_usd: float
    avg_days_in_stage: int | None = None
    attention_count: int
