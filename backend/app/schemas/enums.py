"""Value sets enforced in Python, not by DB CHECK constraints. Columns store
the plain text value; these StrEnums validate it at the API boundary."""

from enum import StrEnum


class RoleCode(StrEnum):
    ADMIN = "ADMIN"
    SALES_HEAD = "SALES_HEAD"
    SALES_MANAGER = "SALES_MANAGER"
    SALESPERSON = "SALESPERSON"
    PRESALES = "PRESALES"
    DELIVERY = "DELIVERY"
    FINANCE = "FINANCE"
    LEGAL = "LEGAL"


class UserType(StrEnum):
    """How a user's data visibility is established (docs/user-access-data-visibility.md, section 2)."""

    SALES = "SALES"  # reporting hierarchy in one Sales Organization (+ optional Data Visibility Profile)
    CORPORATE = "CORPORATE"  # Corporate Team memberships only


class ClassificationLevel(StrEnum):
    """Where a business classification is captured (decision 2026-12-02): once on the opportunity header, or on each
    opportunity line. SBU, Service Offerings and Product are always line-level (they have their own line columns)."""

    HEADER = "Header"
    LINE_ITEM = "Opportunity Line Item"


# They have their own columns on an opportunity line (sbu_value_id, offering_value_id, product_value_id) and their own
# rules (SBU mandatory; a Services line names its offering, a Product line its product), so their level cannot change.
BUILT_IN_LINE_CLASSIFICATIONS = ("SBU", "OFFERING", "PRODUCT")


class MainStatus(StrEnum):
    """Which module a configured sub-stage belongs to (sub_stages.main_status). Leads and Opportunities are
    separate records (decision 2026-11-27); Prospect was folded into the first Lead stages."""

    LEAD = "Lead"
    OPPORTUNITY = "Opportunity"

    @property
    def rank(self) -> int:
        """Lead stages are listed before Opportunity stages in the configuration."""
        return list(MainStatus).index(self)


class StageType(StrEnum):
    OPEN = "open"
    WON = "won"
    LOST = "lost"


class FunnelCode(StrEnum):
    L3 = "L3"
    L2 = "L2"
    L1 = "L1"
    L0 = "L0"
    L0X = "L0-X"
    LOST = "Lost"


class AnalysisOutput(StrEnum):
    """What the Analysis Explorer adds up (decision 2026-12-11). There is no revenue count: a deal's revenue rows
    would count once per row."""

    SALES_VALUE = "sales_value"
    SALES_COUNT = "sales_count"
    REVENUE_VALUE = "revenue_value"
    WEIGHTED_PIPELINE = "weighted_pipeline"


class AnalysisOutcome(StrEnum):
    """Where a deal stands, for the Analysis Explorer's Outcome filter."""

    WON = "won"
    OPEN = "open"
    HOLD = "hold"
    LOST = "lost"


class Measure(StrEnum):
    """What a figure counts (decision 2026-12-11); also a Sales Target's type.

    - sales: the whole opportunity value; won at the actual close date, open at the expected close date.
    - revenue: the opportunity's revenue rows, each at its revenue date."""

    SALES = "sales"
    REVENUE = "revenue"


class L0xMode(StrEnum):
    """What L0-X means under the revenue measure (system setting, decision 2026-12-11). Under the sales measure
    L0-X is always the Closed Won - Extension stage."""

    LATER_YEAR_AND_EXTENSION = "later_year_and_extension"  # extension deals + won revenue in a FY after the close
    EXTENSION_ONLY = "extension_only"


class TargetDimension(StrEnum):
    """What a Sales Target is set for: exactly one value of one of these (no combinations, no teams)."""

    GEOGRAPHY = "geography"
    REGION = "region"
    SALESPERSON = "salesperson"
    CLASSIFICATION = "classification"


class ClosedOutcome(StrEnum):
    WON = "won"
    LOST = "lost"


