"""OAuth clients, authorization codes and grants of the Claude connector (docs/MCP_SERVER.md section 6,
db/tables/16_mcp_oauth.sql). Codes and tokens are stored as SHA-256 hashes only."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import TimestampColumns, UUIDPrimaryKey
from app.models.types import PortableJSON


class McpOAuthClient(Base, UUIDPrimaryKey, TimestampColumns):
    """Created by dynamic client registration; a public client (no secret)."""

    __tablename__ = "mcp_oauth_clients"

    client_id: Mapped[str] = mapped_column(unique=True)
    client_name: Mapped[str | None]  # what the client calls itself: shown, never trusted
    redirect_uris: Mapped[list[str]] = mapped_column(PortableJSON)


class McpOAuthCode(Base, UUIDPrimaryKey, TimestampColumns):
    """One-time authorization code, valid for a few minutes."""

    __tablename__ = "mcp_oauth_codes"

    code_hash: Mapped[str] = mapped_column(unique=True)
    client_id: Mapped[str]
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    redirect_uri: Mapped[str]
    code_challenge: Mapped[str]  # PKCE S256
    resource: Mapped[str]
    scope: Mapped[str | None]
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class McpOAuthGrant(Base, UUIDPrimaryKey, TimestampColumns):
    """One user's connection of one client: the current access and refresh token (hashes). Refreshing replaces both."""

    __tablename__ = "mcp_oauth_grants"

    client_id: Mapped[str]
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    access_hash: Mapped[str] = mapped_column(unique=True)
    access_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    refresh_hash: Mapped[str] = mapped_column(unique=True)
    refresh_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
