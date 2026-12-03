"""Role Management (docs/user-access-data-visibility.md, section 3): roles and their functional permissions."""

import re
from typing import Annotated
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field


def _role_code(value: str) -> str:
    value = value.strip().upper()
    if not re.fullmatch(r"[A-Z][A-Z0-9_]{1,39}", value):
        raise ValueError("Use 2-40 letters, digits or underscores, starting with a letter.")
    return value


RoleCodeStr = Annotated[str, AfterValidator(_role_code)]


class PermissionInfo(BaseModel):
    code: str
    label: str


class PermissionGroupInfo(BaseModel):
    key: str
    label: str
    permissions: list[PermissionInfo]


class RoleDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    description: str | None = None
    is_active: bool
    permissions: list[str] = []
    user_count: int = 0


class RoleCreate(BaseModel):
    code: RoleCodeStr
    name: str = Field(min_length=1, max_length=120)
    description: str | None = None
    is_active: bool = True
    permissions: list[str] = []


class RoleUpdate(BaseModel):
    """The code is a stable key and never changes."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    is_active: bool | None = None
    permissions: list[str] | None = None
