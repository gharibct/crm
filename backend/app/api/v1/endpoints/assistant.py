"""Ask CRMpulse (docs/AI_ASSISTANT.md 8.7). Guards run as route dependencies, so they answer before the body is
validated: switches (503) -> permission (403) -> rate limit (429). Every question outcome is a 200 answer."""

from datetime import UTC, date, datetime, time, timedelta
from urllib.parse import urlparse
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    get_current_user,
    get_permissions,
    get_scope,
    get_signed_in_user,
    pagination_params,
    require_permission,
)
from app.core.config import settings
from app.core.db import get_db
from app.crud import assistant as crud
from app.crud.audit import record_audit
from app.models.users import User
from app.schemas.assistant import (
    AdminAssistantRead,
    AdminAssistantUpdate,
    AdminTestRead,
    AskIn,
    AssistantAnswer,
    AssistantStatusRead,
    FeedbackIn,
    HistoryItem,
    QueryLogRead,
    RouteIn,
    RunIn,
)
from app.schemas.common import Page
from app.schemas.enums import AssistantChannel, AssistantQuestionType, AssistantStatus, Intent
from app.services.assistant import engine
from app.services.assistant.llm.anthropic import DEFAULT_BASE_URL as ANTHROPIC_URL
from app.services.assistant.llm.base import AssistantError
from app.services.assistant.llm.factory import output_mode
from app.services.reference import REPORTING_CURRENCY, get_settings

router = APIRouter(prefix="/assistant", tags=["Ask CRMpulse"])


async def _switches(db: AsyncSession = Depends(get_db)) -> None:
    await engine.check_switches(db)


async def _rate(user: User = Depends(get_current_user)) -> None:
    engine.check_rate(user.id)


_ASK = [Depends(_switches), Depends(require_permission("assistant.ask")), Depends(_rate)]
_ADMIN = [Depends(require_permission("admin.config"))]


