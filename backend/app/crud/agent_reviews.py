"""Reads and marks of the weekly review (docs/AI_AGENTS.md 7.2). No model and no PydanticAI here: past reviews stay
readable whatever the switches say."""

from collections.abc import Collection
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.accounts import Account
from app.models.agents import AgentCommentary, AgentDealReview, AgentReviewRun
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.agents import CommentaryRead, DealReviewRead, ReviewDeal, ReviewRunRead, ReviewsRead
from app.schemas.enums import AssistantFeedback, DealReviewStatus, ReviewRisk, ReviewRunStatus, StageType
from app.services.reference import ConfigSnapshot

MAX_RUNS = 26  # half a year of weeks
LATEST = "latest"
_RISK_ORDER = {ReviewRisk.HIGH.value: 0, ReviewRisk.MEDIUM.value: 1, ReviewRisk.LOW.value: 2}


async def runs(db: AsyncSession, user_id: UUID) -> list[AgentReviewRun]:
    """Finished runs, newest first. A test run for one person exists only for that person."""
    return list((await db.execute(
        select(AgentReviewRun).where(AgentReviewRun.status == ReviewRunStatus.DONE.value,
                                     or_(AgentReviewRun.owner_id.is_(None), AgentReviewRun.owner_id == user_id))
        .order_by(AgentReviewRun.started_at.desc()).limit(MAX_RUNS))).scalars())


def choose(listed: list[AgentReviewRun], run: str) -> AgentReviewRun | None:
    if run == LATEST:
        return listed[0] if listed else None
    found = next((r for r in listed if str(r.id) == run), None)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Review not found.")
    return found


async def _deals(db: AsyncSession, cfg: ConfigSnapshot, run_id: UUID, owners: Collection[UUID]) -> tuple[list[DealReviewRead], int]:
    """(flagged deals, deals reviewed). The deal must still belong to one of `owners`: a transferred deal moves on."""
    mine = (AgentDealReview.run_id == run_id, AgentDealReview.owner_id.in_(owners), Opportunity.owner_id.in_(owners))
    base = select(AgentDealReview, Opportunity, Account.name, User.full_name).join(
        Opportunity, Opportunity.id == AgentDealReview.opportunity_id).join(
        Account, Account.id == Opportunity.account_id).join(User, User.id == AgentDealReview.owner_id)
    rows = (await db.execute(base.where(*mine, AgentDealReview.risk != ReviewRisk.NONE.value))).tuples().all()
    reviewed = await db.scalar(select(func.count()).select_from(AgentDealReview).join(
        Opportunity, Opportunity.id == AgentDealReview.opportunity_id).where(*mine))
    items = []
    for r, o, account, owner in rows:
        stage = cfg.stage(o.sub_stage_id)
        items.append(DealReviewRead(
            id=r.id, risk=r.risk, reasons=r.reasons, suggestions=r.suggestions, confidence=r.confidence, status=r.status,
            dismiss_reason=r.dismiss_reason, feedback=r.feedback, owner_id=r.owner_id, owner_name=owner,
            deal=ReviewDeal(id=o.id, code=o.code, name=o.name, account_name=account, stage=stage.name, funnel=stage.funnel_code,
                            probability=o.probability, value_usd=o.estimated_value_usd, expected_close_date=o.expected_close_date,
                            next_step=o.next_step, is_open=stage.stage_type == StageType.OPEN.value)))
    items.sort(key=lambda i: (_RISK_ORDER.get(i.risk, 9), -i.deal.value_usd))
    return items, reviewed or 0


async def reviews(db: AsyncSession, cfg: ConfigSnapshot, user_id: UUID, owners: Collection[UUID], run: str) -> ReviewsRead:
    listed = await runs(db, user_id)
    chosen = choose(listed, run)
    items, reviewed = await _deals(db, cfg, chosen.id, owners) if chosen else ([], 0)
    return ReviewsRead(run=ReviewRunRead.model_validate(chosen) if chosen else None,
                       runs=[ReviewRunRead.model_validate(r) for r in listed], reviewed=reviewed, items=items)


async def commentary(db: AsyncSession, manager_id: UUID, run: str) -> CommentaryRead | None:
    chosen = choose(await runs(db, manager_id), run)
    row = (await db.execute(select(AgentCommentary).where(
        AgentCommentary.run_id == chosen.id, AgentCommentary.manager_id == manager_id))).scalars().first() if chosen else None
    return CommentaryRead.model_validate(row) if row else None


async def own(db: AsyncSession, user_id: UUID, review_id: UUID) -> AgentDealReview:
    """The review of a deal the user owns, else 404."""
    row = (await db.execute(select(AgentDealReview).join(Opportunity, Opportunity.id == AgentDealReview.opportunity_id).where(
        AgentDealReview.id == review_id, AgentDealReview.owner_id == user_id, Opportunity.owner_id == user_id)
        .with_for_update(of=AgentDealReview))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Review not found.")
    return row


async def dismiss(db: AsyncSession, row: AgentDealReview, reason: str | None) -> None:
    if row.status != DealReviewStatus.NEW.value:
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "REVIEW_ANSWERED", "message": "This review was already answered."})
    row.status, row.dismiss_reason, row.updated_at = DealReviewStatus.DISMISSED.value, (reason or "").strip() or None, datetime.now(UTC)
    await db.flush()


async def set_feedback(db: AsyncSession, row: AgentDealReview, feedback: AssistantFeedback | None) -> None:
    row.feedback, row.updated_at = feedback.value if feedback else None, datetime.now(UTC)
    await db.flush()


async def applied(db: AsyncSession, row: AgentDealReview, index: int) -> None:
    """The user saved the change through the normal form; this only remembers it."""
    if not 0 <= index < len(row.suggestions):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Suggestion not found.")
    row.suggestions = [{**s, "applied": True} if n == index else s for n, s in enumerate(row.suggestions)]
    row.status, row.updated_at = DealReviewStatus.APPLIED.value, datetime.now(UTC)
    await db.flush()
