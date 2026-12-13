"""The question catalog (docs/AI_ASSISTANT_QUESTIONS.md). Adding a type = a params model, a handler, an entry here and
tests; nothing else changes (section 15)."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel

from app.schemas.enums import AssistantQuestionType as T
from app.services.assistant.handlers import (
    account_snapshot,
    lead_summary,
    my_summary,
    pipeline,
    sales_performance,
    target_achievement,
)
from app.services.assistant.params import (
    AccountSnapshotParams,
    LeadSummaryParams,
    MySummaryParams,
    PipelineParams,
    SalesPerformanceParams,
    TargetAchievementParams,
    UnsupportedParams,
)
from app.services.assistant.schema import SchemaEntry

Handler = Callable[[Any, Any], Awaitable[Any]]


@dataclass(frozen=True)
class QuestionType:
    key: T
    code: str  # S1, S2, ... as in the catalog document
    title: str
    description: str  # what the LLM reads
    examples: tuple[str, ...]
    params: type[BaseModel]
    permission: str | None  # the screen the figures come from (None: unsupported)
    screen: str  # that screen's name, for "You don't have access to ..."
    handler: Handler | None


CATALOG: tuple[QuestionType, ...] = (
    QuestionType(T.SALES_PERFORMANCE, "S1", "Sales performance",
                 "Won business: how much was won (sales value) or revenue booked in a period, optionally grouped "
                 "(by salesperson, region, quarter, a classification such as SBU, ...) or filtered. Also 'top "
                 "salespeople', 'top accounts by won value'.",
                 ("How much did we win this quarter?", "Sales by region this year", "Revenue by SBU last quarter",
                  "Who are the top salespeople this year?"),
                 SalesPerformanceParams, "analysis.view", "Sales Insights", sales_performance.handle),
    QuestionType(T.PIPELINE, "S2", "Pipeline",
                 "Open (not yet won or lost) opportunities expected to close in a period: pipeline value, weighted "
                 "value, commit / best case, open deals, optionally for one account.",
                 ("What's in my pipeline this quarter?", "Commit vs best case for my team", "Pipeline for Acme"),
                 PipelineParams, "pipeline.view", "Pipeline & Forecast", pipeline.handle),
    QuestionType(T.TARGET_ACHIEVEMENT, "S3", "Target vs achievement",
                 "Sales or revenue targets compared with what was achieved: 'am I on target', team or region "
                 "achievement, who is behind target.",
                 ("Am I on target?", "Team achievement this quarter", "Which regions are behind target?"),
                 TargetAchievementParams, "report.view", "Reports", target_achievement.handle),
    QuestionType(T.LEAD_SUMMARY, "L1", "Lead summary",
                 "How many leads were created in a period, by lead source, lead type, salesperson or status.",
                 ("How many leads did we get this quarter?", "Leads by source this year", "Open leads for my team"),
                 LeadSummaryParams, "lead_analysis.view", "Lead Insights", lead_summary.handle),
    QuestionType(T.ACCOUNT_SNAPSHOT, "A1", "Account snapshot",
                 "Everything about one named account (customer): its value, won business, open pipeline, orders, "
                 "last interaction and open deals.",
                 ("Tell me about Acme", "How is Acme doing?"),
                 AccountSnapshotParams, "account.view", "Accounts", account_snapshot.handle),
    QuestionType(T.MY_SUMMARY, "H1", "My summary",
                 "The asker's own overview (their Home page): how they are doing this quarter, tasks, deals needing "
                 "attention.",
                 ("How am I doing?", "Give me my weekly summary"),
                 MySummaryParams, "home.view", "Home", my_summary.handle),
    QuestionType(T.UNSUPPORTED, "-", "Not supported",
                 "Anything else: changing data (create, update, delete, log), opinions or advice ('why', 'what "
                 "should I do'), predictions, or questions not about sales, revenue, pipeline, targets, leads or "
                 "accounts.",
                 ("Delete all my leads", "Why is Acme slipping?"),
                 UnsupportedParams, None, "", None),
)
BY_KEY: dict[str, QuestionType] = {q.key.value: q for q in CATALOG}


def schema_entries() -> list[SchemaEntry]:
    return [SchemaEntry(q.key.value, q.description, q.params) for q in CATALOG]


def examples_for(permissions: frozenset[str], limit: int = 6) -> list[str]:
    """Example questions the caller could get an answer to: one per type first, then the rest."""
    usable = [q for q in CATALOG if q.permission and q.permission in permissions]
    first = [q.examples[0] for q in usable]
    rest = [e for q in usable for e in q.examples[1:]]
    return (first + rest)[:limit]
