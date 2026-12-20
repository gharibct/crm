"""One weekly review run: scheduled, or "Run now" in Administration (docs/AI_AGENTS.md 7.1). It writes its own tables
and notifications only, never a CRM record. Each person is saved on their own, so one failure doesn't lose the rest."""

import logging
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import build_scope, get_permissions
from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.models.agents import AgentCommentary, AgentDealReview, AgentReviewRun
from app.models.users import User
from app.schemas.enums import DealReviewStatus, ReviewRisk, ReviewRunStatus
from app.services import access
from app.services.agents.review import agent, collect, commentary, deliver
from app.services.agents.review.diff import team_diff
from app.services.agents.review.select import pick
from app.services.agents.runtime import AgentFailed, Users
from app.services.reference import get_settings, load_config

log = logging.getLogger(__name__)

PERMISSION = "agent.review"
STALE = timedelta(hours=6)  # a run still "running" after this was cut off by a restart


async def is_on(db: AsyncSession) -> bool:
    return settings.agents_enabled and (await get_settings(db)).review_agent_enabled


async def start(db: AsyncSession, owner_id: UUID | None = None) -> AgentReviewRun:
    """The run's row, or 409 while another one is running. The caller commits, then calls `execute`.
    `owner_id`: a test run for one person; nobody else gets anything from it."""
    now = datetime.now(UTC)
    running = AgentReviewRun.status == ReviewRunStatus.RUNNING.value
    await db.execute(update(AgentReviewRun).where(running, AgentReviewRun.started_at < now - STALE)
                     .values(status=ReviewRunStatus.FAILED.value, finished_at=now, error="Interrupted.", updated_at=now)
                     .execution_options(synchronize_session=False))
    if await db.scalar(select(AgentReviewRun.id).where(running).limit(1)):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "REVIEW_RUNNING", "message": "A review is already running."})
    if owner_id:
        user = await db.get(User, owner_id)
        if user is None or not user.is_active or PERMISSION not in await get_permissions(db, user):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, {
                "code": "REVIEW_OWNER", "message": "Choose an active user whose role may use the weekly review."})
    run = AgentReviewRun(id=uuid4(), started_at=now, finished_at=None, status=ReviewRunStatus.RUNNING.value,
                         owner_id=owner_id, owners=0, deals=0, model=settings.agent_model, error=None, created_at=now,
                         updated_at=now)
    db.add(run)
    await db.flush()
    return run


async def _review_owner(db: AsyncSession, run_id: UUID, owner_id: UUID, today: date) -> tuple[int, int]:
    """(deals reviewed, batches that failed)."""
    open_deals = await collect.open_deals(db, await load_config(db), owner_id, today)
    deals = pick(open_deals, today, settings.review_max_deals_per_owner)
    await db.commit()  # no transaction stays open while the model works
    done = flagged = failed = 0
    for i in range(0, len(deals), agent.BATCH):
        try:
            found = await agent.review(db, Users(owner_id, owner_id), deals[i:i + agent.BATCH], today)
        except AgentFailed:
            failed, found = failed + 1, []
        now = datetime.now(UTC)
        for deal, review, suggestions in found:
            db.add(AgentDealReview(
                id=uuid4(), run_id=run_id, opportunity_id=deal.id, owner_id=owner_id, risk=review.risk.value,
                reasons=[r.model_dump() for r in review.reasons], suggestions=suggestions, confidence=review.confidence,
                status=DealReviewStatus.NEW.value, dismiss_reason=None, feedback=None, created_at=now, updated_at=now))
            flagged += review.risk != ReviewRisk.NONE
        done += len(found)
        await db.commit()
    await deliver.to_owner(db, run_id, owner_id, flagged)
    await db.commit()
    return done, failed


async def _comment(db: AsyncSession, run_id: UUID, manager_id: UUID, today: date) -> None:
    scope = await build_scope(db, await db.get(User, manager_id))
    if not scope.has_reportees:
        return
    diff = await team_diff(db, await load_config(db), scope.people, today, run_id)
    await db.commit()
    text, fallback = await commentary.write(db, Users(manager_id, manager_id), diff)
    now = datetime.now(UTC)
    row = AgentCommentary(id=uuid4(), run_id=run_id, manager_id=manager_id, headline=text.headline.strip(),
                          sections=[s.model_dump() for s in text.sections], inputs=diff.inputs(), fallback=fallback,
                          created_at=now, updated_at=now)
    db.add(row)
    await deliver.to_manager(db, row)
    await db.commit()


async def execute(run_id: UUID, today: date | None = None) -> None:
    today = today or date.today()
    owners = reviewed = failures = 0
    error: str | None = None
    try:
        async with AsyncSessionLocal() as db:
            run = await db.get(AgentReviewRun, run_id)
            people = [p for p in await access.users_with_permission(db, PERMISSION) if run.owner_id in (None, p)]
        for owner_id in people:
            try:
                async with AsyncSessionLocal() as db:
                    deals, bad = await _review_owner(db, run_id, owner_id, today)
                owners, reviewed, failures = owners + bool(deals), reviewed + deals, failures + bad
            except Exception:  # noqa: BLE001 - the others still get theirs
                log.exception("weekly review failed for one owner")
                failures += 1
        for manager_id in people:  # after every review: the commentary counts the team's
            try:
                async with AsyncSessionLocal() as db:
                    await _comment(db, run_id, manager_id, today)
            except Exception:  # noqa: BLE001
                log.exception("weekly commentary failed for one manager")
                failures += 1
        async with AsyncSessionLocal() as db:
            await collect.snapshot(db, await load_config(db), today)
            await db.commit()
        if failures:
            error = f"{failures} part{'' if failures == 1 else 's'} failed (see the server log)."
        failed = failures > 0 and reviewed == 0
    except Exception as exc:  # noqa: BLE001 - the run must not stay "running"
        log.exception("weekly review failed")
        error, failed = f"Stopped: {type(exc).__name__}.", True
    async with AsyncSessionLocal() as db:
        run = await db.get(AgentReviewRun, run_id)
        run.status = (ReviewRunStatus.FAILED if failed else ReviewRunStatus.DONE).value
        run.finished_at = run.updated_at = datetime.now(UTC)
        run.owners, run.deals, run.error = owners, reviewed, error
        await db.commit()


async def scheduled() -> None:
    async with AsyncSessionLocal() as db:
        if not await is_on(db):
            return
        run = await start(db)
        await db.commit()
    await execute(run.id)
