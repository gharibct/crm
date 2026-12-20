"""Ask CRMpulse query log: write, the caller's history, admin usage figures and the paged log."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.assistant import AssistantQuery
from app.models.users import User
from app.schemas.assistant import AssistantStats, QueryLogRead
from app.schemas.common import Page
from app.schemas.enums import AssistantChannel, AssistantFeedback, AssistantStatus

HISTORY_ROWS = 20
# Claude connector calls and agent runs share the log but are not questions to the assistant: left out of its history
# and figures.
_QUESTIONS = AssistantQuery.channel.not_in([AssistantChannel.MCP.value, AssistantChannel.AGENT.value])


async def add_query(db: AsyncSession, row: AssistantQuery) -> AssistantQuery:
    now = datetime.now(UTC)
    row.created_at = row.created_at or now
    row.updated_at = now
    db.add(row)
    await db.flush()
    return row


async def history(db: AsyncSession, user_id: UUID) -> list[AssistantQuery]:
    return list((await db.execute(
        select(AssistantQuery).where(AssistantQuery.acting_user_id == user_id, _QUESTIONS)
        .order_by(AssistantQuery.created_at.desc()).limit(HISTORY_ROWS)
    )).scalars())


async def own_query(db: AsyncSession, user_id: UUID, query_id: UUID) -> AssistantQuery | None:
    row = await db.get(AssistantQuery, query_id)
    return row if row is not None and row.acting_user_id == user_id else None


def _pct(part: int, whole: int) -> float | None:
    return round(part * 100 / whole, 1) if whole else None


async def stats(db: AsyncSession, days: int = 7) -> AssistantStats:
    since = datetime.now(UTC) - timedelta(days=days)
    rows = (await db.execute(
        select(AssistantQuery.status, AssistantQuery.feedback, func.count(), func.avg(AssistantQuery.total_ms))
        .where(AssistantQuery.created_at >= since, _QUESTIONS)
        .group_by(AssistantQuery.status, AssistantQuery.feedback)
    )).tuples().all()
    by_status: dict[str, int] = {}
    up = down = total = 0
    weighted_ms = 0.0
    for status, feedback, n, avg_ms in rows:
        by_status[status] = by_status.get(status, 0) + n
        total += n
        weighted_ms += float(avg_ms or 0) * n
        up += n if feedback == AssistantFeedback.UP.value else 0
        down += n if feedback == AssistantFeedback.DOWN.value else 0
    return AssistantStats(
        questions=total,
        answered_pct=_pct(by_status.get(AssistantStatus.ANSWERED.value, 0), total),
        clarify_pct=_pct(by_status.get(AssistantStatus.CLARIFY.value, 0), total),
        unsupported_pct=_pct(by_status.get(AssistantStatus.UNSUPPORTED.value, 0), total),
        failed_pct=_pct(by_status.get(AssistantStatus.FAILED.value, 0), total),
        avg_ms=int(weighted_ms / total) if total else None,
        up=up, down=down,
    )


async def list_queries(db: AsyncSession, *, skip: int, limit: int, status: str | None = None,
                       question_type: str | None = None, channel: str | None = None, user_id: UUID | None = None,
                       date_from: datetime | None = None, date_to: datetime | None = None) -> Page[QueryLogRead]:
    conditions = []
    if status:
        conditions.append(AssistantQuery.status == status)
    if question_type:
        conditions.append(AssistantQuery.question_type == question_type)
    if channel:
        conditions.append(AssistantQuery.channel == channel)
    if user_id:
        conditions.append((AssistantQuery.acting_user_id == user_id) | (AssistantQuery.signed_in_user_id == user_id))
    if date_from:
        conditions.append(AssistantQuery.created_at >= date_from)
    if date_to:
        conditions.append(AssistantQuery.created_at < date_to)
    total = (await db.execute(select(func.count()).select_from(AssistantQuery).where(*conditions))).scalar_one()
    rows = list((await db.execute(
        select(AssistantQuery).where(*conditions).order_by(AssistantQuery.created_at.desc()).offset(skip).limit(limit)
    )).scalars())
    ids = {r.acting_user_id for r in rows} | {r.signed_in_user_id for r in rows}
    names = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(ids)))).tuples().all()) if ids else {}
    items = [QueryLogRead.model_validate(r).model_copy(update={
        "acting_user_name": names.get(r.acting_user_id, ""), "signed_in_user_name": names.get(r.signed_in_user_id, "")})
        for r in rows]
    return Page(items=items, total=total, skip=skip, limit=limit)
