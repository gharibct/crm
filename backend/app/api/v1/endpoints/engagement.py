"""Sales Activities (primary context Account, Lead or Opportunity, optional contacts,
seven-day edit / delete window) and Tasks (cross-functional, from anywhere,
reassignable, overdue derived). Activities drive the Account's Last Interaction Date."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import case, exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    build_scope,
    get_scope,
    pagination_params,
    require_permission,
    task_scope_conditions,
)
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.accounts import Account, Contact
from app.models.engagement import Activity, ActivityContact, Task
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.common import Page
from app.schemas.engagement import (
    ActivityContactRead,
    ActivityCreate,
    ActivityRead,
    ActivitySummary,
    ActivityTypeCount,
    ActivityUpdate,
    TaskCreate,
    TaskGroupCounts,
    TaskRead,
    TaskUpdate,
    UsualAssigneeRead,
)
from app.schemas.enums import (
    ActivityPeriod,
    ActivityWho,
    ContextType,
    LookupCategory,
    TaskListState,
    TaskSort,
    TaskStatus,
    TaskView,
)
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import opportunities as opportunity_svc
from app.services import engagement as svc
from app.services.engagement import (
    OPEN_TASK,
    activity_filter_conditions,
    activity_summary,
    period_dates,
    task_filter_conditions,
    task_group_counts,
    week_end,
)
from app.services.reference import ConfigSnapshot, load_config, require_active_user, require_lookup, unprocessable, user_names

router = APIRouter(tags=["Activities & Tasks"])

# Creators may edit or delete an activity for this many days after logging it;
# Administrators always (module inventory: seven-day edit / delete window).
EDIT_WINDOW_DAYS = 7
# Usual assignee suggestion: tasks with the same title created in this many days, and at
# least this many of them for one person, so a single task doesn't become "usual".
USUAL_ASSIGNEE_DAYS = 180
USUAL_ASSIGNEE_MIN_TASKS = 2
# Assignee moves: Not Started -> In Progress -> Completed. Completed / Cancelled are final.
_ASSIGNEE_MOVES = {
    TaskStatus.NOT_STARTED.value: {TaskStatus.IN_PROGRESS.value, TaskStatus.COMPLETED.value},
    TaskStatus.IN_PROGRESS.value: {TaskStatus.COMPLETED.value, TaskStatus.NOT_STARTED.value},
}


async def _record_labels(db: AsyncSession, rows) -> dict[UUID, str]:
    """"<code> · <name>" of each row's lead / opportunity (activities and tasks), by record id."""
    out: dict[UUID, str] = {}
    for model, ids in ((Lead, {r.lead_id for r in rows if r.lead_id}), (Opportunity, {r.opportunity_id for r in rows if r.opportunity_id})):
        if ids:
            found = await db.execute(select(model.id, model.code, model.name).where(model.id.in_(ids)))
            out.update({i: f"{code} · {name}" for i, code, name in found.tuples()})
    return out


def _record_id(row) -> UUID | None:
    return row.lead_id or row.opportunity_id


async def _account_names(db: AsyncSession, ids) -> dict[UUID, str]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    return dict((await db.execute(select(Account.id, Account.name).where(Account.id.in_(wanted)))).tuples().all())


# --- Activities ---------------------------------------------------------------------


def _edit_deadline(activity: Activity) -> datetime:
    created = activity.created_at if activity.created_at.tzinfo else activity.created_at.replace(tzinfo=UTC)
    return created + timedelta(days=EDIT_WINDOW_DAYS)


def _can_edit_activity(scope: Scope, activity: Activity, now: datetime | None = None) -> bool:
    if scope.can("activity.edit_any"):
        return True
    return activity.created_by == scope.user_id and (now or datetime.now(UTC)) <= _edit_deadline(activity)


def _require_activity_edit(scope: Scope, activity: Activity) -> None:
    if not _can_edit_activity(scope, activity):
        raise unprocessable(
            f"Activities can be changed or deleted only by their creator, within {EDIT_WINDOW_DAYS} days of logging.",
            "ACTIVITY_LOCKED",
        )


