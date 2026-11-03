import uuid
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import UUIDPrimaryKey


class Attachment(Base, UUIDPrimaryKey):
    """A file attached to any entity. Polymorphic by (entity_type, entity_id), so
    there is no FK to the owner: the owner's endpoint module registers itself in
    services/attachments.py, which is what enforces who may see or change the
    files. The bytes live on disk under settings.document_storage_dir; only the
    name and relative path are kept here (db/tables/04_attachments.sql)."""

    __tablename__ = "attachments"

    entity_type: Mapped[str]
    entity_id: Mapped[uuid.UUID]
    file_name: Mapped[str]
    file_path: Mapped[str]  # relative to settings.document_storage_dir
    file_size: Mapped[int] = mapped_column(BigInteger)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
