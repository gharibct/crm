from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import InterestStatus, LeadStatus

_NAME = Field(min_length=1, max_length=200)


class AccountCreate(BaseModel):
    name: str = _NAME
    industry: str | None = None
    geography: str | None = None
    owner_id: UUID | None = None  # defaults to the caller
    email: str | None = None
    phone: str | None = None
    city: str | None = None
    remarks: str | None = None


class AccountUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    industry: str | None = None
    geography: str | None = None
    owner_id: UUID | None = None
    email: str | None = None
    phone: str | None = None
    city: str | None = None
    remarks: str | None = None


class AccountRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    industry: str | None = None
    geography: str | None = None
    owner_id: UUID
    owner_name: str = ""
    email: str | None = None
    phone: str | None = None
    city: str | None = None
    remarks: str | None = None
    contact_count: int = 0
    open_opportunity_count: int = 0
    open_pipeline: float = 0
    created_at: datetime
    updated_at: datetime


class ContactCreate(BaseModel):
    account_id: UUID
    name: str = _NAME
    designation: str | None = None
    email: str | None = None
    phone: str | None = None
    remarks: str | None = None


class ContactUpdate(BaseModel):
    account_id: UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=200)
    designation: str | None = None
    email: str | None = None
    phone: str | None = None
    remarks: str | None = None


class ContactRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    account_id: UUID
    account_name: str = ""
    name: str
    designation: str | None = None
    email: str | None = None
    phone: str | None = None
    remarks: str | None = None
    created_at: datetime
    updated_at: datetime


class LeadCreate(BaseModel):
    name: str = _NAME
    company: str = _NAME
    designation: str | None = None
    email: str | None = None
    phone: str | None = None
    source_id: UUID | None = None
    owner_id: UUID | None = None
    # Converted is reached only through POST /leads/{id}/convert.
    status: LeadStatus = LeadStatus.NEW
    notes: str | None = None
    remarks: str | None = None


class LeadUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    company: str | None = Field(default=None, min_length=1, max_length=200)
    designation: str | None = None
    email: str | None = None
    phone: str | None = None
    source_id: UUID | None = None
    owner_id: UUID | None = None
    status: LeadStatus | None = None
    notes: str | None = None
    remarks: str | None = None


class LeadRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    company: str
    designation: str | None = None
    email: str | None = None
    phone: str | None = None
    source_id: UUID | None = None
    owner_id: UUID
    owner_name: str = ""
    status: LeadStatus
    notes: str | None = None
    remarks: str | None = None
    created_by: UUID
    converted_at: datetime | None = None
    converted_account_id: UUID | None = None
    converted_contact_id: UUID | None = None
    converted_opportunity_id: UUID | None = None
    created_at: datetime
    updated_at: datetime


class LeadConvert(BaseModel):
    # Exactly one of: link an existing account, or create one from the lead's company.
    account_id: UUID | None = None
    industry: str | None = None
    geography: str | None = None
    create_contact: bool = True


class LeadConvertResult(BaseModel):
    lead: LeadRead
    account_id: UUID
    contact_id: UUID | None = None


class InterestCreate(BaseModel):
    title: str = _NAME
    account_id: UUID
    owner_id: UUID | None = None
    description: str | None = None
    status: InterestStatus = InterestStatus.EXPLORING
    remarks: str | None = None


class InterestUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    account_id: UUID | None = None
    owner_id: UUID | None = None
    description: str | None = None
    status: InterestStatus | None = None
    remarks: str | None = None


class InterestRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    title: str
    account_id: UUID
    account_name: str = ""
    owner_id: UUID
    owner_name: str = ""
    description: str | None = None
    status: InterestStatus
    remarks: str | None = None
    opportunity_ids: list[UUID] = []
    created_by: UUID
    created_at: datetime
    updated_at: datetime


class InterestHistoryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    text: str
    created_by: UUID | None = None
    created_by_name: str = ""
    created_at: datetime


class InterestLink(BaseModel):
    opportunity_id: UUID
