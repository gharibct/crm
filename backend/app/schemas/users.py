from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.schemas.enums import UserType

# Minimum local-password length for AUTH_TYPE=password (Admin set-password and
# the set_password script both enforce it).
PASSWORD_MIN_LENGTH = 8


class RoleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str  # stable key; roles are configuration (Role Management)
    name: str
    description: str | None = None
    is_active: bool = True


class UserBase(BaseModel):
    ldap_username: str
    full_name: str
    job_title: str | None = None
    email: str
    role_id: UUID
    is_active: bool = True
    # Data visibility classification (docs/user-access-data-visibility.md, section 2). None = not yet classified.
    user_type: UserType | None = None
    sales_org_id: UUID | None = None
    reports_to_id: UUID | None = None
    visibility_profile_id: UUID | None = None


class UserCreate(UserBase):
    pass


class UserUpdate(BaseModel):
    full_name: str | None = None
    job_title: str | None = None
    email: str | None = None
    role_id: UUID | None = None
    is_active: bool | None = None
    # Explicit nulls clear these (e.g. a Corporate User has no organization).
    user_type: UserType | None = None
    sales_org_id: UUID | None = None
    reports_to_id: UUID | None = None
    visibility_profile_id: UUID | None = None


class UserRead(UserBase):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    last_login_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    # Never expose the hash itself, only whether a local password is on file.
    password_hash: str | None = Field(default=None, exclude=True, repr=False)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def password_set(self) -> bool:
        return self.password_hash is not None


class LoginRequest(BaseModel):
    identifier: str  # ldap_username or email, case-insensitive
    password: str = ""  # required only when AUTH_TYPE=password


class PasswordSet(BaseModel):
    password: str = Field(min_length=PASSWORD_MIN_LENGTH)


class PasswordChange(BaseModel):
    """Self-service rotation (POST /auth/change-password). Unlike the Admin
    reset (PUT /users/{id}/password) the caller must prove the current one."""

    current_password: str
    new_password: str = Field(min_length=PASSWORD_MIN_LENGTH)


class SessionPerson(BaseModel):
    id: UUID
    full_name: str


class WorkAsRequest(BaseModel):
    user_id: UUID


class UserSessionRead(UserRead):
    """Login/me response: UserRead plus the nested role and its permissions, so the frontend can build the menu
    and gate actions right after login (the backend still checks every request), and the caller's place in the
    hierarchy (Home layout, "My team" filters)."""

    role: RoleRead
    permissions: list[str] = []
    is_org_head: bool = False
    has_reportees: bool = False
    whole_org: bool = False  # sees a whole organization (its Sales Head or an all-data grant)
    # "Work as" (testing / support): whether the signed-in user may act as another user, and who signed in while
    # they do (None when working as themselves). Everything else above describes the user being worked as.
    can_work_as: bool = False
    signed_in_user: SessionPerson | None = None

