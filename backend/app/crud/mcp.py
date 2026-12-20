"""Persistence of the Claude connector's OAuth clients, codes and grants. One-time use and rotation are conditional
UPDATEs (not read-then-write), so two simultaneous requests can't both succeed."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import ColumnElement, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.mcp import McpOAuthClient, McpOAuthCode, McpOAuthGrant

# Spent and expired codes are kept this long so that presenting one again is recognised as reuse.
CODE_KEEP = timedelta(days=1)


def _active(now: datetime) -> list[ColumnElement[bool]]:
    return [McpOAuthGrant.revoked_at.is_(None), McpOAuthGrant.refresh_expires_at > now]


async def get_client(db: AsyncSession, client_id: str) -> McpOAuthClient | None:
    return (await db.execute(select(McpOAuthClient).where(McpOAuthClient.client_id == client_id))).scalar_one_or_none()


async def add_client(db: AsyncSession, client_id: str, client_name: str | None, redirect_uris: list[str]) -> McpOAuthClient:
    now = datetime.now(UTC)
    row = McpOAuthClient(id=uuid4(), client_id=client_id, client_name=client_name, redirect_uris=redirect_uris,
                         created_at=now, updated_at=now)
    db.add(row)
    await db.flush()
    return row


async def add_code(db: AsyncSession, **fields) -> McpOAuthCode:
    now = datetime.now(UTC)
    await db.execute(delete(McpOAuthCode).where(McpOAuthCode.expires_at < now - CODE_KEEP)
                     .execution_options(synchronize_session=False))
    row = McpOAuthCode(id=uuid4(), used_at=None, created_at=now, updated_at=now, **fields)
    db.add(row)
    await db.flush()
    return row


async def get_code(db: AsyncSession, code_hash: str) -> McpOAuthCode | None:
    return (await db.execute(select(McpOAuthCode).where(McpOAuthCode.code_hash == code_hash))).scalar_one_or_none()


async def use_code(db: AsyncSession, code_id: UUID) -> bool:
    """Marks the code used; False when it already was."""
    now = datetime.now(UTC)
    result = await db.execute(
        update(McpOAuthCode).where(McpOAuthCode.id == code_id, McpOAuthCode.used_at.is_(None))
        .values(used_at=now, updated_at=now).execution_options(synchronize_session=False)
    )
    return result.rowcount == 1


async def add_grant(db: AsyncSession, **fields) -> McpOAuthGrant:
    now = datetime.now(UTC)
    row = McpOAuthGrant(id=uuid4(), last_used_at=None, revoked_at=None, created_at=now, updated_at=now, **fields)
    db.add(row)
    await db.flush()
    return row


async def grant_by_access(db: AsyncSession, access_hash: str) -> McpOAuthGrant | None:
    return (await db.execute(select(McpOAuthGrant).where(McpOAuthGrant.access_hash == access_hash))).scalar_one_or_none()


async def grant_by_refresh(db: AsyncSession, refresh_hash: str) -> McpOAuthGrant | None:
    return (await db.execute(select(McpOAuthGrant).where(McpOAuthGrant.refresh_hash == refresh_hash))).scalar_one_or_none()


async def rotate(db: AsyncSession, grant_id: UUID, old_refresh_hash: str, **fields) -> bool:
    """Replaces both tokens; False when another request already used (or revoked) this refresh token."""
    result = await db.execute(
        update(McpOAuthGrant)
        .where(McpOAuthGrant.id == grant_id, McpOAuthGrant.refresh_hash == old_refresh_hash,
               McpOAuthGrant.revoked_at.is_(None))
        .values(updated_at=datetime.now(UTC), **fields).execution_options(synchronize_session=False)
    )
    return result.rowcount == 1


async def revoke(db: AsyncSession, *conditions: ColumnElement[bool]) -> int:
    """Revokes the active grants matching `conditions` (none given: every active grant). Returns how many."""
    now = datetime.now(UTC)
    result = await db.execute(
        update(McpOAuthGrant).where(*_active(now), *conditions).values(revoked_at=now, updated_at=now)
        .execution_options(synchronize_session=False)
    )
    return result.rowcount


async def active_grants(db: AsyncSession, user_id: UUID) -> list[tuple[McpOAuthGrant, str | None]]:
    """The user's live connections with the client's name, newest first."""
    rows = await db.execute(
        select(McpOAuthGrant, McpOAuthClient.client_name)
        .outerjoin(McpOAuthClient, McpOAuthClient.client_id == McpOAuthGrant.client_id)
        .where(McpOAuthGrant.user_id == user_id, *_active(datetime.now(UTC))).order_by(McpOAuthGrant.created_at.desc())
    )
    return list(rows.tuples().all())


async def count_active(db: AsyncSession) -> int:
    return (await db.execute(
        select(func.count()).select_from(McpOAuthGrant).where(*_active(datetime.now(UTC)))
    )).scalar_one()
