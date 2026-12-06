from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from uuid import UUID

import jwt

from app.core.config import settings

# Rename per app so two apps on one host (cookies ignore ports) don't clash.
SESSION_COOKIE_NAME = "app_session"
_ALGORITHM = "HS256"


@dataclass(frozen=True)
class SessionClaims:
    user_id: UUID  # who signed in
    acting_as: UUID | None = None  # "Work as" (testing / support): the user the signed-in administrator acts as


def create_session_token(user_id: UUID, acting_as: UUID | None = None) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": now + timedelta(minutes=settings.session_ttl_minutes),
    }
    if acting_as is not None:
        payload["act"] = str(acting_as)
    return jwt.encode(payload, settings.session_secret, algorithm=_ALGORITHM)


def decode_session_token(token: str) -> SessionClaims | None:
    try:
        payload = jwt.decode(token, settings.session_secret, algorithms=[_ALGORITHM])
        act = payload.get("act")
        return SessionClaims(user_id=UUID(payload["sub"]), acting_as=UUID(act) if act else None)
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
