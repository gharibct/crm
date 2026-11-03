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
from app.models.config import Stage
from app.models.engagement import Task
from app.models.opportunity import Opportunity
from app.schemas.enums import StageType, TaskStatus
from app.services import notifications as notify_svc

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


async def scan_opportunities_past_close(db: AsyncSession, today: date | None = None) -> int:
    """Open deals whose expected close date has passed -> remind the owner to
    update the date or the stage, once per close date."""
    today = today or date.today()
    open_stage_ids = select(Stage.id).where(Stage.stage_type == StageType.OPEN.value)
    opps = (
        await db.execute(
            select(Opportunity).where(
                Opportunity.stage_id.in_(open_stage_ids),
                Opportunity.expected_close_date.is_not(None),
                Opportunity.expected_close_date < today,
            )
        )
    ).scalars().all()

    created = 0
    for opp in opps:
        notification = await notify_svc.notify(
            db,
            recipient_id=opp.owner_id,
            type="opportunity_close_overdue",
            title=f"{opp.code} is past its expected close date",
            body=f"{opp.name} (expected {opp.expected_close_date.isoformat()})",
            link=f"/opportunities/{opp.id}",
            entity_type="opportunity",
            entity_id=opp.id,
            dedupe_key=f"opp-close:{opp.id}:{opp.expected_close_date.isoformat()}",
        )
        if notification is not None:
            created += 1
    return created


async def run_all_scans() -> dict[str, int]:
    async with AsyncSessionLocal() as db:
        result = {
            "tasks_due": await scan_tasks_due(db),
            "opportunities_past_close": await scan_opportunities_past_close(db),
        }
        await db.commit()
    return result
