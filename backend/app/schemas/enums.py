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
    # Task titles offered as quick picks in the task drawer.
    TASK_TEMPLATE = "TASK_TEMPLATE"
    # Contact departments (review C1).
    DEPARTMENT = "DEPARTMENT"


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


class ActivityWho(StrEnum):
    """Whose activities the Activities page shows, within the caller's visibility."""

    MINE = "mine"  # owned by the caller
    TEAM = "team"  # the caller and everyone in a team they manage or belong to
    ALL = "all"  # everything the caller may see


class ActivityPeriod(StrEnum):
    """Relative activity date ranges, resolved on the server so a shared link stays relative.
    CUSTOM uses date_from / date_to; ALL is no restriction (kept in the URL as a value)."""

    THIS_WEEK = "this_week"  # Monday-based
    THIS_MONTH = "this_month"
    THIS_QUARTER = "this_quarter"  # fiscal quarter
    LAST_60 = "last_60"
    CUSTOM = "custom"
    ALL = "all"


class TaskStatus(StrEnum):
    NOT_STARTED = "Not Started"
    IN_PROGRESS = "In Progress"
    COMPLETED = "Completed"
    CANCELLED = "Cancelled"


class TaskView(StrEnum):
    """Task list populations (all within the caller's task visibility). The Tasks page tiles
    use MINE, GIVEN, TEAM_OVERDUE, WEEK and ALL with `state` splitting open from closed; the
    others are kept for links and older callers."""

    MINE = "mine"  # assigned to the caller
    MINE_OPEN = "mine_open"
    ASSIGNED = "assigned"  # assigned by the caller (including to themselves)
    GIVEN = "given"  # assigned by the caller to someone else
    OPEN = "open"
    OVERDUE = "overdue"  # open and past due
    TEAM_OVERDUE = "team_overdue"  # due before today, any status (open ones are the overdue)
    WEEK = "week"  # due today to Sunday
    DONE = "done"
    ALL = "all"


class TaskListState(StrEnum):
    OPEN = "open"  # Not Started / In Progress
    CLOSED = "closed"  # Completed / Cancelled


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
