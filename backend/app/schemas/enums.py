"""Value sets enforced in Python, not by DB CHECK constraints. Columns store
the plain text value; these StrEnums validate it at the API boundary."""

from enum import StrEnum


class RoleCode(StrEnum):
    ADMIN = "ADMIN"
    SALES_HEAD = "SALES_HEAD"
    SALES_MANAGER = "SALES_MANAGER"
    SALESPERSON = "SALESPERSON"
    PRESALES = "PRESALES"
    DELIVERY = "DELIVERY"
    FINANCE = "FINANCE"
    LEGAL = "LEGAL"


class StageType(StrEnum):
    OPEN = "open"
    WON = "won"
    LOST = "lost"


class LookupCategory(StrEnum):
    """Admin-maintained dropdown lists that are just (label, order, active)."""

    LOSS_REASON = "LOSS_REASON"
    ACTIVITY_TYPE = "ACTIVITY_TYPE"
    ACTIVITY_PURPOSE = "ACTIVITY_PURPOSE"
    LEAD_SOURCE = "LEAD_SOURCE"
    CONTRIBUTOR_ROLE = "CONTRIBUTOR_ROLE"


class OrgMemberRole(StrEnum):
    MANAGER = "MANAGER"
    MEMBER = "MEMBER"


class LeadStatus(StrEnum):
    NEW = "New"
    CONTACTED = "Contacted"
    QUALIFIED = "Qualified"
    UNQUALIFIED = "Unqualified"
    CONVERTED = "Converted"


class InterestStatus(StrEnum):
    EXPLORING = "Exploring"
    ACTIVE = "Active"
    CONVERTED = "Converted"
    ON_HOLD = "On Hold"
    DROPPED = "Dropped"


class TargetStatus(StrEnum):
    DRAFT = "Draft"
    PUBLISHED = "Published"


class ContextType(StrEnum):
    """The one record an activity (or task) belongs to."""

    OPPORTUNITY = "opportunity"
    ACCOUNT = "account"
    LEAD = "lead"
    INTEREST = "interest"


class TaskStatus(StrEnum):
    NOT_STARTED = "Not Started"
    IN_PROGRESS = "In Progress"
    COMPLETED = "Completed"
    CANCELLED = "Cancelled"


class TaskPriority(StrEnum):
    HIGH = "High"
    MEDIUM = "Medium"
    LOW = "Low"


class Department(StrEnum):
    SALES = "Sales"
    PRESALES = "Presales"
    DELIVERY = "Delivery"
    FINANCE = "Finance"
    LEGAL = "Legal"
    OTHER = "Other"


class OppStatusFilter(StrEnum):
    OPEN = "open"
    WON = "won"
    LOST = "lost"
    CLOSED = "closed"
