from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_permissions
from app.core.db import get_db
from app.crud.audit import record_audit
from app.models.users import User
from app.schemas.attachment import AttachmentRead
from app.services import attachments as svc
from app.services.reference import user_names

# Files on any entity that registered itself with services/attachments.py.
# Visibility is whatever the owner's loader allows: an entity the caller cannot
# see 404s here exactly as it does on its own endpoints.
router = APIRouter(prefix="/attachments/{entity_type}/{entity_id}", tags=["Attachments"])


def _read(obj, uploaded_by_name: str) -> AttachmentRead:
    return AttachmentRead.model_validate(obj).model_copy(update={"uploaded_by_name": uploaded_by_name})


@router.get("", response_model=list[AttachmentRead])
async def list_attachments(
    entity_type: str,
    entity_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await svc.get_target(entity_type).load(db, current_user, entity_id)
    rows = await svc.list_for_entity(db, entity_type, entity_id)
    names = await user_names(db, [a.uploaded_by for a in rows])
    return [_read(a, names.get(a.uploaded_by, "") if a.uploaded_by else "") for a in rows]


@router.post("", response_model=AttachmentRead, status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    entity_type: str,
    entity_id: UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    target = svc.get_target(entity_type)
    entity = await target.load(db, current_user, entity_id)
    if target.guard_upload:
        await target.guard_upload(db, entity)
    if target.write_permission is not None and target.write_permission not in await get_permissions(db, current_user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Not authorized for this action.")
    obj = await svc.store(db, file, entity_type, entity_id, current_user)
    await record_audit(
        db, user_id=current_user.id, action="attachment.upload", entity_type=entity_type, entity_id=entity_id,
        details={"file_name": obj.file_name},
    )
    return _read(obj, current_user.full_name)


@router.get("/{attachment_id}")
async def download_attachment(
    entity_type: str,
    entity_id: UUID,
    attachment_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await svc.get_target(entity_type).load(db, current_user, entity_id)
    obj = await svc.get_owned(db, entity_type, entity_id, attachment_id)
    return FileResponse(svc.file_path(obj), filename=obj.file_name)


@router.delete("/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_attachment(
    entity_type: str,
    entity_id: UUID,
    attachment_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    target = svc.get_target(entity_type)
    await target.load(db, current_user, entity_id)
    obj = await svc.get_owned(db, entity_type, entity_id, attachment_id)
    if target.guard_delete:
        await target.guard_delete(db, obj)
    # The uploader may remove their own file; attachment.delete_any may remove any.
    if obj.uploaded_by != current_user.id and "attachment.delete_any" not in await get_permissions(db, current_user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the uploader or an attachment administrator can remove this file.")
    await record_audit(
        db, user_id=current_user.id, action="attachment.delete", entity_type=entity_type, entity_id=entity_id,
        details={"file_name": obj.file_name},
    )
    await svc.remove(db, obj)
