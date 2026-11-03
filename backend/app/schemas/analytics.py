from datetime import date
from uuid import UUID

from pydantic import BaseModel


class PipelineSummary(BaseModel):
    open_value: float = 0
    weighted_value: float = 0
    open_count: int = 0
    won_value: float = 0
    won_count: int = 0
    lost_value: float = 0
    lost_count: int = 0


class StageBucket(BaseModel):
    stage_id: UUID
    name: str
    color: str
    count: int
    value: float
    weighted: float


class QuarterBucket(BaseModel):
    key: str  # usable as the `quarter` filter of /opportunities
    label: str
    open: float
    weighted: float
    won: float


class BreakdownRow(BaseModel):
    key: str  # value id / user id / unit id, or "none"
    label: str
    open: float
    weighted: float
    won: float
    count: int


class DealRow(BaseModel):
    id: UUID
    code: str
    name: str
    account_name: str
    owner_name: str
    stage_name: str
    stage_color: str
    value_base: float
    expected_close_date: date | None = None
    reason: str | None = None  # "overdue" | "no_close_date" | "closing_soon"


class PipelineAnalytics(BaseModel):
    summary: PipelineSummary
    by_stage: list[StageBucket]
    by_quarter: list[QuarterBucket]
    breakdown: list[BreakdownRow]
    top_open: list[DealRow]
    attention: list[DealRow]


class ReportColumn(BaseModel):
    key: str
    label: str
    kind: str = "text"  # text | number | money | pct


class ReportKpi(BaseModel):
    label: str
    value: str
    sub: str | None = None


class ReportResult(BaseModel):
    """A generic table so the frontend renders every report the same way. Each
    row's `drill` is a set of /opportunities filter params, if it has one."""

    title: str
    description: str
    kpis: list[ReportKpi]
    columns: list[ReportColumn]
    rows: list[dict]
    chart_keys: list[str] = []
    options: list[dict] = []  # selectable "by" values, when the report has them
