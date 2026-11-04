from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import AccountStatus, ContactStatus, EngagementStatus, LifecycleStatus

_NAME = Field(min_length=1, max_length=200)
_EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


class AccountCreate(BaseModel):
    name: str = _NAME
    owner_id: UUID | None = None  # defaults to the caller
    account_type_id: UUID | None = None
    parent_account_id: UUID | None = None
    hq: str | None = None
    geography_id: UUID | None = None
    region_id: UUID | None = None
    vertical_value_id: UUID | None = None
    phone: str | None = None
    website: str | None = None
    currency: str = "USD"
    billing_address: str | None = None
    description: str | None = None
    is_strategic: bool = False
    verified_customer_since: date | None = None
    # Set after the user has reviewed the potential duplicates returned by a 409.
    ignore_duplicates: bool = False


class AccountUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    owner_id: UUID | None = None
    account_type_id: UUID | None = None
    parent_account_id: UUID | None = None
    hq: str | None = None
    geography_id: UUID | None = None
    region_id: UUID | None = None
    vertical_value_id: UUID | None = None
    phone: str | None = None
    website: str | None = None
    currency: str | None = None
    billing_address: str | None = None
    description: str | None = None
    is_strategic: bool | None = None
    verified_customer_since: date | None = None


class AccountStatusChange(BaseModel):
    status: AccountStatus
    remarks: str | None = None


class FyValue(BaseModel):
    fy: str
    value: float


class AccountRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    short_name: str = ""  # derived: name without legal suffixes (services/accounts.short_name)
    owner_id: UUID
    owner_name: str = ""
    account_type_id: UUID | None = None
    account_type: str = ""
    parent_account_id: UUID | None = None
    parent_account_name: str = ""
    hq: str | None = None
    geography_id: UUID | None = None
    geography_name: str = ""
    region_id: UUID | None = None
    region_name: str = ""
    vertical_value_id: UUID | None = None
    vertical_name: str = ""
    phone: str | None = None
    website: str | None = None
    currency: str
    billing_address: str | None = None
    description: str | None = None
    is_strategic: bool
    account_status: AccountStatus
    lifecycle_status: LifecycleStatus
    engagement_status: EngagementStatus
    last_interaction_date: date | None = None
    verified_customer_since: date | None = None
    # System-derived (USD).
    customer_value: float = 0
    open_order_value: float = 0
    first_order_date: date | None = None
    last_order_date: date | None = None
    customer_since: date | None = None
    last_won_date: date | None = None
    open_pipeline: float = 0
    weighted_pipeline: float = 0
    open_opportunity_count: int = 0
    open_order_count: int = 0
    # Closed Won initiatives (USD) whose close date falls in the current financial year.
    won_this_fy: float = 0
    won_this_fy_count: int = 0
    current_fy: str = ""
    contact_count: int = 0
    order_value_by_fy: list[FyValue] = []
    # Review A1 / A6 (services/accounts): why it needs attention, days since the last interaction
    # (else since creation), and whether an Active contact holds a key role.
    attention_reasons: list[str] = []
    days_since_interaction: int = 0
    has_key_contact: bool = False
    can_edit: bool = False
    created_by: UUID
    created_at: datetime
    updated_at: datetime


class DuplicateRead(BaseModel):
    id: UUID
    code: str
    name: str
    reason: str
    status: str
    detail: str = ""


class ContactCreate(BaseModel):
    account_id: UUID
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    designation: str | None = None
    department_id: UUID | None = None
    email: str | None = Field(default=None, pattern=_EMAIL, max_length=200)
    mobile: str | None = None
    office_phone: str | None = None
    account_role_id: UUID | None = None
    remarks: str | None = None
    ignore_duplicates: bool = False


class ContactUpdate(BaseModel):
    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, min_length=1, max_length=100)
    designation: str | None = None
    department_id: UUID | None = None
    email: str | None = Field(default=None, pattern=_EMAIL, max_length=200)
    mobile: str | None = None
    office_phone: str | None = None
    account_role_id: UUID | None = None
    status: ContactStatus | None = None
    remarks: str | None = None


class ContactRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    account_id: UUID
    account_name: str = ""
    account_status: AccountStatus | None = None
    first_name: str
    last_name: str
    full_name: str
    designation: str | None = None
    department_id: UUID | None = None
    department: str = ""  # label
    email: str | None = None
    mobile: str | None = None
    office_phone: str | None = None
    account_role_id: UUID | None = None
    account_role: str = ""
    status: ContactStatus
    remarks: str | None = None
    # Active contact of an Approved account: selectable in initiatives / activities.
    selectable: bool = False
    # Role coverage of the contact's account (Contacts "By account" view and the drawer's role cards):
    # labels of the Contact Roles held by Active contacts there, and whether one of them is a key role.
    account_covered_roles: list[str] = []
    account_has_key_contact: bool = True
    created_at: datetime
    updated_at: datetime


class AccountSummary(BaseModel):
    """Review A2: group-card counts (other filters applied, not the card's own) and totals (USD) of
    exactly the filtered list."""

    cards: dict[str, int]
    count: int
    open_pipeline: float
    customer_value: float


class CoverageSummary(BaseModel):
    """Review A6: Approved accounts with no Active contact in a key role."""

    gap_accounts: int
