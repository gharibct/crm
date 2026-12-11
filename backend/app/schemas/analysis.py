from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import AnalysisOutput


class FacetValue(BaseModel):
    value: str  # id, code or "none"
    label: str
    total: float  # the output under every other filter (server use; not displayed)
    selected: bool = False
    # False: nothing under the other filters (or the filter doesn't apply to this output). Every value is listed
    # anyway and the screen disables it (user decision 2026-12-11: never hide filter values).
    available: bool = True
    # The master record (year, geography, region, user, list value, classification value) is active. The screen
    # lists active values and shows the inactive ones on request (user decision 2026-12-11).
    active: bool = True


class Facet(BaseModel):
    key: str  # fy, quarter, ..., cls:<classification id>
    label: str
    code: str | None = None  # the classification's code (cls:* only), e.g. SBU
    values: list[FacetValue]
    more: int = 0  # values left out of a long list (search narrows it)
    applies: bool = True  # False: the filter does not apply to this output (e.g. Outcome for Lead Count)


class QuarterKpi(BaseModel):
    quarter: int
    label: str
    total: float
    selected: bool


class SummaryRow(BaseModel):
    value: str
    label: str
    total: float
    share: float | None  # of the grand total, 0..100; None for counts split over several values
    quarters: list[float]  # Q1..Q4 of the financial year(s); an excluded quarter is 0
    target: float | None = None
    achievement_pct: float | None = None
    variance: float | None = None


class AnalysisSummary(BaseModel):
    output: AnalysisOutput
    is_count: bool
    reporting_currency: str
    fy_label: str  # the period in words
    total: float
    deals: int  # distinct opportunities (leads for Lead Count) behind the total
    prior_total: float | None  # the same filters in the previous financial year (one year selected)
    prior_label: str | None
    quarters: list[QuarterKpi]  # one year selected: its four quarters
    group_by: str
    group_label: str
    quarter_totals: list[float]  # Q1..Q4 over every row (the Total line)
    rows: list[SummaryRow]
    others: int = 0  # values beyond the first rows, summed into the last "Others" row
    has_targets: bool  # the target overlay applies (won value grouped by a target dimension)
    facets: list[Facet]


class AnalysisRecord(BaseModel):
    id: UUID
    kind: str  # opportunity | lead
    code: str
    name: str
    account: str
    owner: str
    stage: str
    funnel: str | None
    outcome: str | None
    value_usd: float
    amount: float  # what the record adds to the output under the filters (1 for counts)
    probability: int | None
    expected_close: date | None
    actual_close: date | None
    created: date


class SavedViewIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    filters: dict[str, str | list[str]]


class SavedViewUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    filters: dict[str, str | list[str]] | None = None


class SavedViewRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    filters: dict[str, str | list[str]]
    updated_at: datetime
