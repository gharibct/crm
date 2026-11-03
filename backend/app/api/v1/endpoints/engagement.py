"""Activities (logged interactions, one primary context each) and tasks."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    activity_scope_conditions,
    build_scope,
    get_scope,
    interest_scope_conditions,
    lead_scope_conditions,
    opportunity_scope_conditions,
    pagination_params,
    task_scope_conditions,
)
from app.core.db import get_db
from app.crud.audit import record_audit
from app.models.customers import Account, Lead, SalesInterest
from app.models.engagement import Activity, Task
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.common import Page
from app.schemas.engagement import (
    ActivityCreate,
    ActivityRead,
    ActivityUpdate,
    TaskCreate,
    TaskRead,
    TaskUpdate,
)
from app.schemas.enums import ContextType, LookupCategory, RoleCode, TaskStatus
from app.services import attachments as attachment_svc
from app.services import notifications as notify_svc
from app.services.reference import load_config, require_active_user, require_lookup, user_names

router = APIRouter(tags=["Activities & tasks"])

# Creators may edit or delete an activity for this many days; Administrators always.
EDIT_WINDOW_DAYS = 7
_OPEN_TASK = (TaskStatus.NOT_STARTED.value, TaskStatus.IN_PROGRESS.value)

_CONTEXT_MODELS = {
    ContextType.OPPORTUNITY: (Opportunity, opportunity_scope_conditions),
    ContextType.ACCOUNT: (Account, lambda _scope: []),
    ContextType.LEAD: (Lead, lead_scope_conditions),
    ContextType.INTEREST: (SalesInterest, interest_scope_conditions),
}


async def _check_context(db: AsyncSession, scope: Scope, context_type: ContextType, context_id: UUID) -> None:
    model, conditions = _CONTEXT_MODELS[context_type]
    found = await db.scalar(select(model.id).where(model.id == context_id, *conditions(scope)))
    if found is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown {context_type.value}.")


async def context_labels(db: AsyncSession, pairs: list[tuple[str | None, UUID | None]]) -> dict[UUID, str]:
    """Display label per context id: 'OPP-… · name', account name, lead, interest title."""
    by_type: dict[str, set[UUID]] = {}
    for kind, ident in pairs:
        if kind and ident:
            by_type.setdefault(kind, set()).add(ident)
    labels: dict[UUID, str] = {}
    if ids := by_type.get(ContextType.OPPORTUNITY.value):
        for i, code, name in (await db.execute(select(Opportunity.id, Opportunity.code, Opportunity.name).where(Opportunity.id.in_(ids)))).tuples():
            labels[i] = f"{code} · {name}"
    if ids := by_type.get(ContextType.ACCOUNT.value):
        labels.update((await db.execute(select(Account.id, Account.name).where(Account.id.in_(ids)))).tuples().all())
    if ids := by_type.get(ContextType.LEAD.value):
        for i, name, company in (await db.execute(select(Lead.id, Lead.name, Lead.company).where(Lead.id.in_(ids)))).tuples():
            labels[i] = f"{name} · {company}"
    if ids := by_type.get(ContextType.INTEREST.value):
        labels.update((await db.execute(select(SalesInterest.id, SalesInterest.title).where(SalesInterest.id.in_(ids)))).tuples().all())
    return labels


# --- Activities ---------------------------------------------------------


def _can_edit_activity(scope: Scope, activity: Activity, now: datetime | None = None) -> bool:
    if scope.role == RoleCode.ADMIN:
        return True
    now = now or datetime.now(UTC)
    created = activity.created_at if activity.created_at.tzinfo else activity.created_at.replace(tzinfo=UTC)
    return activity.created_by == scope.user_id and now - created <= timedelta(days=EDIT_WINDOW_DAYS)


def _require_activity_edit(scope: Scope, activity: Activity) -> None:
    if not _can_edit_activity(scope, activity):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            {
                "code": "ACTIVITY_LOCKED",
                "message": f"Activities can be changed only by their creator, within {EDIT_WINDOW_DAYS} days of logging.",
            },
        )


async def get_scoped_activity(db: AsyncSession, scope: Scope, activity_id: UUID) -> Activity:
    obj = (
        await db.execute(select(Activity).where(Activity.id == activity_id, *activity_scope_conditions(scope)))
    ).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Activity not found")
    return obj


async def _load_activity(db: AsyncSession, user: User, activity_id: UUID) -> Activity:
    return await get_scoped_activity(db, await build_scope(db, user), activity_id)


attachment_svc.register_target("activity", attachment_svc.AttachmentTarget(load=_load_activity))


async def _activity_reads(db: AsyncSession, scope: Scope, rows: list[Activity]) -> list[ActivityRead]:
    names = await user_names(db, [a.created_by for a in rows])
    labels = await context_labels(db, [(a.context_type, a.context_id) for a in rows])
    out = []
    for a in rows:
        read = ActivityRead.model_validate(a)
        read.created_by_name = names.get(a.created_by, "")
        read.context_label = labels.get(a.context_id, "")
        read.can_edit = _can_edit_activity(scope, a)
        out.append(read)
    return out


def _account_timeline(account_id: UUID):
    """Every activity on the account or on its opportunities, interests and the
    leads converted into it: one consolidated read-only timeline, no copies."""

    def on(context: ContextType, ids):
        return and_(Activity.context_type == context.value, Activity.context_id.in_(ids))

    return or_(
        on(ContextType.ACCOUNT, [account_id]),
        on(ContextType.OPPORTUNITY, select(Opportunity.id).where(Opportunity.account_id == account_id)),
        on(ContextType.INTEREST, select(SalesInterest.id).where(SalesInterest.account_id == account_id)),
        on(ContextType.LEAD, select(Lead.id).where(Lead.converted_account_id == account_id)),
    )


@router.get("/activities", response_model=Page[ActivityRead])
async def list_activities(
    context_type: ContextType | None = Query(default=None),
    context_id: UUID | None = Query(default=None),
    account_id: UUID | None = Query(default=None, description="Consolidated account timeline."),
    type_id: UUID | None = Query(default=None),
    created_by: UUID | None = Query(default=None),
    when: str | None = Query(default=None, description="'upcoming' or 'past'."),
    search: str | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = activity_scope_conditions(scope)
    if context_type:
        conditions.append(Activity.context_type == context_type.value)
    if context_id:
        conditions.append(Activity.context_id == context_id)
    if account_id:
        conditions.append(_account_timeline(account_id))
    if type_id:
        conditions.append(Activity.type_id == type_id)
    if created_by:
        conditions.append(Activity.created_by == created_by)
    now = datetime.now(UTC)
    if when == "upcoming":
        conditions.append(Activity.activity_at > now)
    elif when == "past":
        conditions.append(Activity.activity_at <= now)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(Activity.subject.ilike(pattern), Activity.notes.ilike(pattern)))
    order = Activity.activity_at.asc() if when == "upcoming" else Activity.activity_at.desc()
    total = (await db.execute(select(func.count()).select_from(Activity).where(*conditions))).scalar_one()
    rows = (
        await db.execute(select(Activity).where(*conditions).order_by(order).offset(pagination.skip).limit(pagination.limit))
    ).scalars().all()
    return Page(items=await _activity_reads(db, scope, list(rows)), total=total, skip=pagination.skip, limit=pagination.limit)


@router.post("/activities", response_model=ActivityRead, status_code=status.HTTP_201_CREATED)
async def create_activity(payload: ActivityCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    require_lookup(cfg, payload.type_id, LookupCategory.ACTIVITY_TYPE, "activity type")
    require_lookup(cfg, payload.purpose_id, LookupCategory.ACTIVITY_PURPOSE, "activity purpose")
    await _check_context(db, scope, payload.context_type, payload.context_id)
    now = datetime.now(UTC)
    obj = Activity(
        id=uuid4(), **payload.model_dump(exclude={"context_type"}), context_type=payload.context_type.value,
        created_by=scope.user_id, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="activity.create", entity_type="activity", entity_id=obj.id)
    return (await _activity_reads(db, scope, [obj]))[0]


@router.patch("/activities/{activity_id}", response_model=ActivityRead)
async def update_activity(
    activity_id: UUID, payload: ActivityUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    obj = await get_scoped_activity(db, scope, activity_id)
    _require_activity_edit(scope, obj)
    cfg = await load_config(db)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("type_id", "subject", "activity_at"):
        if changes.get(required) is None:
            changes.pop(required, None)
    if "type_id" in changes:
        require_lookup(cfg, changes["type_id"], LookupCategory.ACTIVITY_TYPE, "activity type", allow=obj.type_id)
    if "purpose_id" in changes:
        require_lookup(cfg, changes["purpose_id"], LookupCategory.ACTIVITY_PURPOSE, "activity purpose", allow=obj.purpose_id)
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="activity.update", entity_type="activity", entity_id=obj.id,
        details={"fields": sorted(changes)},
    )
    return (await _activity_reads(db, scope, [obj]))[0]


@router.delete("/activities/{activity_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_activity(activity_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await get_scoped_activity(db, scope, activity_id)
    _require_activity_edit(scope, obj)
    await record_audit(db, user_id=scope.user_id, action="activity.delete", entity_type="activity", entity_id=obj.id)
    await attachment_svc.delete_for_entity(db, "activity", obj.id)
    await db.delete(obj)
    await db.flush()


# --- Tasks --------------------------------------------------------------


async def get_scoped_task(db: AsyncSession, scope: Scope, task_id: UUID) -> Task:
    obj = (await db.execute(select(Task).where(Task.id == task_id, *task_scope_conditions(scope)))).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return obj


def _is_overdue(task: Task, today: date) -> bool:
    return task.status in _OPEN_TASK and task.due_date < today


def _can_delete_task(scope: Scope, task: Task) -> bool:
    return scope.is_oversight or task.created_by == scope.user_id


async def _task_reads(db: AsyncSession, scope: Scope, rows: list[Task]) -> list[TaskRead]:
    names = await user_names(db, [t.assignee_id for t in rows] + [t.created_by for t in rows])
    labels = await context_labels(db, [(t.context_type, t.context_id) for t in rows])
    today = date.today()
    out = []
    for t in rows:
        read = TaskRead.model_validate(t)
        read.assignee_name = names.get(t.assignee_id, "")
        read.created_by_name = names.get(t.created_by, "")
        read.context_label = labels.get(t.context_id, "") if t.context_id else ""
        read.is_overdue = _is_overdue(t, today)
        read.can_delete = _can_delete_task(scope, t)
        out.append(read)
    return out


@router.get("/tasks/summary")
async def task_summary(scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> dict[str, int]:
    """The caller's own open / overdue counts (sidebar badge), and scoped totals."""
    today = date.today()
    mine = [Task.assignee_id == scope.user_id, Task.status.in_(_OPEN_TASK)]
    visible = task_scope_conditions(scope)

    async def count(*conditions) -> int:
        return (await db.execute(select(func.count()).select_from(Task).where(*conditions))).scalar_one()

    return {
        "my_open": await count(*mine),
        "my_overdue": await count(*mine, Task.due_date < today),
        "open": await count(*visible, Task.status.in_(_OPEN_TASK)),
        "in_progress": await count(*visible, Task.status == TaskStatus.IN_PROGRESS.value),
        "overdue": await count(*visible, Task.status.in_(_OPEN_TASK), Task.due_date < today),
        "completed_30d": await count(
            *visible, Task.status == TaskStatus.COMPLETED.value, Task.completed_at >= datetime.now(UTC) - timedelta(days=30)
        ),
    }


