"""Change history of an opportunity's expected close date and saved line values (decision 2026-12-18,
docs/REQUIREMENTS.md "Change history"): what changed, when, by whom and why. A screen must give the reason (the
confirmation popup, 422 CHANGE_REASON_REQUIRED); paths without a screen (AI capture agents, PUT /line-items) are
recorded without one."""

from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import Opportunity, OpportunityChange
from app.schemas.opportunity import OpportunityChangeRead
from app.services.reference import unprocessable, user_names

CLOSE_DATE = "expected_close_date"
LINE_VALUE = "line_value"


def _money(v: float) -> str:
    return f"{v:.2f}"


def require_reason(reason: str | None, *, screen: bool, changed: bool) -> str | None:
    """The cleaned reason; a screen that changes the date or a value must give one."""
    cleaned = (reason or "").strip() or None
    if screen and changed and not cleaned:
        raise unprocessable("Give the reason for the change.", "CHANGE_REASON_REQUIRED")
    return cleaned


async def record(
    db: AsyncSession, opp: Opportunity, user_id: UUID | None, reason: str | None, *,
    close_date: tuple[date | None, date | None] | None = None,
    line_values: list[tuple[int, float, float]] = (),
) -> None:
    """One row per changed field: the close date, and each line whose value changed (number, old, new)."""
    now = datetime.now(UTC)
    if close_date is not None and close_date[0] != close_date[1]:
        old, new = close_date
        db.add(OpportunityChange(
            id=uuid4(), opportunity_id=opp.id, field=CLOSE_DATE, old_value=old.isoformat() if old else None,
            new_value=new.isoformat() if new else None, reason=reason, changed_by=user_id, changed_at=now))
    for number, old_value, new_value in line_values:
        db.add(OpportunityChange(
            id=uuid4(), opportunity_id=opp.id, field=LINE_VALUE, line_number=number, old_value=_money(old_value),
            new_value=_money(new_value), reason=reason, changed_by=user_id, changed_at=now))
    await db.flush()


async def history(db: AsyncSession, opp_id: UUID) -> list[OpportunityChangeRead]:
    rows = (await db.execute(
        select(OpportunityChange).where(OpportunityChange.opportunity_id == opp_id)
        .order_by(OpportunityChange.changed_at.desc(), OpportunityChange.line_number))).scalars().all()
    names = await user_names(db, [r.changed_by for r in rows])
    return [
        OpportunityChangeRead(
            id=r.id, field=r.field, line_number=r.line_number, old_value=r.old_value, new_value=r.new_value,
            reason=r.reason, changed_by_name=names.get(r.changed_by, "") if r.changed_by else "", changed_at=r.changed_at)
        for r in rows
    ]
