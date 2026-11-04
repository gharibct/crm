"""Time-based notification scans, the periodic counterpart to the inline
`notify()` calls in the request handlers.

Each `scan_*` coroutine takes a live `AsyncSession`, emits notifications via
`services.notifications.notify()` with a stable `dedupe_key`, and returns the
count it created. `run_all_scans()` opens one session, runs every scan, and
commits once; this is what the APScheduler job calls.

Idempotency is entirely `dedupe_key` + `notify()`'s existence check: re-running
a scan the same day (or after a restart) creates nothing new.
"""

from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import AsyncSessionLocal
from app.models.engagement import Task
from app.models.initiative import SalesInitiative
from app.schemas.enums import TaskStatus
from app.services import notifications as notify_svc
from app.services.accounts import pipeline_conditions, recalc_all_engagement, refresh_all_last_interaction

# Tasks due within this many days (or already past due) are surfaced.
_TASK_DUE_WINDOW_DAYS = 1


async def scan_tasks_due(db: AsyncSession, today: date | None = None) -> int:
    """Open tasks due soon or overdue -> notify the assignee once per due date."""
    today = today or date.today()
    horizon = today + timedelta(days=_TASK_DUE_WINDOW_DAYS)
    tasks = (
        await db.execute(
            select(Task).where(
                Task.status.in_((TaskStatus.NOT_STARTED.value, TaskStatus.IN_PROGRESS.value)),
                Task.due_date <= horizon,
            )
        )
    ).scalars().all()

    created = 0
    for task in tasks:
        overdue = task.due_date < today
        notification = await notify_svc.notify(
            db,
            recipient_id=task.assignee_id,
            type="task_overdue" if overdue else "task_due_soon",
            title=f"Task {'overdue' if overdue else 'due soon'}: {task.title}",
            body=f"Due {task.due_date.isoformat()}",
            link=f"/tasks?open={task.id}",
            entity_type="task",
            entity_id=task.id,
            # The due date is in the key so moving it re-arms the reminder.
            dedupe_key=f"task-due:{task.id}:{task.due_date.isoformat()}:{'overdue' if overdue else 'soon'}",
        )
        if notification is not None:
            created += 1
    return created


async def scan_initiatives_past_close(db: AsyncSession, today: date | None = None) -> int:
    """Open, active Opportunities whose expected close date has passed -> remind the
    owner to update the date or the stage, once per close date."""
    today = today or date.today()
    rows = (
        await db.execute(
            select(SalesInitiative).where(
                *pipeline_conditions(),
                SalesInitiative.expected_close_date.is_not(None),
                SalesInitiative.expected_close_date < today,
            )
        )
    ).scalars().all()

    created = 0
    for si in rows:
        notification = await notify_svc.notify(
            db,
            recipient_id=si.owner_id,
            type="initiative_close_overdue",
            title=f"{si.code} is past its expected close date",
            body=f"{si.name} (expected {si.expected_close_date.isoformat()})",
            link=f"/initiatives/{si.id}",
            entity_type="initiative",
            entity_id=si.id,
            dedupe_key=f"si-close:{si.id}:{si.expected_close_date.isoformat()}",
        )
        if notification is not None:
            created += 1
    return created


async def run_all_scans() -> dict[str, int]:
    async with AsyncSessionLocal() as db:
        result = {
            "tasks_due": await scan_tasks_due(db),
            "initiatives_past_close": await scan_initiatives_past_close(db),
            # Planned activities count once their date has passed (before engagement uses them).
            "last_interaction_changed": await refresh_all_last_interaction(db),
            # Engagement (Active / Dormant) also changes with the passage of time alone.
            "engagement_changed": await recalc_all_engagement(db),
        }
        await db.commit()
    return result
