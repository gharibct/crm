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


class MainStatus(StrEnum):
    """Fixed; ordered (a lower index is an earlier status)."""

    PROSPECT = "Prospect"
    LEAD = "Lead"
    OPPORTUNITY = "Opportunity"

    @property
    def rank(self) -> int:
        return list(MainStatus).index(self)


class StageType(StrEnum):
    OPEN = "open"
    WON = "won"
    LOST = "lost"


class FunnelCode(StrEnum):
    L3 = "L3"
    L2 = "L2"
    L1 = "L1"
    L0 = "L0"
    L0X = "L0-X"
    LOST = "Lost"


class TargetDimension(StrEnum):
    """What a Sales Target is set for: exactly one value of one of these (no combinations, no teams)."""

    GEOGRAPHY = "geography"
    REGION = "region"
    SALESPERSON = "salesperson"
    CLASSIFICATION = "classification"


class ClosedOutcome(StrEnum):
    WON = "won"
    LOST = "lost"


class LookupCategory(StrEnum):
    """Admin-maintained dropdown lists that are just (label, description, order, active)."""

    LOSS_REASON = "LOSS_REASON"
    ACTIVITY_TYPE = "ACTIVITY_TYPE"
    ACTIVITY_PURPOSE = "ACTIVITY_PURPOSE"
    LEAD_SOURCE = "LEAD_SOURCE"
    LEAD_TYPE = "LEAD_TYPE"
    BUSINESS_CATEGORY = "BUSINESS_CATEGORY"
    CONTRIBUTOR_ROLE = "CONTRIBUTOR_ROLE"
    CONTACT_ROLE = "CONTACT_ROLE"
    ACCOUNT_TYPE = "ACCOUNT_TYPE"
    HOLD_REASON = "HOLD_REASON"
    SALES_ITEM_CATEGORY = "SALES_ITEM_CATEGORY"
    REVENUE_STREAM = "REVENUE_STREAM"


class AccountStatus(StrEnum):
    FRESH = "Fresh"
    APPROVED = "Approved"
    INACTIVE = "Inactive"


class LifecycleStatus(StrEnum):
    PROSPECT = "Prospect"
    LEAD = "Lead"
    OPPORTUNITY = "Opportunity"
    CUSTOMER = "Customer"


class EngagementStatus(StrEnum):
    ACTIVE = "Active"
    DORMANT = "Dormant"


class ContactStatus(StrEnum):
    ACTIVE = "Active"
    INACTIVE = "Inactive"


class Disposition(StrEnum):
    """Early-stage outcomes; not Main Status values."""

    UNQUALIFIED = "Unqualified"
    NOT_INTERESTED = "Not Interested"


class OriginType(StrEnum):
    SPLIT = "Split"  # shares the origin's history up to the split
    FOLLOW_ON = "Follow-on"  # revived / additional business after a closed initiative; own history


class InitiativeState(StrEnum):
    """Derived list filter: where an initiative stands overall."""

    OPEN = "open"  # not closed, not disposed (on hold included)
    ACTIVE = "active"  # open and not on hold
    ON_HOLD = "on_hold"
    WON = "won"
    LOST = "lost"
    CLOSED = "closed"  # won or lost
    DISPOSED = "disposed"


class OrderStatus(StrEnum):
    DRAFT = "Draft"
    OPEN = "Open"
    COMPLETED = "Completed"
    CANCELLED = "Cancelled"


class OrderType(StrEnum):
    CURRENT = "Current"
    HISTORICAL = "Historical"


class ContextType(StrEnum):
    """The primary context of an activity."""

    ACCOUNT = "account"
    INITIATIVE = "initiative"


class TaskStatus(StrEnum):
    NOT_STARTED = "Not Started"
    IN_PROGRESS = "In Progress"
    COMPLETED = "Completed"
    CANCELLED = "Cancelled"


class ForecastCategory(StrEnum):
    """Pipeline & Forecast dashboard grouping, derived from the funnel code (docs/REQUIREMENTS.md)."""

    COMMIT = "Commit"  # L1: negotiation / contract
    BEST_CASE = "Best case"  # L2: proposal
    PIPELINE = "Pipeline"  # L3 and anything unmapped


class PipelineSort(StrEnum):
    VALUE = "value"  # largest first
    CLOSE = "close"  # earliest expected close first, undated last
    DAYS = "days"  # longest in stage first


class AgeingBucket(StrEnum):
    D0_30 = "0-30"
    D31_60 = "31-60"
    D61_90 = "61-90"
    D90_PLUS = "90+"