class LookupCategory(StrEnum):
    """Admin-maintained dropdown lists that are just (label, description, order, active)."""

    LOSS_REASON = "LOSS_REASON"
    ACTIVITY_TYPE = "ACTIVITY_TYPE"
    ACTIVITY_PURPOSE = "ACTIVITY_PURPOSE"
    LEAD_SOURCE = "LEAD_SOURCE"
    LEAD_TYPE = "LEAD_TYPE"
    BUSINESS_CATEGORY = "BUSINESS_CATEGORY"
    CONTRIBUTOR_ROLE = "CONTRIBUTOR_ROLE"
    CONTACT_ROLE = "CONTACT_ROLE"
    ACCOUNT_TYPE = "ACCOUNT_TYPE"
    HOLD_REASON = "HOLD_REASON"
    # Sale item types (Hardware, Software Licenses, ...) of an opportunity's Sale Items (2026-11-29; was retired).
    SALES_ITEM_CATEGORY = "SALES_ITEM_CATEGORY"
    # Payment terms of a revenue schedule row ("30 Days", ...).
    PAYMENT_TERM = "PAYMENT_TERM"
    REVENUE_STREAM = "REVENUE_STREAM"
    # Task titles offered as quick picks in the task drawer.
    TASK_TEMPLATE = "TASK_TEMPLATE"
    # Contact departments (review C1).
    DEPARTMENT = "DEPARTMENT"


class AccountStatus(StrEnum):
    # Approval workflow (decision 2026-11-24): Fresh (being prepared by its creator) -> Pending Approval (sent) ->
    # Approved, or Sent Back (rework) -> Pending Approval again. Inactive is set from Approved by Change status.
    FRESH = "Fresh"
    PENDING_APPROVAL = "Pending Approval"
    SENT_BACK = "Sent Back"
    APPROVED = "Approved"
    INACTIVE = "Inactive"


class LifecycleStatus(StrEnum):
    PROSPECT = "Prospect"
    LEAD = "Lead"
    OPPORTUNITY = "Opportunity"
    CUSTOMER = "Customer"


class EngagementStatus(StrEnum):
    ACTIVE = "Active"
    DORMANT = "Dormant"


class ContactStatus(StrEnum):
    ACTIVE = "Active"
    INACTIVE = "Inactive"


class Disposition(StrEnum):
    """Why a Lead was disqualified."""

    UNQUALIFIED = "Unqualified"
    NOT_INTERESTED = "Not Interested"


class OriginType(StrEnum):
    SPLIT = "Split"  # shares the origin's history up to the split
    FOLLOW_ON = "Follow-on"  # revived / additional business after a closed opportunity; own history


class OpportunityState(StrEnum):
    """Derived list filter: where an opportunity stands overall."""

    OPEN = "open"  # not closed and not on hold (hold counts nowhere, decision 2026-11-27)
    ACTIVE = "active"  # same as OPEN; kept so older drill links keep working
    ON_HOLD = "on_hold"
    WON = "won"
    LOST = "lost"
    CLOSED = "closed"  # won or lost


class LeadStatus(StrEnum):
    """Stored on the lead: open while being qualified, then Converted (a linked Opportunity exists) or
    Disqualified (Unqualified / Not Interested). Both outcomes are terminal and read-only."""

    OPEN = "open"
    CONVERTED = "converted"
    DISQUALIFIED = "disqualified"


class OwnedEntity(StrEnum):
    """Records whose owner can be transferred, with an ownership history (services/ownership.py)."""

    ACCOUNT = "account"
    LEAD = "lead"
    OPPORTUNITY = "opportunity"


class OrderStatus(StrEnum):
    DRAFT = "Draft"
    OPEN = "Open"
    COMPLETED = "Completed"
    CANCELLED = "Cancelled"


class OrderType(StrEnum):
    CURRENT = "Current"
    HISTORICAL = "Historical"


class RevenuePeriod(StrEnum):
    """Granularity of a revenue projection row: one financial-year month or quarter (stored as its end date)."""

    MONTH = "Month"
    QUARTER = "Quarter"


class RevenueStatus(StrEnum):
    """Where a revenue projection stands. Salesforce rows with a recognized amount import as Recognized."""

    PROJECTED = "Projected"
    CONFIRMED = "Confirmed"
    RECOGNIZED = "Recognized"


class LineStatus(StrEnum):
    """A line that did not materialise is Dropped: kept for history, but it no longer counts in the opportunity's
    value, roll-ups or reports (decision 2026-12-02). Won / still-in-hunt are outcomes of Closed Won, not stored."""

    ACTIVE = "Active"
    DROPPED = "Dropped"


class LineDisposition(StrEnum):
    """What happens to each line when the opportunity is Closed Won."""

    WON = "won"
    DROPPED = "dropped"
    HUNT = "hunt"  # still being pursued: moves to a new open opportunity


