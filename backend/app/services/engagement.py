"""Activity and task list filters, shared by the list endpoints, the activity type counts
and the Task Status report."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import or_, select

from app.api.deps import Scope, activity_scope_conditions, task_scope_conditions
from app.models.engagement import Activity, ActivityContact, Task
from app.schemas.enums import TaskStatus

OPEN_TASK = (TaskStatus.NOT_STARTED.value, TaskStatus.IN_PROGRESS.value)


def activity_filter_conditions(
    scope: Scope, *, search=None, account_id=None, initiative_id=None, contact_id=None, context_type=None,
    type_id=None, purpose_id=None, owner_id=None, date_from: date | None = None, date_to: date | None = None,
) -> list:
    conditions = list(activity_scope_conditions(scope))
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


def task_filter_conditions(
    scope: Scope, *, view=None, status_=None, assignee_id=None, account_id=None, initiative_id=None,
    source_activity_id=None, overdue=None, due_from=None, due_to=None, search=None, today: date | None = None,
) -> list:
    today = today or date.today()
    conditions = list(task_scope_conditions(scope))
    match view:
        case "mine":
            conditions += [Task.assignee_id == scope.user_id]
        case "assigned":
            conditions += [Task.assigned_by == scope.user_id]
        case "open":
            conditions += [Task.status.in_(OPEN_TASK)]
        case "overdue":
            conditions += [Task.status.in_(OPEN_TASK), Task.due_date < today]
        case "done":
            conditions += [Task.status.in_((TaskStatus.COMPLETED.value, TaskStatus.CANCELLED.value))]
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
