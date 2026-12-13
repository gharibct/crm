"""What the LLM may return for each question type (docs/AI_ASSISTANT.md 8.3 / 8.4): words, never ids. Every field is
optional (null = "not said", the backend applies the default) except the account of an account snapshot.

The JSON schema the model is constrained by is generated from these models (schema.py), so schema and validation
never drift. Enums stay small and explicit; free text only for names (account, person, geography, region,
classification value, lead source / type, financial year), which resolve.py matches inside the caller's scope."""

from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Measure(StrEnum):
    """Default sales (decision D4); revenue / billing / recognised revenue in the question switch it."""

    SALES = "sales"
    REVENUE = "revenue"


class RelativePeriod(StrEnum):
    THIS_QUARTER = "this_quarter"
    LAST_QUARTER = "last_quarter"
    NEXT_QUARTER = "next_quarter"
    THIS_MONTH = "this_month"
    LAST_MONTH = "last_month"
    THIS_FY = "this_fy"
    LAST_FY = "last_fy"
    NEXT_FY = "next_fy"
    YTD = "ytd"


class Period(Strict):
    """Either `relative`, or an explicit financial year / quarter / month (default this quarter, decision D5)."""

    relative: RelativePeriod | None = Field(default=None, description="A period relative to today.")
    fy: str | None = Field(default=None, description="A financial year label from the allowed list, e.g. FY26-27.")
    quarter: int | None = Field(default=None, ge=1, le=4, description="Financial-year quarter 1-4.")
    month: int | str | None = Field(default=None, description="Calendar month: name (May) or number (5 = May).")


class WhoKind(StrEnum):
    ME = "me"
    MY_TEAM = "my_team"
    EVERYONE = "everyone"
    PERSON = "person"


class Who(Strict):
    kind: WhoKind
    name: str | None = Field(default=None, description="The person's name, only when kind is person.")


class ClassificationParam(Strict):
    code: str = Field(description="A classification code from the allowed list, e.g. SBU.")
    value: str = Field(description="One of that classification's values.")


# Sales Insights group keys by the words the LLM uses (a classification code groups by that classification).
SALES_GROUP_BY: dict[str, str] = {
    "salesperson": "owner", "manager": "manager", "geography": "geography", "region": "region", "account": "account",
    "quarter": "quarter", "month": "month", "funnel": "funnel", "business_category": "business_category",
    "lead_source": "lead_source",
}


class SalesPerformanceParams(Strict):
    """S1: won value (sales) or revenue in a period."""

    measure: Measure | None = None
    period: Period | None = None
    who: Who | None = None
    group_by: str | None = Field(default=None, description="salesperson, manager, geography, region, account, quarter, "
                                                           "month, funnel, business_category, lead_source or a "
                                                           "classification code.")
    geography: str | None = None
    region: str | None = None
    account: str | None = None
    classification: ClassificationParam | None = None

    @field_validator("group_by")
    @classmethod
    def _group_by(cls, v: str | None, info: ValidationInfo) -> str | None:
        if v is None:
            return v
        codes = {c.upper() for c in (info.context or {}).get("classification_codes", ())}
        if v.lower() in SALES_GROUP_BY or v.upper() in codes:
            return v
        raise ValueError(f"group_by must be one of {', '.join([*SALES_GROUP_BY, *sorted(codes)])}")


class FunnelLevel(StrEnum):
    L1 = "L1"  # Commit
    L2 = "L2"  # Best case
    L3 = "L3"  # Pipeline


class PipelineParams(Strict):
    """S2: open pipeline closing (sales) / with revenue (revenue) in a period."""

    measure: Measure | None = None
    period: Period | None = None
    who: Who | None = None
    geography: str | None = None
    region: str | None = None
    account: str | None = None
    classification: ClassificationParam | None = None
    funnel: list[FunnelLevel] | None = Field(default=None, description="L1 = commit, L2 = best case, L3 = pipeline.")


class TargetAchievementParams(Strict):
    """S3: targets against what was achieved."""

    measure: Measure | None = None
    period: Period | None = None
    who: Who | None = None
    geography: str | None = None
    region: str | None = None


class LeadStatusParam(StrEnum):
    OPEN = "open"
    CONVERTED = "converted"
    DISQUALIFIED = "disqualified"
    ANY = "any"


class LeadGroupBy(StrEnum):
    LEAD_SOURCE = "lead_source"
    LEAD_TYPE = "lead_type"
    SALESPERSON = "salesperson"
    STATUS = "status"
    QUARTER = "quarter"
    MONTH = "month"


LEAD_GROUP_KEYS = {LeadGroupBy.LEAD_SOURCE: "lead_source", LeadGroupBy.LEAD_TYPE: "lead_type",
                   LeadGroupBy.SALESPERSON: "owner", LeadGroupBy.STATUS: "status", LeadGroupBy.QUARTER: "quarter",
                   LeadGroupBy.MONTH: "month"}


class LeadSummaryParams(Strict):
    """L1: how many leads were created in a period."""

    period: Period | None = None
    who: Who | None = None
    status: LeadStatusParam | None = Field(default=None, description="'open' only for open leads; 'any' for how many "
                                                                     "leads were received.")
    lead_source: str | None = None
    lead_type: str | None = None
    group_by: LeadGroupBy | None = None


class AccountSnapshotParams(Strict):
    """A1: one account's figures."""

    account: str = Field(min_length=1, description="The account (customer) name as the user wrote it.")


class MySummaryParams(Strict):
    """H1: the caller's Home figures."""


class UnsupportedParams(Strict):
    reason: str | None = Field(default=None, description="Why the question is not supported, in a few words.")
