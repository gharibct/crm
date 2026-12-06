from datetime import datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel


class AccessEvent(StrEnum):
    """Sign-in log events; each maps to a user_activity_log action (endpoints/access_history.py)."""

    SIGN_IN = "sign_in"
    SIGN_OUT = "sign_out"
    WORK_AS_START = "work_as_start"
    WORK_AS_STOP = "work_as_stop"


class AccessActivity(StrEnum):
    """User list filter on the last time a user was active (last request, else last sign-in)."""

    DAY = "day"
    WEEK = "week"
    MONTH = "month"
    IDLE_MONTH = "idle_month"  # signed in before, not active in the last 30 days
    NEVER = "never"


class UserAccessRead(BaseModel):
    id: UUID
    full_name: str
    email: str
    ldap_username: str
    role_name: str
    is_active: bool
    last_login_at: datetime | None
    last_seen_at: datetime | None
    # Sign-ins in the last 30 days.
    sign_ins_30d: int


class AccessSummary(BaseModel):
    """Active users only: an inactive user can't sign in."""

    active_users: int
    active_day: int
    active_week: int
    active_month: int
    never_signed_in: int


class AccessEventRead(BaseModel):
    id: UUID
    at: datetime
    user_id: UUID | None
    user_name: str
    event: AccessEvent
    # Sign-in method (password, entra, no_password); Work as: the person worked as.
    detail: str | None = None
