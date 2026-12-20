"""Activity and task list filters, shared by the list endpoints, the activity type counts
and the Task Status report; and the Activities page summary tiles."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import case, distinct, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, activity_scope_conditions, task_scope_conditions
from app.crud.audit import diff, record_audit
from app.models.accounts import Account, Contact
from app.models.engagement import Activity, ActivityContact, Task
from app.models.lead import Lead, LeadHistory
from app.models.opportunity import Opportunity, OpportunityHistory
from app.schemas.engagement import ActivityCreate, ActivitySummary, NextStepIn, TaskCreate
from app.schemas.enums import (
    AccountStatus,
    ActivityPeriod,
    ActivityWho,
    ContactStatus,
    ContextType,
    LeadStatus,
    LookupCategory,
    TaskListState,
    TaskStatus,
    TaskView,
)
from app.services import accounts as account_svc
from app.services import leads as lead_svc
from app.services import notifications as notify_svc
from app.services import opportunities as opportunity_svc
from app.services.code_generator import generate_code
from app.services.reference import ConfigSnapshot, add_months, load_config, require_active_user, require_lookup, unprocessable

OPEN_TASK = (TaskStatus.NOT_STARTED.value, TaskStatus.IN_PROGRESS.value)
CLOSED_TASK = (TaskStatus.COMPLETED.value, TaskStatus.CANCELLED.value)


def week_end(today: date) -> date:
    """Sunday of today's (Monday-based) week: "Due this week" runs today to Sunday."""
    return today + timedelta(days=6 - today.weekday())
# Summary tiles: the "recent" window, and how many quiet accounts the caption names.
RECENT_DAYS = 30
QUIET_NAMES = 3


