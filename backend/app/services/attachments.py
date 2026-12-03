"""Generic file attachments for any entity.

An entity opts in by registering a loader with `register_target`. The loader is
the access check: it returns the entity or raises 404 when the caller may not see
it (reuse the entity's scoped by-id lookup, e.g. `services.opportunities.get_scoped`). Everything
else (storage, limits, audit, cleanup) lives here so entities do not repeat it."""

import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.attachment import Attachment
from app.models.users import User

ALLOWED_EXTENSIONS = frozenset({"pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "txt", "png", "jpg", "jpeg"})


@dataclass(frozen=True)
class AttachmentTarget:
    # Returns the entity, or raises 404 when `user` may not see it.
    load: Callable[[AsyncSession, User, UUID], Awaitable[object]]
    # Permission needed to upload; None = anyone who can see the entity.
    write_permission: str | None = None
    # Raises when the entity still needs this file (e.g. a won opportunity's PO / Contract); None = no rule.
    guard_delete: Callable[[AsyncSession, Attachment], Awaitable[None]] | None = None
    # Raises when no file may be added to the entity (given as `load` returned it); None = no rule.
    guard_upload: Callable[[AsyncSession, object], Awaitable[None]] | None = None


_TARGETS: dict[str, AttachmentTarget] = {}


def register_target(entity_type: str, target: AttachmentTarget) -> None:
    _TARGETS[entity_type] = target


def get_target(entity_type: str) -> AttachmentTarget:
    target = _TARGETS.get(entity_type)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachments are not available for this record type")
    return target


def _sanitize(segment: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", segment).strip("._")[:80] or "file"


def _base_dir() -> Path:
    return Path(settings.document_storage_dir)


async def list_for_entity(db: AsyncSession, entity_type: str, entity_id: UUID) -> list[Attachment]:
    stmt = (
        select(Attachment)
        .where(Attachment.entity_type == entity_type, Attachment.entity_id == entity_id)
        .order_by(Attachment.created_at)
    )
    return list((await db.execute(stmt)).scalars().all())


async def get_owned(db: AsyncSession, entity_type: str, entity_id: UUID, attachment_id: UUID) -> Attachment:
    obj = await db.get(Attachment, attachment_id)
    if obj is None or obj.entity_type != entity_type or obj.entity_id != entity_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    return obj


async def store(db: AsyncSession, file: UploadFile, entity_type: str, entity_id: UUID, user: User) -> Attachment:
    original_name = file.filename or "untitled"
    stem, _, ext = original_name.rpartition(".")
    ext = ext.lower()
    if not stem or ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, f"Only {', '.join(sorted(ALLOWED_EXTENSIONS))} files are allowed"
        )
    max_bytes = settings.attachment_max_mb * 1024 * 1024
    content = await file.read(max_bytes + 1)
    if len(content) > max_bytes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"File is too large ({settings.attachment_max_mb} MB maximum)")

    folder = f"{_sanitize(entity_type)}/{entity_id}"
    relative_path = f"{folder}/{uuid4()}_{_sanitize(stem)}.{ext}"
    (_base_dir() / folder).mkdir(parents=True, exist_ok=True)
    (_base_dir() / relative_path).write_bytes(content)

    obj = Attachment(
        id=uuid4(),
        entity_type=entity_type,
        entity_id=entity_id,
        file_name=original_name,
        file_path=relative_path,
        file_size=len(content),
        uploaded_by=user.id,
        created_at=datetime.now(UTC),
    )
    db.add(obj)
    await db.flush()
    return obj


def file_path(obj: Attachment) -> Path:
    path = (_base_dir() / obj.file_path).resolve()
    if not path.is_relative_to(_base_dir().resolve()) or not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found on disk")
    return path


async def remove(db: AsyncSession, obj: Attachment) -> None:
    (_base_dir() / obj.file_path).unlink(missing_ok=True)
    await db.delete(obj)


async def delete_for_entity(db: AsyncSession, entity_type: str, entity_id: UUID) -> None:
    """Call from an entity's delete endpoint so no orphan rows or files remain."""
    for obj in await list_for_entity(db, entity_type, entity_id):
        await remove(db, obj)
