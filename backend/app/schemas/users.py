from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.schemas.enums import RoleCode

# Minimum local-password length for AUTH_TYPE=password (Admin set-password and
# the set_password script both enforce it).
PASSWORD_MIN_LENGTH = 8


class RoleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: RoleCode
    name: str
    description: str | None = None


class UserBase(BaseModel):
    ldap_username: str
    full_name: str
    job_title: str | None = None
    email: str
    role_id: UUID
    is_active: bool = True


class UserCreate(UserBase):
    pass


class UserUpdate(BaseModel):
    full_name: str | None = None
    job_title: str | None = None
    email: str | None = None
    role_id: UUID | None = None
    is_active: bool | None = None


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


class UserSessionRead(UserRead):
    """Login/me response: UserRead plus the nested role, so the frontend can
    route and gate the UI right after login. Add per-user scope ids here (e.g.
    team_ids) when the domain needs them."""

    role: RoleRead
