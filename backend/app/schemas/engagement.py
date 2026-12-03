from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import ContextType, TaskStatus


class NextStepIn(BaseModel):
    """Optional update of the lead's / opportunity's next step from the Log activity drawer. Both
    values are written as given (an empty next step clears it)."""

    next_step: str | None = None
    next_follow_up_date: date | None = None


class FollowUpTaskIn(BaseModel):
    """A follow-up task created with the activity (same rules as POST /tasks)."""

    title: str = Field(min_length=1, max_length=300)
    assignee_id: UUID
    due_date: date
    description: str | None = None


class ActivityCreate(BaseModel):
    type_id: UUID
    purpose_id: UUID | None = None
    subject: str = Field(min_length=1, max_length=300)
    context_type: ContextType
    account_id: UUID | None = None  # required for account context; derived for lead / opportunity context
    lead_id: UUID | None = None  # with context lead
    opportunity_id: UUID | None = None  # with context opportunity
    activity_at: datetime
    contact_ids: list[UUID] = []
    notes: str | None = None
    follow_up_required: bool = False
    # Log activity drawer extras, applied in the same transaction as the activity.
    next_step_update: NextStepIn | None = None
    follow_up_task: FollowUpTaskIn | None = None


class ActivityUpdate(BaseModel):
    """The context cannot change: delete and re-log instead (within the edit window)."""

    type_id: UUID | None = None
    purpose_id: UUID | None = None
    subject: str | None = Field(default=None, min_length=1, max_length=300)
    activity_at: datetime | None = None
    contact_ids: list[UUID] | None = None
    notes: str | None = None
    follow_up_required: bool | None = None


class ActivityContactRead(BaseModel):
    id: UUID
    name: str
    status: str


class ActivityTypeCount(BaseModel):
    type_id: UUID
    count: int


class ActivitySummary(BaseModel):
    """The Activities page signal tiles, for one `who` choice (other filters don't apply:
    each tile has its own window)."""

    this_week: int
    this_week_accounts: int
    last_30_days: int
    last_30_days_accounts: int
    # Approved accounts (owned within `who`) whose last interaction is older than 30 days, or none.
    quiet_accounts: int
    quiet_account_names: list[str]  # the quietest few, for the tile's caption
    # Tasks created in the last 30 days from activities within `who`.
    follow_ups_created: int


class ActivityRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    type_id: UUID
    type_label: str = ""
    purpose_id: UUID | None = None
    purpose_label: str = ""
    subject: str
    context_type: ContextType
    account_id: UUID
    account_name: str = ""
    lead_id: UUID | None = None
    opportunity_id: UUID | None = None
    record_label: str = ""  # "<code> · <name>" of the lead / opportunity
    activity_at: datetime
    owner_id: UUID
    owner_name: str = ""
    contacts: list[ActivityContactRead] = []
    notes: str | None = None
    follow_up_required: bool
    task_count: int = 0
    can_edit: bool = False
    # Why it can't change at all: its opportunity is closed (decision 2026-12-03). None = not locked.
    locked_reason: str | None = None
    editable_until: datetime | None = None
    created_by: UUID
    created_at: datetime
    updated_at: datetime


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str | None = None
    account_id: UUID | None = None
    lead_id: UUID | None = None
    opportunity_id: UUID | None = None
    source_activity_id: UUID | None = None
    parent_task_id: UUID | None = None
    assignee_id: UUID
    due_date: date


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = None
    assignee_id: UUID | None = None
    due_date: date | None = None
    status: TaskStatus | None = None
    # With a move to Completed (outcome, optional) or Cancelled (reason, required).
    closing_note: str | None = None


class UsualAssigneeRead(BaseModel):
    """Who most often gets tasks with this title (a suggestion, never applied by itself)."""

    user_id: UUID
    full_name: str
    task_count: int


class TaskRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    title: str
    description: str | None = None
    account_id: UUID | None = None
    account_name: str = ""
    lead_id: UUID | None = None
    opportunity_id: UUID | None = None
    record_label: str = ""
    source_activity_id: UUID | None = None
    source_activity_label: str = ""
    parent_task_id: UUID | None = None
    parent_task_label: str = ""
    assignee_id: UUID
    assignee_name: str = ""
    assigned_by: UUID
    assigned_by_name: str = ""
    due_date: date
    status: TaskStatus
    completed_at: datetime | None = None
    closing_note: str | None = None
    is_overdue: bool = False
    days_overdue: int | None = None  # when overdue: whole days past the due date
    can_edit: bool = False  # all fields, reassignment, cancellation
    can_progress: bool = False  # status / remarks (the assignee)
    # Why it can't change at all: its opportunity is closed (decision 2026-12-03). None = not locked.
    locked_reason: str | None = None
    created_by: UUID
    created_at: datetime
    updated_by: UUID
    updated_at: datetime


class TaskGroupCounts(BaseModel):
    """Tasks page group headers for the current view and filters."""

    overdue: int
    today: int
    later: int
    closed: int
