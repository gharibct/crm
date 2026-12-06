"""Sales Organizations, Data Visibility Profiles and Corporate Teams (docs/user-access-data-visibility.md)."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

# Codes are unique identifiers, stored upper-case and trimmed.
Code = Annotated[str, Field(min_length=1, max_length=40), AfterValidator(lambda v: v.strip().upper())]
_NAME = Field(min_length=1, max_length=120)


# --- Sales Organizations -----------------------------------------------------------------------


class HierarchyNode(BaseModel):
    """One Sales User of the organization, for the hierarchy tree."""

    user_id: UUID
    full_name: str
    job_title: str | None = None
    role_name: str = ""
    reports_to_id: UUID | None = None
    is_active: bool
    visibility_profile_id: UUID | None = None
    visibility_profile_name: str = ""


class SalesOrganizationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    description: str | None = None
    head_user_id: UUID | None = None
    head_name: str = ""
    is_active: bool
    member_count: int = 0
    created_at: datetime
    updated_at: datetime


class SalesOrganizationDetail(SalesOrganizationRead):
    members: list[HierarchyNode] = []


class SalesOrganizationCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    head_user_id: UUID | None = None
    is_active: bool = True


class SalesOrganizationUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    head_user_id: UUID | None = None
    is_active: bool | None = None


class OrgMemberAdd(BaseModel):
    """Places an unclassified user or a Sales User in the organization's hierarchy."""

    user_id: UUID
    reports_to_id: UUID | None = None  # required for everyone except the Sales Head
    visibility_profile_id: UUID | None = None


class OrgMemberUpdate(BaseModel):
    """Moves a member under another manager and / or changes their Data Visibility Profile (null clears it)."""

    reports_to_id: UUID | None = None
    visibility_profile_id: UUID | None = None


# --- Data Visibility Profiles --------------------------------------------------------------------


class ProfileValueRead(BaseModel):
    value_id: UUID
    value_name: str
    classification_code: str
    classification_name: str


class ProfilePlaceRead(BaseModel):
    """A geography or region the profile grants."""

    id: UUID
    name: str
    geography_id: UUID | None = None  # regions: their geography


class VisibilityProfileRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    description: str | None = None
    hierarchy_visibility: bool
    all_data: bool
    is_active: bool
    values: list[ProfileValueRead] = []
    # Classification codes granted with "all values" (every current and future value, e.g. every Product).
    all_value_classifications: list[str] = []
    all_geographies: bool = False  # every geography and region, including ones added later
    geographies: list[ProfilePlaceRead] = []
    regions: list[ProfilePlaceRead] = []
    user_count: int = 0  # Sales Users holding it directly
    team_count: int = 0  # Corporate Teams using it
    created_at: datetime
    updated_at: datetime


class VisibilityProfileCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    hierarchy_visibility: bool = False
    all_data: bool = False
    is_active: bool = True
    value_ids: list[UUID] = []
    all_value_classifications: list[str] = []  # codes, e.g. ["PRODUCT"]: every value of that classification
    all_geographies: bool = False
    geography_ids: list[UUID] = []  # a geography covers every region in it
    region_ids: list[UUID] = []


class VisibilityProfileUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    hierarchy_visibility: bool | None = None
    all_data: bool | None = None
    is_active: bool | None = None
    value_ids: list[UUID] | None = None
    all_value_classifications: list[str] | None = None
    all_geographies: bool | None = None
    geography_ids: list[UUID] | None = None
    region_ids: list[UUID] | None = None


# --- Corporate Teams ---------------------------------------------------------------------------


class TeamMemberRead(BaseModel):
    user_id: UUID
    full_name: str
    is_active: bool


class CorporateTeamRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    description: str | None = None
    visibility_profile_id: UUID | None = None
    visibility_profile_name: str = ""
    is_active: bool
    members: list[TeamMemberRead] = []
    created_at: datetime
    updated_at: datetime


class CorporateTeamCreate(BaseModel):
    code: Code
    name: str = _NAME
    description: str | None = None
    visibility_profile_id: UUID | None = None
    is_active: bool = True
    member_ids: list[UUID] = []


class CorporateTeamUpdate(BaseModel):
    code: Code | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    visibility_profile_id: UUID | None = None
    is_active: bool | None = None
    member_ids: list[UUID] | None = None
