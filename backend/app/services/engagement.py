"""Activity and task list filters, shared by the list endpoints, the activity type counts
and the Task Status report; and the Activities page summary tiles."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import case, distinct, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, activity_scope_conditions, task_scope_conditions
from app.models.accounts import Account
from app.models.engagement import Activity, ActivityContact, Task
from app.models.sales_structure import SalesTeam, SalesTeamMember
from app.schemas.engagement import ActivitySummary
from app.schemas.enums import AccountStatus, ActivityPeriod, ActivityWho, TaskListState, TaskStatus, TaskView
from app.services.reference import ConfigSnapshot, add_months

OPEN_TASK = (TaskStatus.NOT_STARTED.value, TaskStatus.IN_PROGRESS.value)
CLOSED_TASK = (TaskStatus.COMPLETED.value, TaskStatus.CANCELLED.value)


def week_end(today: date) -> date:
    """Sunday of today's (Monday-based) week: "Due this week" runs today to Sunday."""
    return today + timedelta(days=6 - today.weekday())
# Summary tiles: the "recent" window, and how many quiet accounts the caption names.
RECENT_DAYS = 30
QUIET_NAMES = 3


def who_conditions(owner_column, scope: Scope, who: ActivityWho | None) -> list:
    """Mine / My teams / Everyone on top of (never instead of) the caller's visibility.
    "My teams" works for every role: the members and managers of each active team the caller
    manages or belongs to, plus the caller (a salesperson sees their team-mates' work too)."""
    if who == ActivityWho.MINE:
        return [owner_column == scope.user_id]
    if who != ActivityWho.TEAM:
        return []
    managed = select(SalesTeam.id).where(SalesTeam.manager_id == scope.user_id, SalesTeam.is_active.is_(True))
    joined = select(SalesTeamMember.team_id).join(SalesTeam, SalesTeam.id == SalesTeamMember.team_id).where(
        SalesTeamMember.user_id == scope.user_id, SalesTeam.is_active.is_(True))
    members = select(SalesTeamMember.user_id).where(or_(SalesTeamMember.team_id.in_(managed), SalesTeamMember.team_id.in_(joined)))
    managers = select(SalesTeam.manager_id).where(or_(SalesTeam.id.in_(managed), SalesTeam.id.in_(joined)))
    return [or_(owner_column == scope.user_id, owner_column.in_(members), owner_column.in_(managers))]


def period_dates(
    cfg: ConfigSnapshot, period: ActivityPeriod | None, date_from: date | None, date_to: date | None, today: date | None = None,
) -> tuple[date | None, date | None]:
    """A named period -> inclusive (from, to) dates; CUSTOM or no period keeps the given dates.
    Ranges include planned (future) activities that fall inside them."""
    today = today or date.today()
    match period:
        case ActivityPeriod.THIS_WEEK:
            monday = today - timedelta(days=today.weekday())
            return monday, monday + timedelta(days=6)
        case ActivityPeriod.THIS_MONTH:
            first = today.replace(day=1)
            return first, add_months(first, 1) - timedelta(days=1)
        case ActivityPeriod.THIS_QUARTER:
            quarter = cfg.quarter_of(today)
            return quarter.start, quarter.end
        case ActivityPeriod.LAST_60:
            return today - timedelta(days=59), None
        case ActivityPeriod.ALL:
            return None, None
    return date_from, date_to


def activity_filter_conditions(
    scope: Scope, *, search=None, account_id=None, initiative_id=None, contact_id=None, context_type=None,
    type_id=None, purpose_id=None, owner_id=None, date_from: date | None = None, date_to: date | None = None,
    who: ActivityWho | None = None,
) -> list:
    conditions = list(activity_scope_conditions(scope)) + who_conditions(Activity.owner_id, scope, who)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(Activity.subject.ilike(pattern), Activity.code.ilike(pattern)))
    for column, value in ((Activity.account_id, account_id), (Activity.initiative_id, initiative_id),
                          (Activity.type_id, type_id), (Activity.purpose_id, purpose_id), (Activity.owner_id, owner_id)):
        if value is not None:
            conditions.append(column == value)
    if context_type:
        conditions.append(Activity.context_type == context_type.value)
    if contact_id:
        conditions.append(Activity.id.in_(select(ActivityContact.activity_id).where(ActivityContact.contact_id == contact_id)))
    if date_from:
        conditions.append(Activity.activity_at >= datetime.combine(date_from, datetime.min.time(), UTC))
    if date_to:
        conditions.append(Activity.activity_at < datetime.combine(date_to + timedelta(days=1), datetime.min.time(), UTC))
    return conditions


def _midnight(d: date) -> datetime:
    return datetime.combine(d, datetime.min.time(), UTC)