async def _load_activity(db: AsyncSession, user: User, activity_id: UUID) -> Activity:
    return await svc.get_scoped_activity(db, await build_scope(db, user), activity_id)


async def record_lock(db: AsyncSession, row: Activity | Task) -> str | None:
    """Why an activity / task can't change: its opportunity is closed (decision 2026-12-03: once won or lost, only
    revenue (won) and the opportunity's own files can be added; its activities and tasks are frozen)."""
    if not row.opportunity_id:
        return None
    opp = await db.get(Opportunity, row.opportunity_id)
    kind = "activities" if isinstance(row, Activity) else "tasks"
    return opportunity_svc.closed_reason(await load_config(db), opp, f"its {kind} can't change") if opp else None


async def require_record_open(db: AsyncSession, row: Activity | Task) -> None:
    if reason := await record_lock(db, row):
        raise unprocessable(reason, "OPPORTUNITY_CLOSED")


async def _lock_reasons(db: AsyncSession, cfg: ConfigSnapshot, rows: list[Activity] | list[Task]) -> dict[UUID, str]:
    """record_lock for a page of rows in one query: row id -> reason, for rows that are locked."""
    opp_ids = {r.opportunity_id for r in rows if r.opportunity_id}
    if not opp_ids:
        return {}
    opps = {o.id: o for o in (await db.execute(select(Opportunity).where(Opportunity.id.in_(opp_ids)))).scalars()}
    out: dict[UUID, str] = {}
    for r in rows:
        kind = "activities" if isinstance(r, Activity) else "tasks"
        opp = opps.get(r.opportunity_id) if r.opportunity_id else None
        if opp is not None and (reason := opportunity_svc.closed_reason(cfg, opp, f"its {kind} can't change")):
            out[r.id] = reason
    return out


async def _guard_file_delete(db: AsyncSession, file) -> None:
    row = await db.get(Activity if file.entity_type == "activity" else Task, file.entity_id)
    if row is not None and (reason := await record_lock(db, row)):
        raise unprocessable(reason, "ATTACHMENT_LOCKED")


attachment_svc.register_target("activity", attachment_svc.AttachmentTarget(
    load=_load_activity, guard_upload=require_record_open, guard_delete=_guard_file_delete))


async def _activity_reads(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, rows: list[Activity]) -> list[ActivityRead]:
    ids = [a.id for a in rows]
    contacts: dict[UUID, list[ActivityContactRead]] = {i: [] for i in ids}
    task_counts: dict[UUID, int] = {}
    if ids:
        for activity_id, contact in (await db.execute(
            select(ActivityContact.activity_id, Contact).join(Contact, Contact.id == ActivityContact.contact_id)
            .where(ActivityContact.activity_id.in_(ids))
        )).tuples():
            contacts[activity_id].append(ActivityContactRead(id=contact.id, name=contact.full_name, status=contact.status))
        task_counts = dict((await db.execute(
            select(Task.source_activity_id, func.count()).where(Task.source_activity_id.in_(ids)).group_by(Task.source_activity_id)
        )).tuples().all())
    names = await user_names(db, [a.owner_id for a in rows])
    accounts = await _account_names(db, [a.account_id for a in rows])
    records = await _record_labels(db, rows)
    locks = await _lock_reasons(db, cfg, rows)
    return [
        ActivityRead.model_validate(a).model_copy(update={
            "type_label": cfg.lookup_label(a.type_id), "purpose_label": cfg.lookup_label(a.purpose_id),
            "account_name": accounts.get(a.account_id, ""), "record_label": records.get(_record_id(a), ""),
            "owner_name": names.get(a.owner_id, ""), "contacts": sorted(contacts.get(a.id, []), key=lambda c: c.name),
            "task_count": task_counts.get(a.id, 0), "can_edit": _can_edit_activity(scope, a) and a.id not in locks,
            "locked_reason": locks.get(a.id),
            "editable_until": _edit_deadline(a),
        })
        for a in rows
    ]


