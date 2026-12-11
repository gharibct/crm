from datetime import date
from uuid import UUID

from pydantic import BaseModel

from app.schemas.analytics import DealRow


class HomeQuarter(BaseModel):
    """The current fiscal quarter in the caller's scope; the same figures as the Pipeline & Forecast hero."""

    label: str
    scope_label: str  # "your quota" | "<team> team" | "company"
    won: float  # L0 + L0-X
    won_l0x: float = 0  # the L0-X part of won (shown apart, decision 2026-12-11)
    commit: float
    best_case: float
    pipeline: float
    forecast: float  # won + commit; best case is upside and never added
    target: float | None
    gap: float | None
    open_value: float  # commit + best case + pipeline expected to close in the quarter
    remaining: float | None  # target - won
    coverage: float | None
    won_deals: int
    commit_deals: int
    best_case_deals: int
    pace_pct: float  # share of the quarter elapsed
    drill: dict[str, str]


class HomeTaskRow(BaseModel):
    """One line of the task list: a task (tick-box), a planned activity or a lead / opportunity follow-up."""

    kind: str  # task | activity | lead_follow_up | follow_up (an opportunity)
    id: UUID
    title: str
    context: str  # "Account · Lead / Opportunity"
    due_date: date
    days_overdue: int  # 0 = due today
    assignee_name: str | None = None  # manager view
    next_step: str | None = None  # follow-up rows
    can_progress: bool = False  # tasks: the caller may tick it


class HomeTasks(BaseModel):
    overdue: int
    due_today: int
    open_total: int
    oldest_overdue_days: int
    rows: list[HomeTaskRow]


class HomeDeals(BaseModel):
    attention_count: int
    open_count: int
    rows: list[DealRow]
    drill: dict[str, str]


class HomeDraftOrder(BaseModel):
    id: UUID
    code: str
    account_name: str
    opportunity_id: UUID | None
    opportunity_name: str
    value: float  # USD
    days_waiting: int  # since the opportunity was won


class HomeDraftOrders(BaseModel):
    count: int
    total_value: float
    oldest_days: int
    rows: list[HomeDraftOrder]


class HomeFreshAccount(BaseModel):
    id: UUID
    name: str
    created_by_name: str
    days_waiting: int


class HomeFreshAccounts(BaseModel):
    count: int
    oldest_days: int
    rows: list[HomeFreshAccount]


class HomeWaiting(BaseModel):
    draft_orders: HomeDraftOrders | None = None
    fresh_accounts: HomeFreshAccounts | None = None
    can_approve: bool = False  # assigning roles open the account's Change status dialog


class HomeQuietAccount(BaseModel):
    id: UUID
    name: str
    status_label: str  # lifecycle status
    owner_name: str
    manager_name: str  # the owner's reporting manager
    last_interaction_date: date | None
    days_quiet: int
    never_contacted: bool
    open_value: float  # USD of open opportunities


class HomeQuiet(BaseModel):
    count: int
    stale_days: int
    strategic_only: bool
    rows: list[HomeQuietAccount]


class HomeActivityRow(BaseModel):
    id: UUID
    subject: str
    account_name: str
    owner_name: str
    activity_at: str  # ISO datetime


class HomeMemberActivity(BaseModel):
    user_id: UUID
    name: str
    activities: int
    accounts: int
    last_activity: date | None


class HomeActivity(BaseModel):
    colleagues: list[HomeActivityRow] | None = None  # salesperson view
    members: list[HomeMemberActivity] | None = None  # manager view


class HomePersonRow(BaseModel):
    """A salesperson (manager view) or a sales team (head view) in the quarter."""

    key: str
    label: str
    target: float | None
    won: float  # L0 + L0-X
    won_l0x: float = 0  # the L0-X part of won
    commit: float
    attainment: float | None  # won / target
    coverage: float | None
    open_count: int
    attention_count: int
    drill: dict[str, str]


class HomePeople(BaseModel):
    group_label: str  # "By direct report"
    rows: list[HomePersonRow]
    total: HomePersonRow


class HomeSummary(BaseModel):
    view: str  # salesperson | manager | head
    today: date
    quarter_label: str
    week: int
    weeks: int
    reporting_currency: str
    quarter: HomeQuarter
    tasks: HomeTasks | None
    deals: HomeDeals
    waiting: HomeWaiting
    quiet: HomeQuiet
    activity: HomeActivity | None
    people: HomePeople | None
    can_create: bool  # quick actions
