"""Sales Structure Management: geographies, regions, flat sales teams and the
Sales Classification framework. See db/tables/06_sales_structure.sql."""

import uuid

from sqlalchemy import ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Geography(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "geographies"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    # The Head sees every initiative in the geography (docs/REQUIREMENTS.md, Visibility).
    head_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    description: Mapped[str | None]
    is_active: Mapped[bool]
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class Region(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "regions"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    geography_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("geographies.id"))
    head_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    description: Mapped[str | None]
    is_active: Mapped[bool]
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class SalesTeam(Base, UUIDPrimaryKey, TimestampColumns):
    """Flat team with one Team Manager. Membership drives manager visibility and
    the default accountable team; it never restricts selling."""

    __tablename__ = "sales_teams"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    manager_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    description: Mapped[str | None]
    is_active: Mapped[bool]


class SalesTeamMember(Base, UUIDPrimaryKey):
    __tablename__ = "sales_team_members"
    __table_args__ = (UniqueConstraint("team_id", "user_id"),)

    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales_teams.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class Classification(Base, UUIDPrimaryKey):
    """A business classification (SBU, Practice, Offering, Technology, Vertical, ...).
    Single-select per initiative; new ones appear in forms, filters, targets and
    reports without code changes."""

    __tablename__ = "classifications"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    description: Mapped[str | None]
    sort_order: Mapped[int]
    is_mandatory: Mapped[bool]
    # Values of this classification are filtered by the chosen value of depends_on.
    depends_on_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classifications.id"))
    is_active: Mapped[bool]


class ClassificationValue(Base, UUIDPrimaryKey):
    __tablename__ = "classification_values"
    __table_args__ = (UniqueConstraint("classification_id", "code"),)

    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id"))
    code: Mapped[str]
    name: Mapped[str]
    description: Mapped[str | None]
    sort_order: Mapped[int]
    is_active: Mapped[bool]


class ClassificationValueLink(Base, UUIDPrimaryKey):
    __tablename__ = "classification_value_links"
    __table_args__ = (UniqueConstraint("value_id", "parent_value_id"),)

    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id", ondelete="CASCADE"))
    parent_value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id", ondelete="CASCADE"))
