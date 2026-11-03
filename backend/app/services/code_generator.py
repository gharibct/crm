"""Generates human-readable codes (SI-2026-0042, ...) backed by the
id_sequences table. Call inside the same DB transaction as the record being
numbered; SELECT ... FOR UPDATE on the sequence row serializes concurrent
generators for the same entity/year (a no-op on SQLite)."""

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.sequences import IdSequence

# Add one prefix per numbered entity.
_PREFIXES = {
    "ACCOUNT": "ACC",
    "CONTACT": "CON",
    "INITIATIVE": "SI",
    "ORDER": "ORD",
    "ACTIVITY": "ACT",
    "TASK": "TSK",
    "TARGET": "TGT",
}


async def generate_code(db: AsyncSession, entity_code: str) -> str:
    period_key = str(datetime.now(UTC).year)

    stmt = (
        select(IdSequence)
        .where(IdSequence.entity_code == entity_code, IdSequence.period_key == period_key)
        .with_for_update()
    )
    sequence = (await db.execute(stmt)).scalar_one_or_none()
    if sequence is None:
        sequence = IdSequence(id=uuid4(), entity_code=entity_code, period_key=period_key, last_number=0)
        db.add(sequence)
        await db.flush()

    sequence.last_number += 1
    await db.flush()

    return f"{_PREFIXES[entity_code]}-{period_key}-{sequence.last_number:04d}"
