"""The weekly review's notifications; the mailbox job also sends them as email (services/channels/email/notices.py)."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agents import AgentCommentary
from app.services import notifications as notify_svc

PAGE = "/weekly-review"
OWNER, MANAGER = "weekly_review", "weekly_commentary"  # notification types


async def to_owner(db: AsyncSession, run_id: UUID, owner_id: UUID, flagged: int) -> None:
    if not flagged:
        return
    title = "Weekly review: 1 deal needs attention" if flagged == 1 else f"Weekly review: {flagged} deals need attention"
    await notify_svc.notify(
        db, recipient_id=owner_id, type=OWNER, title=title, body="See why, and what you could change.", link=PAGE,
        entity_type="agent_review_run", entity_id=run_id, dedupe_key=f"{OWNER}:{run_id}", data={"email": "pending"})


async def to_manager(db: AsyncSession, text: AgentCommentary) -> None:
    await notify_svc.notify(
        db, recipient_id=text.manager_id, type=MANAGER, title="Weekly team commentary", body=text.headline[:300],
        link=f"{PAGE}?view=team", entity_type="agent_review_run", entity_id=text.run_id,
        dedupe_key=f"{MANAGER}:{text.run_id}", data={"email": "pending"})