@router.get("/tasks", response_model=Page[TaskRead])
async def list_tasks(
    view: str | None = Query(default=None, description="mine | assigned | overdue | week | open | done"),
    context_type: ContextType | None = Query(default=None),
    context_id: UUID | None = Query(default=None),
    assignee_id: UUID | None = Query(default=None),
    search: str | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = task_scope_conditions(scope)
    today = date.today()
    if view == "mine":
        conditions += [Task.assignee_id == scope.user_id, Task.status.in_(_OPEN_TASK)]
    elif view == "assigned":
        conditions += [Task.created_by == scope.user_id, Task.assignee_id != scope.user_id]
    elif view == "overdue":
        conditions += [Task.status.in_(_OPEN_TASK), Task.due_date < today]
    elif view == "week":
        conditions += [Task.status.in_(_OPEN_TASK), Task.due_date.between(today, today + timedelta(days=7))]
    elif view == "open":
        conditions.append(Task.status.in_(_OPEN_TASK))
    elif view == "done":
        conditions.append(Task.status == TaskStatus.COMPLETED.value)
    if context_type:
        conditions.append(Task.context_type == context_type.value)
    if context_id:
        conditions.append(Task.context_id == context_id)
    if assignee_id:
        conditions.append(Task.assignee_id == assignee_id)
    if search and search.strip():
        conditions.append(Task.title.ilike(f"%{search.strip()}%"))
    total = (await db.execute(select(func.count()).select_from(Task).where(*conditions))).scalar_one()
    order = Task.completed_at.desc() if view == "done" else Task.due_date.asc()
    rows = (
        await db.execute(select(Task).where(*conditions).order_by(order, Task.title).offset(pagination.skip).limit(pagination.limit))
    ).scalars().all()
    return Page(items=await _task_reads(db, scope, list(rows)), total=total, skip=pagination.skip, limit=pagination.limit)


@router.post("/tasks", response_model=TaskRead, status_code=status.HTTP_201_CREATED)
async def create_task(payload: TaskCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Anyone may create a task and assign it to any active user (sales, presales,
    delivery, finance, legal...); no approvals or escalations in V1."""
    assignee_id = payload.assignee_id or scope.user_id
    await require_active_user(db, assignee_id, "Assignee")
    if (payload.context_type is None) != (payload.context_id is None):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Give both context type and context, or neither.")
    if payload.context_type and payload.context_id:
        await _check_context(db, scope, payload.context_type, payload.context_id)
    now = datetime.now(UTC)
    obj = Task(
        id=uuid4(), title=payload.title.strip(), description=payload.description, assignee_id=assignee_id,
        department=payload.department.value, due_date=payload.due_date, priority=payload.priority.value,
        status=payload.status.value, context_type=payload.context_type.value if payload.context_type else None,
        context_id=payload.context_id, created_by=scope.user_id,
        completed_at=now if payload.status == TaskStatus.COMPLETED else None, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="task.create", entity_type="task", entity_id=obj.id)
    await notify_svc.notify(
        db, recipient_id=assignee_id, actor_id=scope.user_id, type="task_assigned",
        title=f"New task: {obj.title}", body=f"Due {obj.due_date.isoformat()}", link=f"/tasks?open={obj.id}",
        entity_type="task", entity_id=obj.id,
    )
    return (await _task_reads(db, scope, [obj]))[0]


@router.patch("/tasks/{task_id}", response_model=TaskRead)
async def update_task(task_id: UUID, payload: TaskUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    obj = await get_scoped_task(db, scope, task_id)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("title", "assignee_id", "department", "due_date", "priority", "status"):
        if changes.get(required) is None:
            changes.pop(required, None)
    reassigned = "assignee_id" in changes and changes["assignee_id"] != obj.assignee_id
    if reassigned:
        await require_active_user(db, changes["assignee_id"], "Assignee")
    for enum_field in ("department", "priority", "status"):
        if enum_field in changes:
            changes[enum_field] = changes[enum_field].value
    if "status" in changes and changes["status"] != obj.status:
        obj.completed_at = datetime.now(UTC) if changes["status"] == TaskStatus.COMPLETED.value else None
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="task.update", entity_type="task", entity_id=obj.id,
        details={"fields": sorted(changes)},
    )
    if reassigned:
        await notify_svc.notify(
            db, recipient_id=obj.assignee_id, actor_id=scope.user_id, type="task_assigned",
            title=f"New task: {obj.title}", body=f"Due {obj.due_date.isoformat()}", link=f"/tasks?open={obj.id}",
            entity_type="task", entity_id=obj.id,
        )
    return (await _task_reads(db, scope, [obj]))[0]


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(task_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await get_scoped_task(db, scope, task_id)
    if not _can_delete_task(scope, obj):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the task's creator or sales leadership can delete it.")
    await record_audit(db, user_id=scope.user_id, action="task.delete", entity_type="task", entity_id=obj.id)
    await db.delete(obj)
    await db.flush()
