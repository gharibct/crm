"""Ask CRMpulse request / answer schemas (docs/AI_ASSISTANT.md 8.6). The answer is channel-neutral: the web screens
render it now, the email reply (Phase 2) will render the same object."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.agents import CaptureRead
from app.schemas.enums import AssistantChannel, AssistantFeedback, AssistantQuestionType, AssistantStatus


class AnswerFilter(BaseModel):
    key: str
    label: str  # "Period"
    value: str  # "Q3 FY26-27"


class AnswerTile(BaseModel):
    key: str
    label: str
    value: float | str | None
    format: Literal["money", "count", "percent", "days", "text"]
    sub: str | None = None  # "vs 1.0M last year"
    tone: Literal["pos", "neg", "neutral"] = "neutral"


class ChartSeries(BaseModel):
    key: str
    label: str
    token: str  # a theme colour token name (frontend: var(--color-<token>)), never a colour


class ChartPoint(BaseModel):
    label: str
    values: dict[str, float | None]
    href: str | None = None


class AnswerChart(BaseModel):
    id: str
    title: str
    kind: Literal["bar", "column", "stacked_bar", "stacked_column", "donut"]
    unit: Literal["money", "count", "percent"]
    series: list[ChartSeries]
    points: list[ChartPoint]
    marker_key: str | None = None  # a series drawn as a tick (e.g. the target), not a bar


class AnswerColumn(BaseModel):
    key: str
    label: str
    format: Literal["money", "count", "percent", "date", "text"]


class AnswerTable(BaseModel):
    title: str
    columns: list[AnswerColumn]
    rows: list[dict[str, Any]]
    total_rows: int
    row_href_key: str | None = None


class AnswerLink(BaseModel):
    label: str
    href: str  # relative app path


class ClarifyOption(BaseModel):
    id: str
    label: str
    sub: str | None = None


class Clarify(BaseModel):
    param: str
    prompt: str
    options: list[ClarifyOption]


class RouteIn(BaseModel):
    """A validated route: what /ask's LLM call produced, echoed so /run can re-run it without the LLM."""

    type: AssistantQuestionType
    params: dict[str, Any] = {}


class AssistantAnswer(BaseModel):
    query_id: UUID
    status: AssistantStatus
    question: str | None
    question_type: AssistantQuestionType | None
    title: str | None
    summary: str | None
    filters: list[AnswerFilter] = []
    tiles: list[AnswerTile] = []
    charts: list[AnswerChart] = []
    table: AnswerTable | None = None
    link: AnswerLink | None = None
    clarify: Clarify | None = None
    route: RouteIn | None = None
    message: str | None = None  # unsupported / no_access / no_data / failed text
    examples: list[str] = []
    capture: CaptureRead | None = None  # status `capture`: the draft card
    reporting_currency: str
    generated_at: datetime


class AskIn(BaseModel):
    question: str
    channel: AssistantChannel = AssistantChannel.WEB


class RunIn(BaseModel):
    route: RouteIn
    question: str | None = Field(default=None, max_length=2000)  # shown on the answer; never sent to the LLM
    # Clarification answers: param -> option id. Re-checked against the caller's scope / the config, never trusted.
    choices: dict[str, str] = {}


class AssistantStatusRead(BaseModel):
    available: bool  # AI_ENABLED on the server
    enabled: bool  # the Administration switch
    healthy: bool  # the model server answers
    can_ask: bool  # the caller has assistant.ask
    reason: str | None = None  # not_configured | off | no_permission | unhealthy
    examples: list[str] = []  # filtered by the caller's screen permissions
    max_question_chars: int
    # The capture agent takes text from this user (both switches and the permission); longer than a question.
    can_capture: bool = False
    can_review: bool = False
    max_capture_chars: int = 0
    # The Claude connector (docs/MCP_SERVER.md), independent of the assistant switches above.
    mcp_available: bool  # MCP_ENABLED on the server
    mcp_enabled: bool  # its Administration switch


class FeedbackIn(BaseModel):
    feedback: AssistantFeedback
    note: str | None = Field(default=None, max_length=1000)


class HistoryItem(BaseModel):
    id: UUID
    question: str | None
    question_type: AssistantQuestionType | None
    status: AssistantStatus
    created_at: datetime
    route: RouteIn | None = None
    choices: dict[str, str] = {}


class QueryLogRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    created_at: datetime
    signed_in_user_id: UUID
    signed_in_user_name: str = ""
    acting_user_id: UUID
    acting_user_name: str = ""
    channel: str
    question: str | None
    question_type: str | None
    status: str
    error_code: str | None
    total_ms: int | None
    llm_ms: int | None
    feedback: str | None
    feedback_note: str | None


class AssistantStats(BaseModel):
    questions: int
    answered_pct: float | None
    clarify_pct: float | None
    unsupported_pct: float | None
    failed_pct: float | None
    avg_ms: int | None
    up: int
    down: int


class AdminAssistantRead(BaseModel):
    """Server configuration (read-only, from .env; never the API key), the switch, health and 7-day usage."""

    ai_enabled: bool
    provider: str
    model: str
    base_url_host: str
    output_mode: str
    assistant_enabled: bool
    healthy: bool
    health_detail: str
    stats_7d: AssistantStats


class AdminAssistantUpdate(BaseModel):
    assistant_enabled: bool


class AdminTestRead(BaseModel):
    ok: bool
    question: str
    route: dict[str, Any] | None = None
    ms: int | None = None
    health_detail: str
    error: str | None = None
