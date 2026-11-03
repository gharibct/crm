from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class AttachmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    entity_type: str
    entity_id: UUID
    file_name: str
    file_size: int
    uploaded_by: UUID | None = None
    uploaded_by_name: str = ""  # display only; filled by the endpoint
    created_at: datetime
