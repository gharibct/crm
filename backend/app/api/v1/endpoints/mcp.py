"""Claude connector (docs/MCP_SERVER.md section 9): the user's own connections (Connected apps) and the Administration
card. Always mounted: these show and end connections, they never give access to CRM data."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_signed_in_user, require_permission
from app.core.config import settings
from app.core.db import get_db
from app.crud import mcp as crud
from app.crud.audit import record_audit
from app.models.mcp import McpOAuthGrant
from app.models.users import User
from app.schemas.mcp import McpAdminRead, McpAdminUpdate, McpGrantRead, McpRevokeAllRead
from app.services.reference import get_settings

router = APIRouter(prefix="/mcp", tags=["Claude connector"])
_ADMIN = [Depends(require_permission("admin.config"))]


@router.get("/grants", response_model=list[McpGrantRead])
async def my_grants(user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    """The signed-in person's connections (not the Work as user's: a connector acts as whoever signed in)."""
    return [McpGrantRead(id=g.id, client_name=name or "Unnamed app", connected_at=g.created_at, last_used_at=g.last_used_at)
            for g, name in await crud.active_grants(db, user.id)]


@router.delete("/grants/{grant_id}", status_code=status.HTTP_204_NO_CONTENT)
async def disconnect(grant_id: UUID, user: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    if not await crud.revoke(db, McpOAuthGrant.id == grant_id, McpOAuthGrant.user_id == user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Connection not found.")
    await record_audit(db, user_id=user.id, action="mcp.disconnect", entity_type="mcp_grant", entity_id=grant_id)


@router.get("/admin", response_model=McpAdminRead, dependencies=_ADMIN)
async def admin_read(db: AsyncSession = Depends(get_db)):
    return McpAdminRead(server_enabled=settings.mcp_enabled, connector_url=settings.mcp_resource_url,
                        environment_label=settings.mcp_environment_label,
                        mcp_enabled=(await get_settings(db)).mcp_enabled, active_connections=await crud.count_active(db))


@router.put("/admin", response_model=McpAdminRead, dependencies=_ADMIN)
async def admin_update(body: McpAdminUpdate, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    row = await get_settings(db)
    if row.mcp_enabled != body.mcp_enabled:
        previous = row.mcp_enabled
        row.mcp_enabled = body.mcp_enabled
        row.updated_at = datetime.now(UTC)
        await db.flush()
        await record_audit(db, user_id=user.id, action="mcp.toggle", entity_type="settings", entity_id=row.id,
                           details={"changes": {"mcp_enabled": {"from": previous, "to": body.mcp_enabled}}})
    return await admin_read(db)


@router.post("/admin/revoke-all", response_model=McpRevokeAllRead, dependencies=_ADMIN)
async def admin_revoke_all(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    revoked = await crud.revoke(db)
    await record_audit(db, user_id=user.id, action="mcp.revoke_all", entity_type="mcp_grant", details={"revoked": revoked})
    return McpRevokeAllRead(revoked=revoked)
