"""Audit & History viewer: the change log (previous / new values, user, timestamp)
of one record. Access follows the record's own visibility: the entity loaders
registered for attachments are the access check, so an out-of-scope id 404s."""

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_role
from app.core.db import get_db
from app.models.audit import UserActivityLog
from app.models.users import User
from app.schemas.enums import RoleCode
from app.services import attachments as attachment_svc
from app.services.reference import user_names

router = APIRouter(prefix="/history", tags=["Audit & History"])

# Master-data entity types without a per-record loader: readable by Administrators.
_ADMIN_TYPES = {"geography", "region", "sales_team", "classification", "classification_value", "sub_stage", "lookup",
                "currency", "financial_year", "settings", "user"}


class HistoryEntry(BaseModel):
    id: UUID
    action: str
    user_name: str
    created_at: str
    changes: dict[str, list] = {}
    details: dict = {}


async def _entries(db: AsyncSession, entity_type: str, entity_id: UUID) -> list[HistoryEntry]:
    rows = list((await db.execute(
        select(UserActivityLog).where(UserActivityLog.entity_type == entity_type, UserActivityLog.entity_id == entity_id)
        .order_by(UserActivityLog.created_at.desc())
    )).scalars())
    names = await user_names(db, [r.user_id for r in rows])
    out = []
    for r in rows:
        details = dict(r.details or {})
        changes = details.pop("changes", {}) or {}
        out.append(HistoryEntry(
            id=r.id, action=r.action, user_name=names.get(r.user_id, "") if r.user_id else "System",
            created_at=r.created_at.isoformat(), changes={k: v for k, v in changes.items() if isinstance(v, list)},
            details={**details, **{k: v for k, v in changes.items() if not isinstance(v, list)}},
        ))
    return out


@router.get("/admin/{entity_type}/{entity_id}", response_model=list[HistoryEntry], dependencies=[Depends(require_role(RoleCode.ADMIN))])
async def master_data_history(entity_type: str, entity_id: UUID, db: AsyncSession = Depends(get_db)):
    if entity_type not in _ADMIN_TYPES:
        return []
    return await _entries(db, entity_type, entity_id)


@router.get("/{entity_type}/{entity_id}", response_model=list[HistoryEntry])
async def record_history(
    entity_type: str, entity_id: UUID, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    target = attachment_svc.get_target(entity_type)  # 404 for unknown types
    await target.load(db, current_user, entity_id)  # 404 when out of scope
    return await _entries(db, entity_type, entity_id)