@router.get("/activities", response_model=Page[ActivityRead], dependencies=[Depends(require_permission("activity.view"))])
async def list_activities(
    search: str | None = Query(default=None, description="Matches number or subject."),
    account_id: UUID | None = Query(default=None, description="Consolidated account timeline (account, its leads and opportunities)."),
    lead_id: UUID | None = None,
    opportunity_id: UUID | None = None,
    contact_id: UUID | None = Query(default=None, description="A contact's interaction history."),
    context_type: ContextType | None = None,
    type_id: UUID | None = None,
    purpose_id: UUID | None = None,
    owner_id: UUID | None = None,
    date_from: date | None = Query(default=None, description="With period=custom or no period."),
    date_to: date | None = None,
    period: ActivityPeriod | None = Query(default=None, description="Named range; overrides date_from / date_to unless custom."),
    who: ActivityWho | None = Query(default=None, description="mine | team | all, within the caller's visibility."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    cfg = await load_config(db)
    date_from, date_to = period_dates(cfg, period, date_from, date_to)
    conditions = activity_filter_conditions(
        scope, search=search, account_id=account_id, lead_id=lead_id, opportunity_id=opportunity_id, contact_id=contact_id,
        context_type=context_type, type_id=type_id, purpose_id=purpose_id, owner_id=owner_id,
        date_from=date_from, date_to=date_to, who=who,
    )
    total = (await db.execute(select(func.count()).select_from(Activity).where(*conditions))).scalar_one()
    # Code breaks ties so "Show older" pages never repeat or skip rows logged at the same moment.
    rows = list((await db.execute(
        select(Activity).where(*conditions).order_by(Activity.activity_at.desc(), Activity.code.desc())
        .offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    return Page(items=await _activity_reads(db, cfg, scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


# Declared before /activities/{activity_id} so "summary" is not parsed as an id.
@router.get("/activities/summary", response_model=ActivitySummary, dependencies=[Depends(require_permission("activity.view"))])
async def get_activity_summary(
    who: ActivityWho | None = None, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db),
):
    """The Activities page tiles: this week, last 30 days, quiet accounts, follow-ups created."""
    return await activity_summary(db, scope, who)


# Declared before /activities/{activity_id} so "type-counts" is not parsed as an id.
@router.get("/activities/type-counts", response_model=list[ActivityTypeCount], dependencies=[Depends(require_permission("activity.view"))])
async def activity_type_counts(
    search: str | None = None,
    account_id: UUID | None = None,
    lead_id: UUID | None = None,
    opportunity_id: UUID | None = None,
    contact_id: UUID | None = None,
    context_type: ContextType | None = None,
    purpose_id: UUID | None = None,
    owner_id: UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    period: ActivityPeriod | None = None,
    who: ActivityWho | None = None,
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Activities per type for the same filters (and scope) as the list, without the type
    filter: the counts on a timeline's type chips."""
    date_from, date_to = period_dates(await load_config(db), period, date_from, date_to)
    conditions = activity_filter_conditions(
        scope, search=search, account_id=account_id, lead_id=lead_id, opportunity_id=opportunity_id, contact_id=contact_id,
        context_type=context_type, purpose_id=purpose_id, owner_id=owner_id, date_from=date_from, date_to=date_to,
        who=who,
    )
    rows = await db.execute(select(Activity.type_id, func.count()).where(*conditions).group_by(Activity.type_id))
    return [ActivityTypeCount(type_id=type_id, count=count) for type_id, count in rows.tuples()]


@router.get("/activities/{activity_id}", response_model=ActivityRead, dependencies=[Depends(require_permission("activity.view"))])
async def get_activity(activity_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _activity_reads(db, await load_config(db), scope, [await svc.get_scoped_activity(db, scope, activity_id)]))[0]


@router.post("/activities", response_model=ActivityRead, status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_permission("activity.create"))])
async def create_activity(payload: ActivityCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Optionally also updates the lead's / opportunity's next step and creates one follow-up task, in
    the same transaction (the Log activity drawer): everything is saved or nothing is."""
    cfg = await load_config(db)
    return (await _activity_reads(db, cfg, scope, [await svc.create_activity(db, cfg, scope, payload)]))[0]


@router.patch("/activities/{activity_id}", response_model=ActivityRead)
async def update_activity(
    activity_id: UUID, payload: ActivityUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    obj = await svc.get_scoped_activity(db, scope, activity_id)
    await require_record_open(db, obj)
    _require_activity_edit(scope, obj)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("type_id", "subject", "activity_at", "follow_up_required"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    if "type_id" in changes:
        require_lookup(cfg, changes["type_id"], LookupCategory.ACTIVITY_TYPE, "activity type", allow=obj.type_id)
    if "purpose_id" in changes:
        require_lookup(cfg, changes["purpose_id"], LookupCategory.ACTIVITY_PURPOSE, "activity purpose", allow=obj.purpose_id)
    contact_ids = changes.pop("contact_ids", None)
    if "activity_at" in changes and _record_id(obj):
        record = await db.get(Lead, obj.lead_id) if obj.lead_id else await db.get(Opportunity, obj.opportunity_id)
        if record is not None:
            await svc.check_activity_date(db, record, changes["activity_at"])
    delta = diff(obj, changes)
    for name, value in changes.items():
        setattr(obj, name, value.strip() if name == "subject" else value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    if contact_ids is not None:
        before = sorted(str(c) for c in (await db.execute(select(ActivityContact.contact_id).where(ActivityContact.activity_id == obj.id))).scalars())
        await svc.set_activity_contacts(db, obj, contact_ids)
        after = sorted(str(c) for c in dict.fromkeys(contact_ids))
        if before != after:
            delta["contact_ids"] = [before, after]
    if {"activity_at", "type_id"} & set(delta):
        await account_svc.refresh_last_interaction(db, obj.account_id)
    if delta:
        await record_audit(db, user_id=scope.user_id, action="activity.update", entity_type="activity", entity_id=obj.id, details={"changes": delta})
    return (await _activity_reads(db, cfg, scope, [obj]))[0]


@router.delete("/activities/{activity_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_activity(activity_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await svc.get_scoped_activity(db, scope, activity_id)
    await require_record_open(db, obj)
    _require_activity_edit(scope, obj)
    if await db.scalar(select(exists().where(Task.source_activity_id == obj.id))):
        raise unprocessable("Follow-up tasks reference this activity; it cannot be deleted.", "ACTIVITY_IN_USE")
    await record_audit(db, user_id=scope.user_id, action="activity.delete", entity_type="activity", entity_id=obj.id,
                       details={"code": obj.code, "subject": obj.subject})
    await attachment_svc.delete_for_entity(db, "activity", obj.id)
    account_id = obj.account_id
    await db.delete(obj)
    await db.flush()
    await account_svc.refresh_last_interaction(db, account_id)


# --- Tasks -----------------------------------------------------------------------------


async def _load_task(db: AsyncSession, user: User, task_id: UUID) -> Task:
    return await svc.get_scoped_task(db, await build_scope(db, user), task_id)


attachment_svc.register_target("task", attachment_svc.AttachmentTarget(
    load=_load_task, guard_upload=require_record_open, guard_delete=_guard_file_delete))


def _can_manage_task(scope: Scope, task: Task) -> bool:
    """Who assigned / created it, or any reporting manager of the assignee."""
    return (
        task.assigned_by == scope.user_id
        or task.created_by == scope.user_id
        or task.assignee_id in scope.reportee_ids
    )


def _is_overdue(task: Task, today: date) -> bool:
    return task.status in OPEN_TASK and task.due_date < today


async def _task_reads(db: AsyncSession, scope: Scope, rows: list[Task]) -> list[TaskRead]:
    names = await user_names(db, [x for t in rows for x in (t.assignee_id, t.assigned_by)])
    accounts = await _account_names(db, [t.account_id for t in rows])
    records = await _record_labels(db, rows)
    act_ids = {t.source_activity_id for t in rows if t.source_activity_id}
    activities = {i: f"{c} · {s}" for i, c, s in (await db.execute(
        select(Activity.id, Activity.code, Activity.subject).where(Activity.id.in_(act_ids))
    )).tuples()} if act_ids else {}
    parent_ids = {t.parent_task_id for t in rows if t.parent_task_id}
    parents = {i: f"{c} · {t}" for i, c, t in (await db.execute(
        select(Task.id, Task.code, Task.title).where(Task.id.in_(parent_ids))
    )).tuples()} if parent_ids else {}
    today = date.today()
    locks = await _lock_reasons(db, await load_config(db), rows)
    return [
        TaskRead.model_validate(t).model_copy(update={
            "account_name": accounts.get(t.account_id, ""), "record_label": records.get(_record_id(t), ""),
            "source_activity_label": activities.get(t.source_activity_id, ""),
            "parent_task_label": parents.get(t.parent_task_id, ""),
            "assignee_name": names.get(t.assignee_id, ""), "assigned_by_name": names.get(t.assigned_by, ""),
            "is_overdue": _is_overdue(t, today), "days_overdue": (today - t.due_date).days if _is_overdue(t, today) else None,
            "can_edit": _can_manage_task(scope, t) and t.id not in locks,
            "can_progress": (t.assignee_id == scope.user_id or _can_manage_task(scope, t)) and t.id not in locks,
            "locked_reason": locks.get(t.id),
        })
        for t in rows
    ]


@router.get("/tasks/summary", dependencies=[Depends(require_permission("task.view"))])
async def task_summary(scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> dict[str, int]:
    """The caller's own open / overdue counts (header badge), and scoped totals: the Tasks page view
    tiles (My open, Assigned by me, Team overdue, Due this week, All open). Open tasks only."""
    today = date.today()
    mine = [Task.assignee_id == scope.user_id, Task.status.in_(OPEN_TASK)]
    visible = task_scope_conditions(scope)
    open_visible = [*visible, Task.status.in_(OPEN_TASK)]

    async def count(*conditions) -> int:
        return (await db.execute(select(func.count()).select_from(Task).where(*conditions))).scalar_one()

    oldest_due = await db.scalar(select(func.min(Task.due_date)).where(*open_visible, Task.due_date < today))
    return {
        "my_open": await count(*mine),
        "my_overdue": await count(*mine, Task.due_date < today),
        "given_open": await count(*open_visible, Task.assigned_by == scope.user_id, Task.assignee_id != scope.user_id),
        "open": await count(*open_visible),
        "in_progress": await count(*visible, Task.status == TaskStatus.IN_PROGRESS.value),
        "overdue": await count(*open_visible, Task.due_date < today),
        "oldest_overdue_days": (today - oldest_due).days if oldest_due else 0,
        "due_this_week": await count(*open_visible, Task.due_date >= today, Task.due_date <= week_end(today)),
        "completed_30d": await count(*visible, Task.status == TaskStatus.COMPLETED.value,
                                     Task.completed_at >= datetime.now(UTC) - timedelta(days=30)),
    }


class TaskFilters:
    """Query filters shared by the task list and its group counts."""

    def __init__(
        self,
        view: TaskView | None = Query(default=None, description="See schemas.enums.TaskView."),
        search: str | None = None,
        status_: TaskStatus | None = Query(default=None, alias="status"),
        assignee_id: UUID | None = None,
        account_id: UUID | None = None,
        lead_id: UUID | None = None,
        opportunity_id: UUID | None = None,
        source_activity_id: UUID | None = None,
        overdue: bool | None = None,
        due_from: date | None = None,
        due_to: date | None = None,
    ):
        self.values = dict(view=view, search=search, status_=status_, assignee_id=assignee_id, account_id=account_id,
                           lead_id=lead_id, opportunity_id=opportunity_id, source_activity_id=source_activity_id, overdue=overdue,
                           due_from=due_from, due_to=due_to)


_STATUS_ORDER = [TaskStatus.NOT_STARTED, TaskStatus.IN_PROGRESS, TaskStatus.COMPLETED, TaskStatus.CANCELLED]


def task_table_order(sort: TaskSort) -> tuple:
    """ORDER BY for the Tasks page table: open tasks before completed / cancelled ones, then the chosen column,
    then the code so pages never overlap. Sorted in SQL because the table pages on the server."""
    closed_last = case((Task.status.in_([TaskStatus.COMPLETED.value, TaskStatus.CANCELLED.value]), 1), else_=0)
    if sort == TaskSort.TITLE:
        key = func.lower(Task.title)
    elif sort == TaskSort.ASSIGNEE:
        key = select(func.lower(User.full_name)).where(User.id == Task.assignee_id).scalar_subquery()
    elif sort == TaskSort.STATUS:
        key = case(*[(Task.status == s.value, i) for i, s in enumerate(_STATUS_ORDER)], else_=len(_STATUS_ORDER))
    else:
        key = Task.due_date
    return (closed_last, key, Task.code)


@router.get("/tasks", response_model=Page[TaskRead], dependencies=[Depends(require_permission("task.view"))])
async def list_tasks(
    filters: TaskFilters = Depends(),
    state: TaskListState | None = Query(default=None, description="open | closed; omitted = both."),
    sort: TaskSort | None = Query(default=None, description="Tasks page table: open tasks first, then this column."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = task_filter_conditions(scope, state=state, **filters.values)
    total = (await db.execute(select(func.count()).select_from(Task).where(*conditions))).scalar_one()
    if sort:
        order = task_table_order(sort)
    else:
        # Open work by due date (most overdue first); closed work most recently closed first.
        order = (Task.updated_at.desc(), Task.code.desc()) if state == TaskListState.CLOSED else (Task.due_date, Task.code)
    rows = list((await db.execute(
        select(Task).where(*conditions).order_by(*order).offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    return Page(items=await _task_reads(db, scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


# Declared before /tasks/{task_id} so "groups" is not parsed as an id.
@router.get("/tasks/groups", response_model=TaskGroupCounts, dependencies=[Depends(require_permission("task.view"))])
async def task_groups(filters: TaskFilters = Depends(), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Overdue / Today / Later / Completed and cancelled counts for the same filters as the list."""
    return await task_group_counts(db, task_filter_conditions(scope, **filters.values))


# Declared before /tasks/{task_id} so "usual-assignee" is not parsed as an id.
@router.get("/tasks/usual-assignee", response_model=UsualAssigneeRead | None, dependencies=[Depends(require_permission("task.view"))])
async def usual_assignee(
    title: str = Query(min_length=1, max_length=300), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db),
):
    """Decision 2026-11-04: the active person who most often got a task with this exact title
    (case and outer spaces ignored) in the last 180 days, at least twice; a tie goes to the most
    recent. Counted over every task, not the caller's scope: it is a team habit, and only a name
    and a count are returned, never the tasks. Cancelled tasks don't count."""
    since = datetime.now(UTC) - timedelta(days=USUAL_ASSIGNEE_DAYS)
    count = func.count(Task.id)
    row = (await db.execute(
        select(Task.assignee_id, User.full_name, count)
        .join(User, User.id == Task.assignee_id)
        .where(func.lower(func.trim(Task.title)) == title.strip().lower(), Task.created_at >= since,
               Task.status != TaskStatus.CANCELLED.value, User.is_active.is_(True))
        .group_by(Task.assignee_id, User.full_name)
        .having(count >= USUAL_ASSIGNEE_MIN_TASKS)
        .order_by(count.desc(), func.max(Task.created_at).desc())
        .limit(1)
    )).first()
    return UsualAssigneeRead(user_id=row[0], full_name=row[1], task_count=row[2]) if row else None


@router.get("/tasks/{task_id}", response_model=TaskRead, dependencies=[Depends(require_permission("task.view"))])
async def get_task(task_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _task_reads(db, scope, [await svc.get_scoped_task(db, scope, task_id)]))[0]


@router.post("/tasks", response_model=TaskRead, status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_permission("task.create"))])
async def create_task(payload: TaskCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Anyone may create tasks and assign them to any active user, in any function."""
    return (await _task_reads(db, scope, [await svc.create_task(db, scope, payload)]))[0]


@router.patch("/tasks/{task_id}", response_model=TaskRead)
async def update_task(task_id: UUID, payload: TaskUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """The assignee progresses the task (status, details); the assigner, their manager or
    leadership may also edit, reassign and cancel. Never touches the source activity
    or the lead's / opportunity's stage."""
    obj = await svc.get_scoped_task(db, scope, task_id)
    await require_record_open(db, obj)
    manage = _can_manage_task(scope, obj)
    is_assignee = obj.assignee_id == scope.user_id
    changes = payload.model_dump(exclude_unset=True)
    for required in ("title", "assignee_id", "due_date", "status"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    if "status" in changes:
        changes["status"] = changes["status"].value
    if not manage and not (is_assignee and set(changes) <= {"status", "description", "closing_note"}):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the assignee (progress) or whoever assigned the task can change it.")
    # Details stays editable on a closed task, as Remarks was before the merge (review T5).
    if obj.status not in OPEN_TASK and set(changes) - {"description"}:
        raise unprocessable(f"This task is {obj.status}: only the details can be edited.", "TASK_CLOSED")
    new_status = changes.get("status", obj.status)
    if new_status != obj.status:
        if new_status == TaskStatus.CANCELLED.value and not manage:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only whoever assigned the task, their manager or leadership can cancel it.")
        if new_status != TaskStatus.CANCELLED.value and new_status not in _ASSIGNEE_MOVES.get(obj.status, set()):
            raise unprocessable(f"A {obj.status} task cannot move to {new_status}.")
        changes["completed_at"] = datetime.now(UTC) if new_status == TaskStatus.COMPLETED.value else None
    # Decision 2026-11-04: the outcome (optional) or cancellation reason (required) is recorded
    # with the move to Completed / Cancelled, never on its own.
    closing = new_status != obj.status and new_status in (TaskStatus.COMPLETED.value, TaskStatus.CANCELLED.value)
    if "closing_note" in changes:
        changes["closing_note"] = (changes["closing_note"] or "").strip() or None
        if changes["closing_note"] and not closing:
            raise unprocessable("An outcome or reason is recorded only when completing or cancelling the task.")
        if not closing:
            changes.pop("closing_note")
    if closing and new_status == TaskStatus.CANCELLED.value and not changes.get("closing_note"):
        raise unprocessable("Give a reason for cancelling the task.", "REASON_REQUIRED")
    if changes.get("assignee_id") and changes["assignee_id"] != obj.assignee_id:
        await require_active_user(db, changes["assignee_id"], "Assignee")
    delta = diff(obj, changes)
    reassigned = "assignee_id" in delta
    for name, value in changes.items():
        setattr(obj, name, value.strip() if name == "title" else value)
    obj.updated_by, obj.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    if delta:
        action = "task.reassign" if reassigned else ("task.status" if "status" in delta else "task.update")
        await record_audit(db, user_id=scope.user_id, action=action, entity_type="task", entity_id=obj.id, details={"changes": delta})
    if reassigned:
        await svc.notify_task(db, scope, obj)
    return (await _task_reads(db, scope, [obj]))[0]


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require_permission("task.delete"))])
async def delete_task(task_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    """Administrators only, for tasks created by mistake; otherwise cancel (kept for history)."""
    obj = await svc.get_scoped_task(db, scope, task_id)
    await require_record_open(db, obj)
    if await db.scalar(select(exists().where(Task.parent_task_id == obj.id))):
        raise unprocessable("Sub-tasks reference this task; cancel it instead.", "TASK_IN_USE")
    await record_audit(db, user_id=scope.user_id, action="task.delete", entity_type="task", entity_id=obj.id,
                       details={"code": obj.code, "title": obj.title})
    await attachment_svc.delete_for_entity(db, "task", obj.id)
    await db.delete(obj)
    await db.flush()
