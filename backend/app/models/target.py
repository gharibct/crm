import uuid

from sqlalchemy import ForeignKey, Numeric, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey

_Money = Numeric(18, 2, asdecimal=False)


class Target(Base, UUIDPrimaryKey, TimestampColumns):
    """A sales target on any combination of org unit / salesperson / dimension
    values. Amounts are in the base currency. Targets may overlap and are never
    summed into an enterprise total."""

    __tablename__ = "targets"

    name: Mapped[str]
    fy_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("financial_years.id"))
    status: Mapped[str]  # schemas.enums.TargetStatus
    annual: Mapped[float] = mapped_column(_Money)
    q1: Mapped[float] = mapped_column(_Money)
    q2: Mapped[float] = mapped_column(_Money)
    q3: Mapped[float] = mapped_column(_Money)
    q4: Mapped[float] = mapped_column(_Money)
    org_unit_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("org_units.id"))
    include_sub_units: Mapped[bool]
    salesperson_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    notes: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))


class TargetDimensionValue(Base, UUIDPrimaryKey):
    __tablename__ = "target_dimension_values"
    __table_args__ = (UniqueConstraint("target_id", "dimension_id"),)

    target_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("targets.id", ondelete="CASCADE"))
    dimension_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("dimensions.id"))
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("dimension_values.id"))
