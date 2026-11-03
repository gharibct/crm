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


def _jsonable(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    return str(value)  # UUID, date, datetime, Enum


def diff(obj: Any, changes: dict[str, Any]) -> dict[str, list[Any]]:
    """{field: [previous, new]} for the fields in `changes` whose value differs from
    obj's current value. Call before applying the changes; the result goes into
    record_audit(details={"changes": ...}) so history shows previous / new values."""
    out: dict[str, list[Any]] = {}
    for name, new in changes.items():
        old = getattr(obj, name, None)
        if _jsonable(old) != _jsonable(new):
            out[name] = [_jsonable(old), _jsonable(new)]
    return out
