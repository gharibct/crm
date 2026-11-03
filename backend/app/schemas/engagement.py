from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import ContextType, TaskStatus


class ActivityCreate(BaseModel):
    type_id: UUID
    purpose_id: UUID | None = None
    subject: str = Field(min_length=1, max_length=300)
    context_type: ContextType
    account_id: UUID | None = None  # required for account context; derived for initiative context
    initiative_id: UUID | None = None
    activity_at: datetime
    contact_ids: list[UUID] = []
    notes: str | None = None
    follow_up_required: bool = False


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
    initiative_id: UUID | None = None
    initiative_label: str = ""
    activity_at: datetime
    owner_id: UUID
    owner_name: str = ""
    contacts: list[ActivityContactRead] = []
    notes: str | None = None
    follow_up_required: bool
    task_count: int = 0
    can_edit: bool = False
    editable_until: datetime | None = None
    created_by: UUID
    created_at: datetime
    updated_at: datetime


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str | None = None
    account_id: UUID | None = None
    initiative_id: UUID | None = None
    source_activity_id: UUID | None = None
    parent_task_id: UUID | None = None
    assignee_id: UUID
    due_date: date
    remarks: str | None = None


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = None
    assignee_id: UUID | None = None
    due_date: date | None = None
    status: TaskStatus | None = None
    remarks: str | None = None


class TaskRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    title: str
    description: str | None = None
    account_id: UUID | None = None
    account_name: str = ""
    initiative_id: UUID | None = None
    initiative_label: str = ""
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
    remarks: str | None = None
    is_overdue: bool = False
    can_edit: bool = False  # all fields, reassignment, cancellation
    can_progress: bool = False  # status / remarks (the assignee)
    created_by: UUID
    created_at: datetime
    updated_by: UUID
    updated_at: datetime
