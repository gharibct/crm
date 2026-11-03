from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import UserActivityLog


async def record_audit(
    db: AsyncSession,
    *,
    user_id: UUID | None,
    action: str,
    entity_type: str | None = None,
    entity_id: UUID | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    """Append one audit row on the caller's session; `get_db`'s single commit
    persists it atomically with the change it describes."""
    db.add(
        UserActivityLog(
            id=uuid4(),
            user_id=user_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details=details,
            created_at=datetime.now(UTC),
        )
    )
    await db.flush()