@router.get("/status", response_model=AssistantStatusRead)
async def assistant_status(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Signed in only (no permission), so the UI can decide whether to offer the assistant at all."""
    return await engine.status_of(db, await get_permissions(db, user))


@router.post("/ask", response_model=AssistantAnswer, dependencies=_ASK)
async def ask(body: AskIn, scope: Scope = Depends(get_scope), user: User = Depends(get_current_user),
              signed_in: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    if settings.agents_enabled and scope.can("agent.capture"):
        if draft := await _captured(db, scope, user, signed_in, body.question):
            return draft
    return await engine.ask(db, scope, signed_in, user, body.question, body.channel)


async def _captured(db: AsyncSession, scope: Scope, user: User, signed_in: User, text: str) -> AssistantAnswer | None:
    """The same box takes "log a call with ABC Bank": intake decides, and a capture request becomes a draft."""
    from app.services.agents import intake
    from app.services.agents.capture import service as capture
    from app.services.agents.runtime import Users

    if not text.strip() or not await capture.is_on(db):
        return None
    users = Users(signed_in.id, user.id)
    text = capture.check_text(text)
    try:
        if await intake.classify(db, users, text) != Intent.CAPTURE:
            return None
    except AssistantError:
        return None  # no model: asking the question reports it
    capture.check_rate(user.id)
    row = await capture.start(db, users, AssistantChannel.WEB)
    await capture.handle_message(db, scope, user, users, row, text)
    return AssistantAnswer(query_id=row.id, status=AssistantStatus.CAPTURE, question=text, question_type=None, title=None,
                           summary=None, capture=capture.read(row), reporting_currency=REPORTING_CURRENCY,
                           generated_at=datetime.now(UTC))


@router.post("/run", response_model=AssistantAnswer, dependencies=_ASK)
async def run(body: RunIn, scope: Scope = Depends(get_scope), user: User = Depends(get_current_user),
              signed_in: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    return await engine.run(db, scope, signed_in, user, body)


@router.get("/history", response_model=list[HistoryItem], dependencies=[Depends(require_permission("assistant.ask"))])
async def history(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """The caller's last questions, each with the route it was answered with (re-run through /run, no LLM call)."""
    out = []
    for row in await crud.history(db, user.id):
        route = None
        if row.question_type and row.status != AssistantStatus.FAILED.value:
            route = RouteIn(type=AssistantQuestionType(row.question_type), params=row.params or {})
        choices = (row.resolved or {}).get("choices") or {}
        out.append(HistoryItem(id=row.id, question=row.question, question_type=row.question_type,
                               status=AssistantStatus(row.status), created_at=row.created_at, route=route,
                               choices=choices))
    return out


@router.post("/queries/{query_id}/feedback", status_code=status.HTTP_204_NO_CONTENT,
             dependencies=[Depends(require_permission("assistant.ask"))])
async def feedback(query_id: UUID, body: FeedbackIn, user: User = Depends(get_current_user),
                   db: AsyncSession = Depends(get_db)):
    row = await crud.own_query(db, user.id, query_id)
    if row is None:  # someone else's question: not found, like any out-of-scope id
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Question not found.")
    row.feedback, row.feedback_note = body.feedback.value, (body.note or "").strip() or None
    row.updated_at = datetime.now(UTC)
    await db.flush()


# --- Administration -> AI assistant ---------------------------------------------------------------------------------

def _base_url_host() -> str:
    url = settings.ai_base_url
    if settings.ai_provider == "anthropic" and "anthropic" not in url:
        url = ANTHROPIC_URL
    parsed = urlparse(url)
    return f"{parsed.hostname}:{parsed.port}" if parsed.port else (parsed.hostname or "")


@router.get("/admin", response_model=AdminAssistantRead, dependencies=_ADMIN)
async def admin_read(db: AsyncSession = Depends(get_db)):
    """Server configuration from .env (never the API key), the switch, health and the last 7 days' usage."""
    if settings.ai_enabled:
        checked = await engine.health()
        healthy, detail = checked.ok, checked.detail
    else:
        healthy, detail = False, "AI_ENABLED is false in the server configuration."
    return AdminAssistantRead(
        ai_enabled=settings.ai_enabled, provider=settings.ai_provider, model=settings.ai_model,
        base_url_host=_base_url_host() if settings.ai_provider != "stub" else "",
        output_mode=output_mode(), assistant_enabled=(await get_settings(db)).assistant_enabled,
        healthy=healthy, health_detail=detail, stats_7d=await crud.stats(db),
    )


@router.put("/admin", response_model=AdminAssistantRead, dependencies=_ADMIN)
async def admin_update(body: AdminAssistantUpdate, user: User = Depends(get_current_user),
                       db: AsyncSession = Depends(get_db)):
    row = await get_settings(db)
    if row.assistant_enabled != body.assistant_enabled:
        previous = row.assistant_enabled
        row.assistant_enabled = body.assistant_enabled
        row.updated_at = datetime.now(UTC)
        await db.flush()
        await record_audit(db, user_id=user.id, action="assistant.toggle", entity_type="settings", entity_id=row.id,
                           details={"changes": {"assistant_enabled": {"from": previous, "to": body.assistant_enabled}}})
    return await admin_read(db)


@router.post("/admin/test", response_model=AdminTestRead, dependencies=_ADMIN)
async def admin_test(scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Health plus one fixed routing question: shows the route and the time taken, never any data."""
    if not settings.ai_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            {"code": "ASSISTANT_UNAVAILABLE", "message": "AI_ENABLED is false in the server configuration."})
    return await engine.test_route(db, scope)


@router.get("/admin/queries", response_model=Page[QueryLogRead], dependencies=_ADMIN)
async def admin_queries(
    page: PaginationParams = Depends(pagination_params),
    status_: AssistantStatus | None = Query(default=None, alias="status"),
    question_type: AssistantQuestionType | None = Query(default=None),
    channel: AssistantChannel | None = Query(default=None),
    user_id: UUID | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None, description="Inclusive."),
    db: AsyncSession = Depends(get_db),
):
    return await crud.list_queries(
        db, skip=page.skip, limit=page.limit, status=status_.value if status_ else None,
        question_type=question_type.value if question_type else None,
        channel=channel.value if channel else None, user_id=user_id,
        date_from=datetime.combine(date_from, time.min, UTC) if date_from else None,
        date_to=datetime.combine(date_to + timedelta(days=1), time.min, UTC) if date_to else None,
    )
