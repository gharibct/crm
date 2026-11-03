from uuid import UUID

from pydantic import BaseModel, Field


class OrgUnitRead(BaseModel):
    id: UUID
    name: str
    code: str
    parent_id: UUID | None = None
    description: str | None = None
    is_active: bool
    manager_ids: list[UUID]
    member_ids: list[UUID]


class OrgUnitCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    code: str = Field(min_length=1, max_length=30)
    parent_id: UUID | None = None
    description: str | None = None
    manager_ids: list[UUID] = []
    member_ids: list[UUID] = []


class OrgUnitUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    code: str | None = Field(default=None, min_length=1, max_length=30)
    # Send `parent_id: null` explicitly to move a unit to the top level.
    parent_id: UUID | None = None
    description: str | None = None
    is_active: bool | None = None
    manager_ids: list[UUID] | None = None
    member_ids: list[UUID] | None = None


class UserAssignment(BaseModel):
    """A user's unit memberships, edited from the user-assignment view."""

    member_unit_ids: list[UUID]
    managed_unit_ids: list[UUID]