class LineItemType(StrEnum):
    """What an opportunity line sells: a Product (names a Product value) or Services (names a Service Offering)."""

    PRODUCT = "Product"
    SERVICES = "Services"


class ContextType(StrEnum):
    """The primary context of an activity."""

    ACCOUNT = "account"
    LEAD = "lead"
    OPPORTUNITY = "opportunity"


class ActivityWho(StrEnum):
    """Whose activities the Activities page shows, within the caller's visibility."""

    MINE = "mine"  # owned by the caller
    TEAM = "team"  # the caller and everyone in a team they manage or belong to
    ALL = "all"  # everything the caller may see


class ActivityPeriod(StrEnum):
    """Relative activity date ranges, resolved on the server so a shared link stays relative.
    CUSTOM uses date_from / date_to; ALL is no restriction (kept in the URL as a value)."""

    THIS_WEEK = "this_week"  # Monday-based
    THIS_MONTH = "this_month"
    THIS_QUARTER = "this_quarter"  # fiscal quarter
    LAST_60 = "last_60"
    CUSTOM = "custom"
    ALL = "all"


class TaskStatus(StrEnum):
    NOT_STARTED = "Not Started"
    IN_PROGRESS = "In Progress"
    COMPLETED = "Completed"
    CANCELLED = "Cancelled"


class TaskView(StrEnum):
    """Task list populations (all within the caller's task visibility). The Tasks page tiles
    use MINE, GIVEN, TEAM_OVERDUE, WEEK and ALL with `state` splitting open from closed; the
    others are kept for links and older callers."""

    MINE = "mine"  # assigned to the caller
    MINE_OPEN = "mine_open"
    ASSIGNED = "assigned"  # assigned by the caller (including to themselves)
    GIVEN = "given"  # assigned by the caller to someone else
    OPEN = "open"
    OVERDUE = "overdue"  # open and past due
    TEAM_OVERDUE = "team_overdue"  # due before today, any status (open ones are the overdue)
    WEEK = "week"  # due today to Sunday
    DONE = "done"
    ALL = "all"


class TaskListState(StrEnum):
    OPEN = "open"  # Not Started / In Progress
    CLOSED = "closed"  # Completed / Cancelled


class TaskSort(StrEnum):
    """Tasks page table headers. Each sorts one way (due: soonest / most overdue first), open tasks first."""

    DUE = "due"
    TITLE = "title"
    ASSIGNEE = "assignee"
    STATUS = "status"


class ForecastCategory(StrEnum):
    """Pipeline & Forecast dashboard grouping, derived from the funnel code (docs/REQUIREMENTS.md)."""

    COMMIT = "Commit"  # L1: negotiation / contract
    BEST_CASE = "Best case"  # L2: proposal
    PIPELINE = "Pipeline"  # L3 and anything unmapped


class CloseScope(StrEnum):
    """Pipeline dashboard Fiscal year list: the choices beyond a financial year (decision 2026-11-24). Applied to
    revenue dates since 2026-12-02 (the pipeline counts revenue rows)."""

    OLDER = "older"  # revenue dated before the earliest configured financial year
    NOT_SET = "none"  # "Not scheduled": no revenue rows
    ALL = "all"  # any revenue date, or none


class PipelineSort(StrEnum):
    VALUE = "value"  # largest first
    CLOSE = "close"  # earliest expected close first, undated last
    DAYS = "days"  # longest in stage first
    NAME = "name"  # A to Z
    WEIGHTED = "weighted"  # largest weighted value first


class ClosedSort(StrEnum):
    """Sales Performance closed-deals list."""

    CLOSED = "closed"  # newest closure first
    NAME = "name"  # A to Z
    VALUE = "value"  # largest first


class AgeingBucket(StrEnum):
    D0_30 = "0-30"
    D31_60 = "31-60"
    D61_90 = "61-90"
    D90_PLUS = "90+"


# --- Ask CRMpulse, the AI assistant (docs/AI_ASSISTANT.md) -----------------------------------------------------------


class AssistantChannel(StrEnum):
    WEB = "web"
    EMAIL = "email"  # Phase 2
    MCP = "mcp"  # the Claude connector (docs/MCP_SERVER.md); question_type is then the tool name
    AGENT = "agent"  # one model call or run of the AI agents (docs/AI_AGENTS.md); question_type is then an AgentCall


