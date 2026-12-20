"""AI agents (docs/AI_AGENTS.md): capture drafts, the weekly review and the Administration cards."""

from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import (
    AgentConversationStatus,
    AssistantChannel,
    AssistantFeedback,
    DealReviewStatus,
    DraftEntity,
    DraftItemStatus,
    ReviewRisk,
    ReviewRunStatus,
    SuggestionKind,
)

# --- capture drafts (also the JSON stored on the conversation, services/agents/capture/draft.py) ---------------------


class Choice(BaseModel):
    id: str
    label: str
    sub: str | None = None


class Row(BaseModel):
    """One resolved field, as shown."""

    field: str
    label: str
    value: str
    default: bool = False  # filled in by the server, not by the user
    before: str | None = None  # an update: the current value


class Missing(BaseModel):
    field: str
    label: str
    options: list[Choice] = []  # list fields: the allowed values


class Question(BaseModel):
    """An ambiguous name or a possible duplicate: the user picks one option."""

    field: str
    prompt: str
    options: list[Choice]


class Record(BaseModel):
    """The saved record behind an item: created / changed by a confirmation, or an existing one the user chose."""

    id: str
    code: str | None = None
    name: str = ""
    action: str = "create"  # create | update | transition | existing
    pending: bool = False  # an account this draft created that is not approved yet


class DraftItemRead(BaseModel):
    key: str
    entity: DraftEntity
    status: DraftItemStatus
    title: str
    rows: list[Row] = []
    missing: list[Missing] = []
    questions: list[Question] = []
    problems: list[str] = []
    warnings: list[str] = []
    record: Record | None = None
    payload: dict = {}  # the resolved service payload, to prefill the normal form


class CaptureRead(BaseModel):
    """A capture conversation as a draft card."""

    id: UUID
    status: AgentConversationStatus
    channel: AssistantChannel
    title: str
    message: str | None = None  # 2-3 sentences from the assistant, or why something didn't work
    items: list[DraftItemRead] = []
    can_confirm: bool = False
    can_reply: bool = False  # more text can be added (status and turns left)
    expires_at: datetime
    created_at: datetime
    updated_at: datetime


class CaptureContext(BaseModel):
    """Where "Create from text" was pressed."""

    account_code: str | None = Field(default=None, max_length=50)
    opportunity_code: str | None = Field(default=None, max_length=50)


class CaptureIn(BaseModel):
    text: str
    conversation_id: UUID | None = None
    context: CaptureContext | None = None


class ChooseIn(BaseModel):
    item_key: str
    field: str
    option_id: str


class ItemSavedIn(BaseModel):
    """The record saved through the normal form ("Complete in CRMpulse")."""

    record_id: UUID


# --- weekly review ---------------------------------------------------------------------------------------------------


class ReviewRunRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    started_at: datetime
    finished_at: datetime | None
    status: ReviewRunStatus
    owner_id: UUID | None
    owners: int | None
    deals: int | None
    error: str | None


class ReviewReason(BaseModel):
    text: str
    evidence: str  # a field of the deal, or the date of an activity


class ReviewSuggestion(BaseModel):
    kind: SuggestionKind
    proposal: str  # as shown
    value: str  # as the form needs it: a date, a number, a stage id, or text
    why: str
    applied: bool = False


class ReviewDeal(BaseModel):
    """The deal as it is now, not as it was reviewed."""

    id: UUID
    code: str
    name: str
    account_name: str
    stage: str
    funnel: str | None
    probability: int
    value_usd: float
    expected_close_date: date | None
    next_step: str | None
    is_open: bool


class DealReviewRead(BaseModel):
    id: UUID
    deal: ReviewDeal
    owner_id: UUID
    owner_name: str
    risk: ReviewRisk
    reasons: list[ReviewReason]
    suggestions: list[ReviewSuggestion]
    confidence: str | None
    status: DealReviewStatus
    dismiss_reason: str | None
    feedback: AssistantFeedback | None


class ReviewsRead(BaseModel):
    run: ReviewRunRead | None  # None: no review yet
    runs: list[ReviewRunRead]  # to choose from, newest first
    reviewed: int
    items: list[DealReviewRead]  # flagged deals only, the riskiest first


class CommentarySection(BaseModel):
    title: str
    text: str


class CommentaryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    run_id: UUID
    headline: str
    sections: list[CommentarySection]
    fallback: bool  # written by a template, not by the model


class DismissIn(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


class ReviewFeedbackIn(BaseModel):
    feedback: AssistantFeedback | None


class AppliedIn(BaseModel):
    suggestion: int  # its place in the list


class ReviewRunIn(BaseModel):
    owner_id: UUID | None = None


# --- administration --------------------------------------------------------------------------------------------------


class AgentStats(BaseModel):
    """Drafts: the last 7 days. Reviews: the last 30 days."""

    drafts_open: int
    drafts_confirmed: int
    drafts_cancelled: int
    drafts_expired: int
    mail_24h: dict[str, int]  # MailOutcome -> messages
    deals_flagged: int
    applied_pct: float | None
    dismissed_pct: float | None
    last_run: ReviewRunRead | None


class ConversationLogRead(BaseModel):
    id: UUID
    created_at: datetime
    updated_at: datetime
    user_name: str
    channel: AssistantChannel
    status: AgentConversationStatus
    turns: int
    items: list[DraftEntity]
    saved: list[str]  # record codes


class AgentsAdminRead(BaseModel):
    """Server configuration (read-only, from .env; never a key or secret), the three switches and what happened."""


    agents_enabled: bool  # AGENTS_ENABLED
    provider: str
    model: str
    mail_enabled: bool  # MAIL_ENABLED
    mailbox: str
    review_schedule: str  # "Mon 06:00"
    capture_agent_enabled: bool
    review_agent_enabled: bool
    email_channel_enabled: bool
    last_poll_at: datetime | None  # of this server process
    last_poll_error: str | None
    stats: AgentStats


class AgentsAdminUpdate(BaseModel):
    """Only the switches sent are changed."""

    capture_agent_enabled: bool | None = None
    review_agent_enabled: bool | None = None
    email_channel_enabled: bool | None = None
