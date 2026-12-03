"""Monthly sales targets (quarters and the year are their sums). See db/tables/10_targets.sql."""

import uuid

from sqlalchemy import ForeignKey, Index, Numeric, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


def _unique_per_month(column: str) -> Index:
    where = text(f"{column} IS NOT NULL")
    return Index(f"uq_targets_{column.removesuffix('_id')}", "fy_id", "month", column, unique=True,
                 sqlite_where=where, postgresql_where=where)


class Target(Base, UUIDPrimaryKey, TimestampColumns):
    """One FY + month booking target for exactly one dimension value (`dimension` says which
    column holds it). Targets of different dimensions are independent and never summed; one
    target per value per month. A quarter's target is the sum of its three months (decision 2026-11-23)."""

    __tablename__ = "targets"
    __table_args__ = (
        _unique_per_month("geography_id"),
        _unique_per_month("region_id"),
        _unique_per_month("salesperson_id"),
        Index("uq_targets_class_value", "fy_id", "month", "classification_value_id", unique=True,
              sqlite_where=text("classification_value_id IS NOT NULL"),
              postgresql_where=text("classification_value_id IS NOT NULL")),
    )

    code: Mapped[str] = mapped_column(unique=True)
    fy_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("financial_years.id"))
    month: Mapped[int]  # 1..12, month of the financial year (1 = the FY's first month)
    dimension: Mapped[str]  # TargetDimension
    geography_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("geographies.id"))
    region_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("regions.id"))
    salesperson_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    classification_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classifications.id"))
    classification_value_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classification_values.id"))
    target_value: Mapped[float] = mapped_column(Numeric(18, 2, asdecimal=False))
    currency: Mapped[str]
    remarks: Mapped[str | None]
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))

    @property
    def quarter(self) -> int:
        """The FY quarter this month falls in (dashboards and reports stay quarterly)."""
        return (self.month - 1) // 3 + 1

    @property
    def value_id(self) -> uuid.UUID | None:
        """The one dimension value this target is for."""
        return self.geography_id or self.region_id or self.salesperson_id or self.classification_value_id