class AssistantStatus(StrEnum):
    """How one question ended. Only `answered` carries figures; every status is a 200 answer."""

    ANSWERED = "answered"
    CLARIFY = "clarify"  # a name or period needs the user's choice
    UNSUPPORTED = "unsupported"  # outside the catalog (changing data, advice, ...)
    NO_ACCESS = "no_access"  # the caller lacks the screen permission the question type comes from
    NO_DATA = "no_data"
    FAILED = "failed"  # the LLM was unreachable or its answer could not be understood
    CAPTURE = "capture"  # not a question: it became a draft (answer.capture, docs/AI_AGENTS.md)


class AssistantQuestionType(StrEnum):
    """The question catalog (docs/AI_ASSISTANT_QUESTIONS.md). Phase 1 types only; add one with its handler."""

    SALES_PERFORMANCE = "sales_performance"  # S1
    PIPELINE = "pipeline"  # S2
    TARGET_ACHIEVEMENT = "target_achievement"  # S3
    LEAD_SUMMARY = "lead_summary"  # L1
    ACCOUNT_SNAPSHOT = "account_snapshot"  # A1
    MY_SUMMARY = "my_summary"  # H1
    UNSUPPORTED = "unsupported"


class AssistantFeedback(StrEnum):
    UP = "up"
    DOWN = "down"


class AiProvider(StrEnum):
    OPENAI_COMPAT = "openai_compat"  # vLLM, Ollama, OpenAI, LM Studio
    ANTHROPIC = "anthropic"
    STUB = "stub"  # deterministic keyword router: tests and offline demos


class AiOutputMode(StrEnum):
    JSON_SCHEMA = "json_schema"
    TOOLS = "tools"


# --- AI agents (docs/AI_AGENTS.md) ---


class AgentProvider(StrEnum):
    OPENAI_COMPAT = "openai_compat"  # vLLM, OpenAI, Ollama
    ANTHROPIC = "anthropic"


class AgentCall(StrEnum):
    """What an AssistantChannel.AGENT log row was for."""

    INTAKE = "intake"
    CAPTURE = "capture"
    REVIEW = "review"
    COMMENTARY = "commentary"


class Intent(StrEnum):
    """What the intake call decides about a message."""

    QUESTION = "question"
    CAPTURE = "capture"
    OTHER = "other"


class AgentConversationStatus(StrEnum):
    ACTIVE = "active"  # a run is in progress
    AWAITING_USER = "awaiting_user"  # something is missing or unclear
    AWAITING_CONFIRMATION = "awaiting_confirmation"  # complete: CONFIRM saves it
    WAITING_ACCOUNT_APPROVAL = "waiting_account_approval"  # the new account is saved; the rest waits for its approval
    COMMITTED = "committed"
    CANCELLED = "cancelled"
    EXPIRED = "expired"
    FAILED = "failed"


class DraftEntity(StrEnum):
    """What one draft item does. The first six create a record; the others change an existing one."""

    ACCOUNT = "account"
    CONTACT = "contact"
    LEAD = "lead"
    OPPORTUNITY = "opportunity"
    ACTIVITY = "activity"
    TASK = "task"
    LEAD_UPDATE = "lead_update"
    OPPORTUNITY_UPDATE = "opportunity_update"
    LEAD_STAGE = "lead_stage"
    OPPORTUNITY_STAGE = "opportunity_stage"


class DraftItemStatus(StrEnum):
    INCOMPLETE = "incomplete"  # something is missing, unclear or not allowed
    READY = "ready"
    AFTER_APPROVAL = "after_approval"  # complete; waits for the new account's approval
    SAVED = "saved"


class MailOutcome(StrEnum):
    QUESTION = "question"
    CAPTURE = "capture"
    REJECTED_SENDER = "rejected_sender"
    OTHER = "other"
    FAILED = "failed"


class ReviewRunStatus(StrEnum):
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"


class ReviewRisk(StrEnum):
    NONE = "none"
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class SuggestionKind(StrEnum):
    CLOSE_DATE = "close_date"
    PROBABILITY = "probability"
    STAGE = "stage"
    NEXT_STEP = "next_step"
    FOLLOW_UP = "follow_up"
    OTHER = "other"


class DealReviewStatus(StrEnum):
    NEW = "new"
    APPLIED = "applied"
    DISMISSED = "dismissed"
