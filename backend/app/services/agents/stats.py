"""Administration › AI assistant: what the agents did (docs/AI_AGENTS.md sections 11 and 14). No PydanticAI import."""

from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from statistics import median
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.crud.agents import CAPTURE, OPEN
from app.models.agents import AgentCommit, AgentConversation, AgentDealReview, AgentReviewRun, MailMessage
from app.models.engagement import Activity
from app.models.users import User
from app.schemas.agents import AgentStats, ConversationLogRead, ReviewRunRead
from app.schemas.common import Page
from app.schemas.enums import AgentConversationStatus as Status
from app.schemas.enums import DealReviewStatus, ReviewRisk
from app.services.agents.capture.draft import Draft
from app.services.excel import workbook_bytes

REVIEW_DAYS = 30
EXPORT_WEEKS = 12


def _pct(part: int, total: int) -> float | None:
    return round(part * 100 / total, 1) if total else None


async def _counts(db: AsyncSession, column, *conditions) -> dict[str, int]:
    return dict((await db.execute(select(column, func.count()).where(*conditions).group_by(column))).tuples().all())


async def stats(db: AsyncSession) -> AgentStats:
    now = datetime.now(UTC)
    week, month = now - timedelta(days=7), now - timedelta(days=REVIEW_DAYS)
    drafts = await _counts(db, AgentConversation.status, AgentConversation.agent == CAPTURE, AgentConversation.updated_at >= week)
    open_now = await db.scalar(select(func.count()).select_from(AgentConversation).where(
        AgentConversation.agent == CAPTURE, AgentConversation.status.in_(OPEN)))
    reviews = await _counts(db, AgentDealReview.status, AgentDealReview.risk != ReviewRisk.NONE.value,
                            AgentDealReview.created_at >= month)
    flagged = sum(reviews.values())
    last = (await db.execute(select(AgentReviewRun).order_by(AgentReviewRun.started_at.desc()).limit(1))).scalar_one_or_none()
    return AgentStats(
        drafts_open=open_now or 0, drafts_confirmed=drafts.get(Status.COMMITTED.value, 0),
        drafts_cancelled=drafts.get(Status.CANCELLED.value, 0), drafts_expired=drafts.get(Status.EXPIRED.value, 0),
        mail_24h=await _counts(db, MailMessage.outcome, MailMessage.received_at >= now - timedelta(days=1)),
        deals_flagged=flagged, applied_pct=_pct(reviews.get(DealReviewStatus.APPLIED.value, 0), flagged),
        dismissed_pct=_pct(reviews.get(DealReviewStatus.DISMISSED.value, 0), flagged),
        last_run=ReviewRunRead.model_validate(last) if last else None)


async def conversations(db: AsyncSession, *, skip: int, limit: int, status: str | None = None, channel: str | None = None,
                        user_id: UUID | None = None) -> Page[ConversationLogRead]:
    """Who recorded what, and how it ended. Not the message text: an Administrator may have no access to the deal."""
    where = [AgentConversation.agent == CAPTURE]
    if status:
        where.append(AgentConversation.status == status)
    if channel:
        where.append(AgentConversation.channel == channel)
    if user_id:
        where.append((AgentConversation.acting_user_id == user_id) | (AgentConversation.user_id == user_id))
    total = await db.scalar(select(func.count()).select_from(AgentConversation).where(*where))
    rows = (await db.execute(select(AgentConversation, User.full_name).join(User, User.id == AgentConversation.acting_user_id)
                             .where(*where).order_by(AgentConversation.created_at.desc()).offset(skip).limit(limit))).tuples().all()
    saved: dict[UUID, list[str]] = defaultdict(list)
    for conversation, code, entity in (await db.execute(
            select(AgentCommit.conversation_id, AgentCommit.record_code, AgentCommit.entity)
            .where(AgentCommit.conversation_id.in_([r.id for r, _ in rows])).order_by(AgentCommit.created_at))).tuples():
        saved[conversation].append(code or entity)
    items = [ConversationLogRead(
        id=r.id, created_at=r.created_at, updated_at=r.updated_at, user_name=name, channel=r.channel, status=r.status,
        turns=r.turns, items=[i.entity for i in Draft.model_validate(r.draft).items], saved=saved[r.id]) for r, name in rows]
    return Page(items=items, total=total or 0, skip=skip, limit=limit)


def _week(at: datetime | date) -> date:
    day = at.date() if isinstance(at, datetime) else at
    return day - timedelta(days=day.weekday())


HEADERS = ["Week from", "Person", "Records saved by the assistant", "Activities logged", "Of these by the assistant",
           "Drafts saved", "Drafts cancelled", "Median minutes from first message to saved", "Deals flagged",
           "Flagged deals with a suggestion applied", "Flagged deals dismissed"]


async def pilot_export(db: AsyncSession) -> bytes:
    """Per person and week, the last 12 weeks: the pilot's numbers (docs/AI_AGENTS.md section 14)."""
    start = datetime.combine(_week(date.today()) - timedelta(weeks=EXPORT_WEEKS - 1), time.min, UTC)
    cells: dict[tuple[date, UUID], dict[str, Any]] = defaultdict(lambda: defaultdict(int))
    minutes: dict[tuple[date, UUID], list[float]] = defaultdict(list)
    for at, user, entity in (await db.execute(
            select(AgentCommit.created_at, AgentConversation.acting_user_id, AgentCommit.entity)
            .join(AgentConversation, AgentConversation.id == AgentCommit.conversation_id).where(AgentCommit.created_at >= start))).tuples():
        cells[_week(at), user]["saved"] += 1
        cells[_week(at), user]["agent_activities"] += entity == "activity"
    for at, user in (await db.execute(select(Activity.created_at, Activity.owner_id).where(Activity.created_at >= start))).tuples():
        cells[_week(at), user]["activities"] += 1
    for created, updated, user, status in (await db.execute(
            select(AgentConversation.created_at, AgentConversation.updated_at, AgentConversation.acting_user_id, AgentConversation.status)
            .where(AgentConversation.agent == CAPTURE, AgentConversation.updated_at >= start))).tuples():
        key = (_week(updated), user)
        if status == Status.COMMITTED.value:
            cells[key]["confirmed"] += 1
            minutes[key].append((updated - created).total_seconds() / 60)
        elif status == Status.CANCELLED.value:
            cells[key]["cancelled"] += 1
    for at, user, status in (await db.execute(
            select(AgentDealReview.created_at, AgentDealReview.owner_id, AgentDealReview.status)
            .where(AgentDealReview.created_at >= start, AgentDealReview.risk != ReviewRisk.NONE.value))).tuples():
        key = (_week(at), user)
        cells[key]["flagged"] += 1
        cells[key][status] += 1
    names = dict((await db.execute(select(User.id, User.full_name))).tuples().all())
    rows = [[week, names.get(user, ""), c["saved"], c["activities"], c["agent_activities"], c["confirmed"], c["cancelled"],
             round(median(minutes[week, user]), 1) if minutes.get((week, user)) else None, c["flagged"],
             c[DealReviewStatus.APPLIED.value], c[DealReviewStatus.DISMISSED.value]]
            for (week, user), c in sorted(cells.items(), key=lambda kv: (kv[0][0], names.get(kv[0][1], "")))]
    return workbook_bytes("AI agents pilot", HEADERS, rows)
