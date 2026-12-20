"""APScheduler wiring for the daily notification scans.

`build_scheduler()` returns an un-started `AsyncIOScheduler` with a single
daily job. `app.main`'s lifespan starts it on boot and shuts it down on exit,
guarded by `settings.enable_scheduler`. Tests drive `httpx.ASGITransport`,
which never fires the lifespan, so the scheduler stays dormant under pytest.
"""

import logging

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from app.core.config import settings
from app.services.notification_scans import run_all_scans

logger = logging.getLogger(__name__)


async def _run_notification_scans() -> None:
    try:
        result = await run_all_scans()
        logger.info("notification scans complete: %s", result)
    except Exception:  # noqa: BLE001 - a scan failure must not kill the scheduler
        logger.exception("notification scans failed")


async def _run_agent_housekeeping() -> None:
    from app.core.db import AsyncSessionLocal
    from app.services.agents.capture import housekeeping

    try:
        async with AsyncSessionLocal() as db:
            result = await housekeeping.expire(db)
            await housekeeping.clean_up(db)
            await db.commit()
        logger.info("agent housekeeping complete: %s", result)
    except Exception:  # noqa: BLE001 - must not kill the scheduler
        logger.exception("agent housekeeping failed")


async def _run_mail_poll() -> None:
    from app.services.channels.email import poller

    try:
        await poller.poll()
    except Exception:  # noqa: BLE001 - must not kill the scheduler
        logger.exception("mailbox poll failed")


async def _run_weekly_review() -> None:
    from app.services.agents.review import job

    try:
        await job.scheduled()
    except Exception:  # noqa: BLE001 - must not kill the scheduler
        logger.exception("weekly review failed")


def _add_agent_jobs(scheduler: AsyncIOScheduler) -> None:
    """Only with AGENTS_ENABLED (docs/AI_AGENTS.md section 3)."""
    scheduler.add_job(_run_agent_housekeeping, CronTrigger(minute=15), id="agent_housekeeping", replace_existing=True,
                      max_instances=1, coalesce=True)
    scheduler.add_job(_run_weekly_review, CronTrigger(day_of_week=settings.review_day, hour=settings.review_hour, minute=0),
                      id="weekly_review", replace_existing=True, max_instances=1, coalesce=True, misfire_grace_time=3600)
    if settings.mail_enabled:
        scheduler.add_job(_run_mail_poll, IntervalTrigger(seconds=max(settings.mail_poll_seconds, 15)), id="mail_poll",
                          replace_existing=True, max_instances=1, coalesce=True)


def build_scheduler() -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler()
    if settings.agents_enabled:
        _add_agent_jobs(scheduler)
    scheduler.add_job(
        _run_notification_scans,
        CronTrigger(hour=settings.notification_scan_hour, minute=0),
        id="notification_scans",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    return scheduler
