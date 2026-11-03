from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import ContextType, Department, TaskPriority, TaskStatus


class ActivityCreate(BaseModel):
    type_id: UUID
    purpose_id: UUID | None = None
    subject: str = Field(min_length=1, max_length=200)
    activity_at: datetime
    context_type: ContextType
    context_id: UUID
    notes: str | None = None
    remarks: str | None = None


class ActivityUpdate(BaseModel):
    type_id: UUID | None = None
    purpose_id: UUID | None = None
    subject: str | None = Field(default=None, min_length=1, max_length=200)
    activity_at: datetime | None = None
    notes: str | None = None
    remarks: str | None = None


class ActivityRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    type_id: UUID
    purpose_id: UUID | None = None
    subject: str
    activity_at: datetime
    context_type: ContextType
    context_id: UUID
    context_label: str = ""
    notes: str | None = None
    remarks: str | None = None
    created_by: UUID
    created_by_name: str = ""
    created_at: datetime
    updated_at: datetime
    can_edit: bool = False


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    assignee_id: UUID | None = None  # defaults to the caller
    department: Department = Department.SALES
    due_date: date
    priority: TaskPriority = TaskPriority.MEDIUM
    status: TaskStatus = TaskStatus.NOT_STARTED
    context_type: ContextType | None = None
    context_id: UUID | None = None


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    assignee_id: UUID | None = None
    department: Department | None = None
    due_date: date | None = None
    priority: TaskPriority | None = None
    status: TaskStatus | None = None


class TaskRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    title: str
    description: str | None = None
    assignee_id: UUID
    assignee_name: str = ""
    department: Department
    due_date: date
    priority: TaskPriority
    status: TaskStatus
    is_overdue: bool = False
    context_type: ContextType | None = None
    context_id: UUID | None = None
    context_label: str = ""
    created_by: UUID
    created_by_name: str = ""
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    can_delete: bool = False
