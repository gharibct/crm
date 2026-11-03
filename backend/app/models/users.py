import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Role(Base, UUIDPrimaryKey):
    __tablename__ = "roles"

    code: Mapped[str] = mapped_column(unique=True)  # see schemas.enums.RoleCode
    name: Mapped[str]
    description: Mapped[str | None]


class User(Base, UUIDPrimaryKey, TimestampColumns):
    __tablename__ = "users"

    ldap_username: Mapped[str] = mapped_column(unique=True)
    full_name: Mapped[str]
    job_title: Mapped[str | None] = mapped_column(default=None)
    email: Mapped[str] = mapped_column(unique=True)
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id"))
    is_active: Mapped[bool]
    # Local scrypt hash for AUTH_TYPE=password; null when no local password is
    # set (see app/core/security.py, app/api/v1/endpoints/auth.py).
    password_hash: Mapped[str | None] = mapped_column(default=None)
    # Immutable Entra object ID, bound on first Entra sign-in (AUTH_TYPE=entra).
    entra_oid: Mapped[str | None] = mapped_column(default=None)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
