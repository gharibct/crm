"""What an agent run works with. Scope and permissions are always the acting user's."""

from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.models.users import User
from app.schemas.enums import AssistantChannel
from app.services.agents.capture.draft import Draft
from app.services.reference import ConfigSnapshot


@dataclass
class AgentDeps:
    db: AsyncSession
    cfg: ConfigSnapshot
    scope: Scope
    user: User  # the acting user
    channel: AssistantChannel
    draft: Draft
    today: date
    sent_at: datetime  # when the message was written: the default activity date
