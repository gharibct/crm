from datetime import date
from uuid import UUID

from pydantic import BaseModel

from app.schemas.analysis import Facet, QuarterKpi, SummaryRow


class LeadSummary(BaseModel):
    """Lead Insights: the number of leads (always a count), by created date."""

    fy_label: str  # the period in words
    total: float  # leads under the filters
    prior_total: float | None  # the same filters in the previous financial year
    prior_label: str | None
    quarters: list[QuarterKpi]
    group_by: str
    group_label: str
    quarter_totals: list[float]  # Q1..Q4 over every row (the Total line)
    rows: list[SummaryRow]
    others: int = 0  # values beyond the first rows, summed into the last "Others" row
    facets: list[Facet]


class LeadRecord(BaseModel):
    id: UUID
    code: str
    name: str
    account: str
    owner: str
    stage: str
    lead_type: str
    lead_source: str
    status: str
    created: date
    converted_opportunity_id: UUID | None