async def activity_summary(
    db: AsyncSession, scope: Scope, who: ActivityWho | None, today: date | None = None, now: datetime | None = None,
) -> ActivitySummary:
    """Activities page tiles. Counts only what has happened (planned activities are excluded) and
    only what the caller may see. Quiet accounts use the derived last interaction date (customer
    interactions only), so an internal meeting doesn't make an account look looked-after."""
    today, now = today or date.today(), now or datetime.now(UTC)
    visible = [*activity_scope_conditions(scope), *who_conditions(Activity.owner_id, scope, who), Activity.activity_at <= now]

    async def counts(since: datetime) -> tuple[int, int]:
        row = (await db.execute(
            select(func.count(), func.count(distinct(Activity.account_id))).where(*visible, Activity.activity_at >= since)
        )).one()
        return row[0], row[1]

    week, week_accounts = await counts(_midnight(today - timedelta(days=today.weekday())))
    recent, recent_accounts = await counts(_midnight(today - timedelta(days=RECENT_DAYS)))
    cutoff = today - timedelta(days=RECENT_DAYS)
    quiet = [Account.account_status == AccountStatus.APPROVED.value, *who_conditions(Account.owner_id, scope, who),
             or_(Account.last_interaction_date.is_(None), Account.last_interaction_date < cutoff)]
    quiet_count = (await db.execute(select(func.count()).select_from(Account).where(*quiet))).scalar_one()
    # Never-contacted first, then the longest silence (portable: no NULLS FIRST).
    names = list((await db.execute(
        select(Account.name).where(*quiet)
        .order_by(Account.last_interaction_date.is_(None).desc(), Account.last_interaction_date, Account.name).limit(QUIET_NAMES)
    )).scalars())
    follow_ups = (await db.execute(
        select(func.count()).select_from(Task).where(
            Task.source_activity_id.in_(select(Activity.id).where(*visible)),
            Task.created_at >= now - timedelta(days=RECENT_DAYS),
        )
    )).scalar_one()
    return ActivitySummary(
        this_week=week, this_week_accounts=week_accounts, last_30_days=recent, last_30_days_accounts=recent_accounts,
        quiet_accounts=quiet_count, quiet_account_names=names, follow_ups_created=follow_ups,
    )


def task_filter_conditions(
    scope: Scope, *, view=None, status_=None, assignee_id=None, account_id=None, initiative_id=None,
    source_activity_id=None, overdue=None, due_from=None, due_to=None, search=None, today: date | None = None,
    state: TaskListState | None = None,
) -> list:
    today = today or date.today()
    conditions = list(task_scope_conditions(scope))
    if state == TaskListState.OPEN:
        conditions.append(Task.status.in_(OPEN_TASK))
    elif state == TaskListState.CLOSED:
        conditions.append(Task.status.in_(CLOSED_TASK))
    match view:
        case "mine":
            conditions += [Task.assignee_id == scope.user_id]
        case "mine_open":  # default view for most roles (review T1)
            conditions += [Task.assignee_id == scope.user_id, Task.status.in_(OPEN_TASK)]
        case "assigned":
            conditions += [Task.assigned_by == scope.user_id]
        case "given":
            conditions += [Task.assigned_by == scope.user_id, Task.assignee_id != scope.user_id]
        case "team_overdue":
            conditions += [Task.due_date < today]
        case "week":
            conditions += [Task.due_date >= today, Task.due_date <= week_end(today)]
        case "open":
            conditions += [Task.status.in_(OPEN_TASK)]
        case "overdue":
            conditions += [Task.status.in_(OPEN_TASK), Task.due_date < today]
        case "done":
            conditions += [Task.status.in_(CLOSED_TASK)]
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(Task.title.ilike(pattern), Task.code.ilike(pattern)))
    if status_:
        conditions.append(Task.status == status_.value)
    for column, value in ((Task.assignee_id, assignee_id), (Task.account_id, account_id),
                          (Task.initiative_id, initiative_id), (Task.source_activity_id, source_activity_id)):
        if value is not None:
            conditions.append(column == value)
    if overdue is True:
        conditions += [Task.status.in_(OPEN_TASK), Task.due_date < today]
    elif overdue is False:
        conditions.append(or_(Task.status.not_in(OPEN_TASK), Task.due_date >= today))
    if due_from:
        conditions.append(Task.due_date >= due_from)
    if due_to:
        conditions.append(Task.due_date <= due_to)
    return conditions


async def task_group_counts(db: AsyncSession, conditions: list, today: date | None = None) -> dict[str, int]:
    """The Tasks page group headers for one filtered population: open tasks by due date (Overdue /
    Today / Later), and the closed ones (Completed and cancelled). One grouped query."""
    today = today or date.today()
    group = case(
        (Task.status.in_(CLOSED_TASK), "closed"),
        (Task.due_date < today, "overdue"),
        (Task.due_date == today, "today"),
        else_="later",
    )
    counts = {"overdue": 0, "today": 0, "later": 0, "closed": 0}
    for key, n in (await db.execute(select(group, func.count()).where(*conditions).group_by(group))).tuples():
        counts[key] = n
    return counts
