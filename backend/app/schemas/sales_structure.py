from datetime import datetime
from uuid import UUID

from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, computed_field

from app.schemas.enums import BUILT_IN_LINE_CLASSIFICATIONS, ClassificationLevel

def normalise_type_options(value: str | None) -> str | None:
    """CSV of Type values: trimmed, de-duplicated (case-insensitive), empty items dropped; None when nothing is left."""
    seen: dict[str, str] = {}
    for part in (value or "").split(","):
        item = " ".join(part.split())
        if item:
            seen.setdefault(item.lower(), item)
    return ",".join(seen.values()) or None


TypeOptions = Annotated[str | None, Field(default=None, max_length=300), AfterValidator(normalise_type_options)]

# Codes are unique identifiers, stored upper-case and trimmed.
Code = Annotated[str, Field(min_length=1, max_length=40), AfterValidator(lambda v: v.strip().upper())]
_NAME = Field(min_length=1, max_length=120)


class GeographyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    description: str | None = None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class GeographyCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    is_active: bool = True


class GeographyUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    is_active: bool | None = None


class RegionApprover(BaseModel):
    user_id: UUID
    full_name: str
    is_active: bool


class RegionRead(GeographyRead):
    geography_id: UUID
    # Account approvers (decision 2026-12-11): approve and manage the region's accounts.
    approvers: list[RegionApprover] = []


class RegionCreate(GeographyCreate):
    geography_id: UUID
    approver_ids: list[UUID] = []


class RegionUpdate(GeographyUpdate):
    geography_id: UUID | None = None
    approver_ids: list[UUID] | None = None  # the full list; omit to keep


class ClassificationValueRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    classification_id: UUID
    code: str
    name: str
    description: str | None = None
    sort_order: int
    is_active: bool
    value_type: str | None = None  # one of the classification's type_options
    # Values of the parent classification this value applies to (empty = all).
    parent_value_ids: list[UUID] = []


class ClassificationValueCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    is_active: bool = True
    value_type: str | None = None
    parent_value_ids: list[UUID] = []


class ClassificationValueUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    sort_order: int | None = Field(default=None, ge=0)
    is_active: bool | None = None
    value_type: str | None = None  # validated only when sent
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
    capture_level: ClassificationLevel = ClassificationLevel.HEADER
    type_options: str | None = None  # CSV of the Type values its values may take
    values: list[ClassificationValueRead] = []

    @computed_field
    @property
    def is_system(self) -> bool:
        """System-defined (SBU, Service Offerings, Product): the code relies on them, so they cannot be deleted."""
        return self.code in BUILT_IN_LINE_CLASSIFICATIONS


class ClassificationCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    is_mandatory: bool = False
    depends_on_id: UUID | None = None
    is_active: bool = True
    capture_level: ClassificationLevel = ClassificationLevel.HEADER
    type_options: TypeOptions = None


class ClassificationUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    sort_order: int | None = Field(default=None, ge=0)
    is_mandatory: bool | None = None
    depends_on_id: UUID | None = None
    is_active: bool | None = None
    capture_level: ClassificationLevel | None = None
    type_options: TypeOptions = None


class SalesStructureBundle(BaseModel):
    geographies: list[GeographyRead]
    regions: list[RegionRead]
    classifications: list[ClassificationRead]
