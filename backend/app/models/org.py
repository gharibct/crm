import uuid

from sqlalchemy import ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class OrgUnit(Base, UUIDPrimaryKey, TimestampColumns):
    """Node of the sales organization tree (unlimited depth). Membership never
    restricts what a salesperson may sell; it drives manager scope and planning."""

    __tablename__ = "org_units"

    name: Mapped[str]
    code: Mapped[str] = mapped_column(unique=True)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("org_units.id"))
    description: Mapped[str | None]
    is_active: Mapped[bool]


class OrgUnitMember(Base, UUIDPrimaryKey):
    __tablename__ = "org_unit_members"
    __table_args__ = (UniqueConstraint("org_unit_id", "user_id", "member_role"),)

    org_unit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("org_units.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    member_role: Mapped[str]  # schemas.enums.OrgMemberRole
