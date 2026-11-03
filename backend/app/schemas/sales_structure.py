from datetime import datetime
from uuid import UUID

from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

# Codes are unique identifiers, stored upper-case and trimmed.
Code = Annotated[str, Field(min_length=1, max_length=40), AfterValidator(lambda v: v.strip().upper())]
_NAME = Field(min_length=1, max_length=120)


class GeographyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    head_id: UUID | None = None
    head_name: str = ""
    description: str | None = None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class GeographyCreate(BaseModel):
    code: Code
    name: str = _NAME
    head_id: UUID
    description: str | None = None
    is_active: bool = True


class GeographyUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    head_id: UUID | None = None
    description: str | None = None
    is_active: bool | None = None


class RegionRead(GeographyRead):
    geography_id: UUID


class RegionCreate(GeographyCreate):
    geography_id: UUID


class RegionUpdate(GeographyUpdate):
    geography_id: UUID | None = None


class SalesTeamRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    manager_id: UUID
    manager_name: str = ""
    description: str | None = None
    is_active: bool
    member_ids: list[UUID] = []
    member_names: list[str] = []


class SalesTeamCreate(BaseModel):
    code: Code
    name: str = _NAME
    manager_id: UUID
    description: str | None = None
    is_active: bool = True
    member_ids: list[UUID] = []


class SalesTeamUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    manager_id: UUID | None = None
    description: str | None = None
    is_active: bool | None = None
    member_ids: list[UUID] | None = None


class ClassificationValueRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    classification_id: UUID
    code: str
    name: str
    description: str | None = None
    sort_order: int
    is_active: bool
    # Values of the parent classification this value applies to (empty = all).
    parent_value_ids: list[UUID] = []


class ClassificationValueCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    is_active: bool = True
    parent_value_ids: list[UUID] = []


class ClassificationValueUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    sort_order: int | None = Field(default=None, ge=0)
    is_active: bool | None = None
    parent_value_ids: list[UUID] | None = None


class ClassificationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    description: str | None = None
    sort_order: int
    is_mandatory: bool
    depends_on_id: UUID | None = None
    is_active: bool
    values: list[ClassificationValueRead] = []


class ClassificationCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    is_mandatory: bool = False
    depends_on_id: UUID | None = None
    is_active: bool = True


class ClassificationUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    sort_order: int | None = Field(default=None, ge=0)
    is_mandatory: bool | None = None
    depends_on_id: UUID | None = None
    is_active: bool | None = None


class SalesStructureBundle(BaseModel):
    geographies: list[GeographyRead]
    regions: list[RegionRead]
    teams: list[SalesTeamRead]
    classifications: list[ClassificationRead]
