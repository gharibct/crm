"""User access and data visibility (docs/user-access-data-visibility.md; db/tables/12_access_control.sql).

Authoritative configuration: role permissions, Sales Organizations (with the users.reports_to_id
hierarchy), Data Visibility Profiles and Corporate Teams. The Access* tables at the bottom are the
system-generated flattening that queries read; only services/access.rebuild_effective_access writes them."""

import uuid

from sqlalchemy import ForeignKey, UniqueConstraint, false
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey


class RolePermission(Base, UUIDPrimaryKey):
    __tablename__ = "role_permissions"
    __table_args__ = (UniqueConstraint("role_id", "permission_code"),)

    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id", ondelete="CASCADE"))
    permission_code: Mapped[str]  # one of core.permissions.PERMISSIONS


class SalesOrganization(Base, UUIDPrimaryKey, TimestampColumns):
    """An independent sales boundary with one designated Sales Head at the top of its hierarchy."""

    __tablename__ = "sales_organizations"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    description: Mapped[str | None] = mapped_column(default=None)
    # users.sales_org_id points back here; use_alter breaks the cycle for create/drop ordering.
    head_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", use_alter=True, name="fk_sales_organizations_head_user_id"), unique=True, default=None
    )
    is_active: Mapped[bool] = mapped_column(default=True)


class VisibilityProfile(Base, UUIDPrimaryKey, TimestampColumns):
    """Shared by Sales Users (direct assignment) and Corporate Teams. Additional visibility is read-only."""

    __tablename__ = "visibility_profiles"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    description: Mapped[str | None] = mapped_column(default=None)
    # Informational for Sales Users (they always see their hierarchy); must be off for Corporate Teams.
    hierarchy_visibility: Mapped[bool] = mapped_column(default=False)
    all_data: Mapped[bool] = mapped_column(default=False)
    # Every geography (so every region), including ones added later.
    all_geographies: Mapped[bool] = mapped_column(default=False, server_default=false())
    is_active: Mapped[bool] = mapped_column(default=True)


class VisibilityProfileValue(Base, UUIDPrimaryKey):
    """One Sales Structure classification value (an SBU, Practice, Service Offering, Product, Vertical, ...) the
    profile grants read access to."""

    __tablename__ = "visibility_profile_values"
    __table_args__ = (UniqueConstraint("profile_id", "value_id"),)

    profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("visibility_profiles.id", ondelete="CASCADE"))
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id"), index=True)


class VisibilityProfileClassification(Base, UUIDPrimaryKey):
    """"All values" of one classification (e.g. every Product), including values added later. Read-only, like the
    single values."""

    __tablename__ = "visibility_profile_classifications"
    __table_args__ = (UniqueConstraint("profile_id", "classification_id"),)

    profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("visibility_profiles.id", ondelete="CASCADE"))
    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id"), index=True)


class VisibilityProfileGeography(Base, UUIDPrimaryKey):
    """A geography the profile grants read access to: records of that geography, every region in it included."""

    __tablename__ = "visibility_profile_geographies"
    __table_args__ = (UniqueConstraint("profile_id", "geography_id"),)

    profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("visibility_profiles.id", ondelete="CASCADE"))
    geography_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("geographies.id"), index=True)


class VisibilityProfileRegion(Base, UUIDPrimaryKey):
    """A single region the profile grants read access to."""

    __tablename__ = "visibility_profile_regions"
    __table_args__ = (UniqueConstraint("profile_id", "region_id"),)

    profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("visibility_profiles.id", ondelete="CASCADE"))
    region_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("regions.id"), index=True)


class CorporateTeam(Base, UUIDPrimaryKey, TimestampColumns):
    """Exists only to grant data visibility to Corporate Users: no hierarchy, head, targets or ownership."""

    __tablename__ = "corporate_teams"

    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    description: Mapped[str | None] = mapped_column(default=None)
    visibility_profile_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("visibility_profiles.id"), index=True, default=None
    )
    is_active: Mapped[bool] = mapped_column(default=True)


class CorporateTeamMember(Base, UUIDPrimaryKey):
    __tablename__ = "corporate_team_members"
    __table_args__ = (UniqueConstraint("team_id", "user_id"),)

    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("corporate_teams.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)


# --- System-generated effective access ------------------------------------------------------------


class AccessVisibleOwner(Base, UUIDPrimaryKey):
    """user_id sees (and, with the role permission, edits) records owned by owner_id: self + all reportees."""

    __tablename__ = "access_visible_owners"
    __table_args__ = (UniqueConstraint("user_id", "owner_id"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)


class AccessValueGrant(Base, UUIDPrimaryKey):
    """Read-only: user_id sees records carrying value_id, owned within sales_org_id (NULL = any org)."""

    __tablename__ = "access_value_grants"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    value_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classification_values.id", ondelete="CASCADE"))
    sales_org_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sales_organizations.id", ondelete="CASCADE"), default=None
    )


class AccessClassificationGrant(Base, UUIDPrimaryKey):
    """Read-only: user_id sees records carrying any value of classification_id, owned within sales_org_id (NULL =
    any org). Expanded to the classification's current values when the request scope is built."""

    __tablename__ = "access_classification_grants"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    classification_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("classifications.id", ondelete="CASCADE"))
    sales_org_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sales_organizations.id", ondelete="CASCADE"), default=None
    )


class AccessGeographyGrant(Base, UUIDPrimaryKey):
    """Read-only: user_id sees records of geography_id (NULL = every geography, expanded per request), owned within
    sales_org_id (NULL = any org)."""

    __tablename__ = "access_geography_grants"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    geography_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("geographies.id", ondelete="CASCADE"))
    sales_org_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sales_organizations.id", ondelete="CASCADE"), default=None
    )


class AccessRegionGrant(Base, UUIDPrimaryKey):
    """Read-only: user_id sees records of region_id, owned within sales_org_id (NULL = any org)."""

    __tablename__ = "access_region_grants"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    region_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("regions.id", ondelete="CASCADE"))
    sales_org_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sales_organizations.id", ondelete="CASCADE"), default=None
    )


class AccessAllData(Base, UUIDPrimaryKey):
    """Read-only: user_id sees every sales record owned within sales_org_id (NULL = any org)."""

    __tablename__ = "access_all_data"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    sales_org_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sales_organizations.id", ondelete="CASCADE"), default=None
    )
