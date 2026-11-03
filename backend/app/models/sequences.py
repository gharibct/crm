from sqlalchemy import UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import UUIDPrimaryKey


class IdSequence(Base, UUIDPrimaryKey):
    """Per (entity, year) counter behind human-readable codes (ITM-2026-0001)."""

    __tablename__ = "id_sequences"
    __table_args__ = (UniqueConstraint("entity_code", "period_key"),)

    entity_code: Mapped[str]
    period_key: Mapped[str]
    last_number: Mapped[int]
