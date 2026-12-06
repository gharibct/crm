import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class Role(Base, UUIDPrimaryKey):
    __tablename__ = "roles"

    code: Mapped[str] = mapped_column(unique=True)  # stable key; seeded codes in schemas.enums.RoleCode
    name: Mapped[str]
    description: Mapped[str | None]
    is_active: Mapped[bool] = mapped_column(default=True)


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
    # Last request in a valid session (User Access History). A session outlives its sign-in, so last_login_at alone
    # understates who is using the app; refreshed at most every LAST_SEEN_EVERY (api/deps.py) to spare writes.
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    # Access classification (docs/user-access-data-visibility.md). user_type is schemas.enums.UserType;
    # NULL = not yet classified by the Administrator (sees only records they own). Sales Users carry an
    # organization and (except the org's Sales Head) a reporting manager; Corporate Users get visibility
    # only through Corporate Teams. Validated in services/access.py.
    user_type: Mapped[str | None] = mapped_column(default=None)
    sales_org_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sales_organizations.id"), index=True, default=None)
    reports_to_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True, default=None)
    visibility_profile_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("visibility_profiles.id"), index=True, default=None
    )


# The FKs above name tables defined in models/access.py; import it so they are always in Base.metadata.
from app.models import access  # noqa: E402, F401
