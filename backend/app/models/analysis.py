import uuid

from sqlalchemy import ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey
from app.models.types import PortableJSON


class AnalysisSavedView(Base, UUIDPrimaryKey, TimestampColumns):
    """A user's named Sales Insights / Lead Insights filters (db/tables/14_analysis_saved_views.sql). Private to the owner."""

    __tablename__ = "analysis_saved_views"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    page: Mapped[str] = mapped_column(default="sales")  # "sales" (Sales Insights) or "leads" (Lead Insights)
    name: Mapped[str]
    filters: Mapped[dict] = mapped_column(PortableJSON)