def who_conditions(owner_column, scope: Scope, who: ActivityWho | None) -> list:
    """Mine / My team / Everyone on top of (never instead of) the caller's visibility. "My team" is the caller
    and everyone reporting to them, directly or indirectly."""
    if who == ActivityWho.MINE:
        return [owner_column == scope.user_id]
    if who != ActivityWho.TEAM:
        return []
    return [owner_column.in_(scope.people)]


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
    scope: Scope, *, search=None, account_id=None, lead_id=None, opportunity_id=None, contact_id=None, context_type=None,
    type_id=None, purpose_id=None, owner_id=None, date_from: date | None = None, date_to: date | None = None,
    who: ActivityWho | None = None,
) -> list:
    conditions = list(activity_scope_conditions(scope)) + who_conditions(Activity.owner_id, scope, who)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(Activity.subject.ilike(pattern), Activity.code.ilike(pattern)))
    for column, value in ((Activity.account_id, account_id), (Activity.lead_id, lead_id), (Activity.opportunity_id, opportunity_id),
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
    quiet = [Account.is_hidden.is_(False), Account.account_status == AccountStatus.APPROVED.value, *who_conditions(Account.owner_id, scope, who),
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
    scope: Scope, *, view=None, status_=None, assignee_id=None, account_id=None, lead_id=None, opportunity_id=None,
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
                          (Task.lead_id, lead_id), (Task.opportunity_id, opportunity_id), (Task.source_activity_id, source_activity_id)):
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


# --- Create (the endpoints and the capture agent run the same code) -------------------


async def approved_account(db: AsyncSession, account_id: UUID) -> Account:
    account = await db.get(Account, account_id)
    if account is None:
        raise unprocessable("Unknown account.")
    if account.account_status != AccountStatus.APPROVED.value:
        raise unprocessable(f"Only Approved accounts can be used (this one is {account.account_status}).", "ACCOUNT_NOT_APPROVED")
    return account


async def get_scoped_activity(db: AsyncSession, scope: Scope, activity_id: UUID) -> Activity:
    obj = (await db.execute(select(Activity).where(Activity.id == activity_id, *activity_scope_conditions(scope)))).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Activity not found")
    return obj


async def set_activity_contacts(db: AsyncSession, activity: Activity, contact_ids: list[UUID]) -> None:
    """Contacts are optional, must belong to the activity's account, and new ones must
    be Active. Existing references survive later contact changes."""
    current = {r.contact_id: r for r in (await db.execute(select(ActivityContact).where(ActivityContact.activity_id == activity.id))).scalars()}
    wanted = list(dict.fromkeys(contact_ids))
    for contact_id in wanted:
        if contact_id in current:
            continue
        contact = await db.get(Contact, contact_id)
        if contact is None or contact.account_id != activity.account_id:
            raise unprocessable("Selected contacts must belong to the activity's account.")
        if contact.status != ContactStatus.ACTIVE.value:
            raise unprocessable(f"{contact.full_name} is Inactive and cannot be selected.")
        db.add(ActivityContact(id=uuid4(), activity_id=activity.id, contact_id=contact_id))
    for contact_id, row in current.items():
        if contact_id not in wanted:
            await db.delete(row)
    await db.flush()


async def record_start(db: AsyncSession, record: Lead | Opportunity) -> date:
    """When the lead / opportunity began: the earlier of its creation date and its first Stage history effective
    date (stages may be back-dated). A split opportunity shows its origin's history up to the split, so the
    origin's start applies (followed back through every origin)."""
    starts: list[date] = []
    seen: set[UUID] = set()
    current = record
    while current is not None and current.id not in seen:
        seen.add(current.id)
        created = current.created_at if current.created_at.tzinfo else current.created_at.replace(tzinfo=UTC)
        starts.append(created.date())
        if isinstance(current, Lead):
            first = await db.scalar(select(func.min(LeadHistory.effective_date)).where(LeadHistory.lead_id == current.id))
            following = None
        else:
            first = await db.scalar(select(func.min(OpportunityHistory.effective_date)).where(OpportunityHistory.opportunity_id == current.id))
            following = await db.get(Opportunity, current.origin_opportunity_id) if current.origin_opportunity_id else None
        if first:
            starts.append(first)
        current = following
    return min(starts)


async def check_activity_date(db: AsyncSession, record: Lead | Opportunity, activity_at: datetime) -> None:
    """Decision 2026-11-04 (review D1). Later and future (planned) dates are fine."""
    start = await record_start(db, record)
    when = activity_at if activity_at.tzinfo else activity_at.replace(tzinfo=UTC)
    if when.date() < start:
        raise unprocessable(
            f"{record.code} began on {start.isoformat()}: an activity on it can't be dated earlier.",
            "ACTIVITY_BEFORE_RECORD", record_start=start.isoformat(),
        )


def _next_step_changes(cfg: ConfigSnapshot, scope: Scope, record: Lead | Opportunity, update: NextStepIn) -> dict:
    """Decision 2026-11-04: the Log activity drawer may update the lead's / opportunity's next step and follow-up
    date. Same rights and locks as Edit: the owner, their manager or leadership (403 otherwise), never on closed,
    converted or disqualified records."""
    changes = {"next_step": (update.next_step or "").strip() or None, "next_follow_up_date": update.next_follow_up_date}
    if isinstance(record, Lead):
        lead_svc.require_editable(scope, record)
        if record.status != LeadStatus.OPEN.value:
            raise unprocessable("This lead is closed and its next step can't change.", "LEAD_CLOSED")
    else:
        opportunity_svc.require_editable(scope, record)
        opportunity_svc.check_edit_locks(cfg, record, changes, 0)
    return changes


async def _apply_next_step(db: AsyncSession, scope: Scope, record: Lead | Opportunity, changes: dict, activity: Activity) -> None:
    delta = diff(record, changes)
    if not delta:
        return
    for name, value in changes.items():
        setattr(record, name, value)
    record.updated_by, record.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    kind = "lead" if isinstance(record, Lead) else "opportunity"
    await record_audit(db, user_id=scope.user_id, action=f"{kind}.update", entity_type=kind, entity_id=record.id,
                       details={"changes": delta, "source_activity": activity.code})


async def _context_record(
    db: AsyncSession, scope: Scope, lead_id: UUID | None, opportunity_id: UUID | None
) -> Lead | Opportunity | None:
    """The activity's / task's lead or opportunity (scoped: 404 when out of view); at most one of them."""
    if lead_id and opportunity_id:
        raise unprocessable("Link either a lead or an opportunity, not both.")
    if lead_id:
        return await lead_svc.get_scoped(db, scope, lead_id)
    if opportunity_id:
        return await opportunity_svc.get_scoped(db, scope, opportunity_id)
    return None


async def create_activity(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, payload: ActivityCreate) -> Activity:
    """Optionally also updates the lead's / opportunity's next step and creates one follow-up task, in
    the same transaction (the Log activity drawer): everything is saved or nothing is."""
    require_lookup(cfg, payload.type_id, LookupCategory.ACTIVITY_TYPE, "activity type")
    require_lookup(cfg, payload.purpose_id, LookupCategory.ACTIVITY_PURPOSE, "activity purpose")
    record: Lead | Opportunity | None = None
    if payload.context_type == ContextType.LEAD:
        if payload.lead_id is None or payload.opportunity_id is not None:
            raise unprocessable("Select the lead.")
        record = await lead_svc.get_scoped(db, scope, payload.lead_id)
    elif payload.context_type == ContextType.OPPORTUNITY:
        if payload.opportunity_id is None or payload.lead_id is not None:
            raise unprocessable("Select the opportunity.")
        record = await opportunity_svc.get_scoped(db, scope, payload.opportunity_id)
        if reason := opportunity_svc.closed_reason(cfg, record, "activities can't be logged on it"):
            raise unprocessable(reason, "OPPORTUNITY_CLOSED")
    if record is not None:
        if payload.account_id and payload.account_id != record.account_id:
            raise unprocessable(f"The account must be the {payload.context_type.value}'s account.")
        account = await approved_account(db, record.account_id)
        await check_activity_date(db, record, payload.activity_at)
    else:
        if payload.account_id is None or payload.lead_id is not None or payload.opportunity_id is not None:
            raise unprocessable("An account-level activity needs an account and no lead or opportunity.")
        account = await approved_account(db, payload.account_id)
    next_step: dict | None = None
    if payload.next_step_update is not None:
        if record is None:
            raise unprocessable("Only an activity on a lead or opportunity can update its next step.")
        next_step = _next_step_changes(cfg, scope, record, payload.next_step_update)
    now = datetime.now(UTC)
    obj = Activity(
        id=uuid4(), code=await generate_code(db, "ACTIVITY"), type_id=payload.type_id, purpose_id=payload.purpose_id,
        subject=payload.subject.strip(), context_type=payload.context_type.value, account_id=account.id,
        lead_id=payload.lead_id if payload.context_type == ContextType.LEAD else None,
        opportunity_id=payload.opportunity_id if payload.context_type == ContextType.OPPORTUNITY else None,
        activity_at=payload.activity_at, owner_id=scope.user_id, notes=payload.notes,
        follow_up_required=payload.follow_up_required or payload.follow_up_task is not None,
        created_by=scope.user_id, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await set_activity_contacts(db, obj, payload.contact_ids)
    await account_svc.refresh_last_interaction(db, account.id)
    await record_audit(db, user_id=scope.user_id, action="activity.create", entity_type="activity", entity_id=obj.id,
                       details={"code": obj.code, "context": obj.context_type})
    if record is not None and next_step is not None:
        await _apply_next_step(db, scope, record, next_step, obj)
    if task := payload.follow_up_task:
        await create_task(db, scope, TaskCreate(
            title=task.title, description=task.description, assignee_id=task.assignee_id, due_date=task.due_date,
            source_activity_id=obj.id,
        ))
    return obj


async def get_scoped_task(db: AsyncSession, scope: Scope, task_id: UUID) -> Task:
    obj = (await db.execute(select(Task).where(Task.id == task_id, *task_scope_conditions(scope)))).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return obj


async def notify_task(db: AsyncSession, scope: Scope, task: Task) -> None:
    await notify_svc.notify(
        db, recipient_id=task.assignee_id, actor_id=scope.user_id, type="task_assigned",
        title=f"New task: {task.title}", body=f"{task.code} · due {task.due_date.isoformat()}",
        link=f"/tasks?open={task.id}", entity_type="task", entity_id=task.id,
    )


async def create_task(db: AsyncSession, scope: Scope, payload: TaskCreate) -> Task:
    """POST /tasks and the follow-up task of POST /activities."""
    await require_active_user(db, payload.assignee_id, "Assignee")
    account_id, lead_id, opportunity_id = payload.account_id, payload.lead_id, payload.opportunity_id
    if payload.source_activity_id:
        activity = await get_scoped_activity(db, scope, payload.source_activity_id)
        account_id = account_id or activity.account_id
        if not (lead_id or opportunity_id):
            lead_id, opportunity_id = activity.lead_id, activity.opportunity_id
        if account_id != activity.account_id or (lead_id and activity.lead_id and lead_id != activity.lead_id) or (
            opportunity_id and activity.opportunity_id and opportunity_id != activity.opportunity_id
        ):
            raise unprocessable("The task must relate to the activity's account / lead / opportunity.")
    record = await _context_record(db, scope, lead_id, opportunity_id)
    if isinstance(record, Opportunity) and (
        reason := opportunity_svc.closed_reason(await load_config(db), record, "tasks can't be added to it")
    ):
        raise unprocessable(reason, "OPPORTUNITY_CLOSED")
    if record is not None:
        if account_id and account_id != record.account_id:
            raise unprocessable("The account must be the record's account.")
        account_id = record.account_id
    if account_id and await db.get(Account, account_id) is None:
        raise unprocessable("Unknown account.")
    if payload.parent_task_id:
        await get_scoped_task(db, scope, payload.parent_task_id)
    now = datetime.now(UTC)
    obj = Task(
        id=uuid4(), code=await generate_code(db, "TASK"), title=payload.title.strip(), description=payload.description,
        account_id=account_id, lead_id=lead_id, opportunity_id=opportunity_id, source_activity_id=payload.source_activity_id,
        parent_task_id=payload.parent_task_id, assignee_id=payload.assignee_id, assigned_by=scope.user_id,
        due_date=payload.due_date, status=TaskStatus.NOT_STARTED.value, completed_at=None,
        created_by=scope.user_id, updated_by=scope.user_id, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="task.create", entity_type="task", entity_id=obj.id,
                       details={"code": obj.code, "assignee_id": str(obj.assignee_id)})
    await notify_task(db, scope, obj)
    return obj
