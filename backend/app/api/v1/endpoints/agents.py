"""AI agents (docs/AI_AGENTS.md section 10). Every switch is off by default."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    get_current_user,
    get_scope,
    get_signed_in_user,
    pagination_params,
    require_permission,
)
from app.core.config import settings
from app.core.db import get_db
from app.crud import agent_reviews as reviews_crud
from app.crud import agents as crud
from app.crud.audit import diff, record_audit
from app.models.users import User
from app.schemas.agents import (
    AgentsAdminRead,
    AgentsAdminUpdate,
    AppliedIn,
    CaptureIn,
    CaptureRead,
    ChooseIn,
    CommentaryRead,
    ConversationLogRead,
    DismissIn,
    ItemSavedIn,
    ReviewFeedbackIn,
    ReviewRunIn,
    ReviewRunRead,
    ReviewsRead,
)
from app.schemas.common import Page
from app.schemas.enums import AgentConversationStatus, AssistantChannel
from app.services.agents import stats
from app.services.excel import XLSX
from app.services.reference import get_settings, load_config

router = APIRouter(prefix="/agents", tags=["AI agents"])
_ADMIN = [Depends(require_permission("admin.config"))]


# --- capture (web) ----------------------------------------------------------------------------------------------------


def _capture():
    """Imported on use: a server with AGENTS_ENABLED=false never loads the agent framework."""
    from app.services.agents.capture import service

    return service


async def _capture_on(db: AsyncSession = Depends(get_db)) -> None:
    if not settings.agents_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            {"code": "CAPTURE_OFF", "message": "Creating records from text is not available."})
    await _capture().check_switches(db)


_CAPTURE = [Depends(_capture_on), Depends(require_permission("agent.capture"))]


@router.post("/capture", response_model=CaptureRead, dependencies=_CAPTURE)
async def capture(body: CaptureIn, scope: Scope = Depends(get_scope), user: User = Depends(get_current_user),
                  signed_in: User = Depends(get_signed_in_user), db: AsyncSession = Depends(get_db)):
    """Text -> a draft card; with `conversation_id` the text continues that draft. Saves no CRM record."""
    from app.services.agents.runtime import Users

    svc = _capture()
    text, users = svc.check_text(body.text), Users(signed_in.id, user.id)
    svc.check_rate(user.id)
    row = (await svc.load_own(db, user.id, body.conversation_id) if body.conversation_id
           else await svc.start(db, users, AssistantChannel.WEB, context=body.context))
    return svc.read(await svc.handle_message(db, scope, user, users, row, text))


@router.post("/capture/{conversation_id}/confirm", response_model=CaptureRead, dependencies=_CAPTURE)
async def capture_confirm(conversation_id: UUID, scope: Scope = Depends(get_scope), user: User = Depends(get_current_user),
                          db: AsyncSession = Depends(get_db)):
    """Re-validates and saves the whole draft in one transaction. Not saved = the card says why."""
    svc = _capture()
    return svc.read(await svc.confirm(db, scope, user, await svc.load_own(db, user.id, conversation_id)))


@router.post("/capture/{conversation_id}/cancel", response_model=CaptureRead, dependencies=_CAPTURE)
async def capture_cancel(conversation_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    svc = _capture()
    return svc.read(await svc.cancel(db, await svc.load_own(db, user.id, conversation_id)))


@router.post("/capture/{conversation_id}/choose", response_model=CaptureRead, dependencies=_CAPTURE)
async def capture_choose(conversation_id: UUID, body: ChooseIn, scope: Scope = Depends(get_scope),
                         user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """A duplicate / clarification answer, or a value for a missing list field. No model call."""
    svc = _capture()
    row = await svc.load_own(db, user.id, conversation_id)
    return svc.read(await svc.choose(db, scope, user, row, body.item_key, body.field, body.option_id))


@router.get("/drafts", response_model=list[CaptureRead], dependencies=_CAPTURE)
async def drafts(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """My open drafts, from any channel."""
    return [_capture().read(row) for row in await crud.open_drafts(db, user.id)]


@router.get("/drafts/{conversation_id}", response_model=CaptureRead, dependencies=_CAPTURE)
async def draft(conversation_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    svc = _capture()
    return svc.read(await svc.load_own(db, user.id, conversation_id, editable=False))


@router.post("/drafts/{conversation_id}/items/{item_key}/committed", response_model=CaptureRead, dependencies=_CAPTURE)
async def draft_item_saved(conversation_id: UUID, item_key: str, body: ItemSavedIn, scope: Scope = Depends(get_scope),
                           user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """"Complete in CRMpulse": the item was saved through the normal form."""
    svc = _capture()
    row = await svc.load_own(db, user.id, conversation_id)
    return svc.read(await svc.mark_saved(db, scope, user, row, item_key, body.record_id))


# --- weekly review ----------------------------------------------------------------------------------------------------


def _agents_on() -> None:
    if not settings.agents_enabled:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            {"code": "REVIEW_OFF", "message": "The weekly review is not available."})


def _team(scope: Scope = Depends(get_scope)) -> None:
    if not scope.has_reportees:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only people with a team have a team review.")


# The Administration switch stops new runs; past reviews stay readable.
_REVIEW = [Depends(_agents_on), Depends(require_permission("agent.review"))]


@router.get("/reviews", response_model=ReviewsRead, dependencies=_REVIEW)
async def my_reviews(run: str = reviews_crud.LATEST, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """My flagged deals."""
    return await reviews_crud.reviews(db, await load_config(db), user.id, {user.id}, run)


@router.get("/reviews/team", response_model=ReviewsRead, dependencies=[*_REVIEW, Depends(_team)])
async def team_reviews(run: str = reviews_crud.LATEST, owner: UUID | None = None, scope: Scope = Depends(get_scope),
                       db: AsyncSession = Depends(get_db)):
    """The flagged deals of the caller's reporting branch (their own included), read-only."""
    if owner and owner not in scope.people:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Owner not found.")
    return await reviews_crud.reviews(db, await load_config(db), scope.user_id, {owner} if owner else scope.people, run)


@router.get("/commentary", response_model=CommentaryRead | None, dependencies=[*_REVIEW, Depends(_team)])
async def commentary(run: str = reviews_crud.LATEST, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """The caller's own commentary; null when that week has none."""
    return await reviews_crud.commentary(db, user.id, run)


@router.post("/reviews/{review_id}/dismiss", status_code=status.HTTP_204_NO_CONTENT, dependencies=_REVIEW)
async def review_dismiss(review_id: UUID, body: DismissIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await reviews_crud.dismiss(db, await reviews_crud.own(db, user.id, review_id), body.reason)


@router.post("/reviews/{review_id}/feedback", status_code=status.HTTP_204_NO_CONTENT, dependencies=_REVIEW)
async def review_feedback(review_id: UUID, body: ReviewFeedbackIn, user: User = Depends(get_current_user),
                          db: AsyncSession = Depends(get_db)):
    await reviews_crud.set_feedback(db, await reviews_crud.own(db, user.id, review_id), body.feedback)


@router.post("/reviews/{review_id}/applied", status_code=status.HTTP_204_NO_CONTENT, dependencies=_REVIEW)
async def review_applied(review_id: UUID, body: AppliedIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """After the user saved the change in the opportunity's own form. Changes nothing on the deal."""
    await reviews_crud.applied(db, await reviews_crud.own(db, user.id, review_id), body.suggestion)


# --- administration ---------------------------------------------------------------------------------------------------


@router.get("/admin", response_model=AgentsAdminRead, dependencies=_ADMIN)
async def admin_read(db: AsyncSession = Depends(get_db)):
    row = await get_settings(db)
    poll = None
    if settings.agents_enabled and settings.mail_enabled:
        from app.services.channels.email import poller

        poll = poller.last_poll
    return AgentsAdminRead(
        agents_enabled=settings.agents_enabled, provider=settings.agent_provider, model=settings.agent_model,
        mail_enabled=settings.mail_enabled, mailbox=settings.mail_mailbox,
        review_schedule=f"{settings.review_day.capitalize()} {settings.review_hour:02d}:00",
        capture_agent_enabled=row.capture_agent_enabled, review_agent_enabled=row.review_agent_enabled,
        email_channel_enabled=row.email_channel_enabled, last_poll_at=poll.at if poll else None,
        last_poll_error=poll.error if poll else None, stats=await stats.stats(db),
    )


@router.get("/admin/conversations", response_model=Page[ConversationLogRead], dependencies=_ADMIN)
async def admin_conversations(status_: AgentConversationStatus | None = Query(default=None, alias="status"),
                              channel: AssistantChannel | None = None, user_id: UUID | None = None,
                              page: PaginationParams = Depends(pagination_params), db: AsyncSession = Depends(get_db)):
    return await stats.conversations(db, skip=page.skip, limit=page.limit, status=status_, channel=channel, user_id=user_id)


@router.get("/admin/pilot-export", dependencies=_ADMIN)
async def admin_pilot_export(db: AsyncSession = Depends(get_db)):
    """Per person and week, for the pilot report (docs/AI_AGENTS.md section 14)."""
    return Response(await stats.pilot_export(db), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="ai-agents-pilot.xlsx"'})


@router.post("/admin/review/run", response_model=ReviewRunRead, status_code=status.HTTP_202_ACCEPTED, dependencies=_ADMIN)
async def admin_review_run(body: ReviewRunIn, background: BackgroundTasks, user: User = Depends(get_signed_in_user),
                           db: AsyncSession = Depends(get_db)):
    """Run now, for everyone or one person. Runs after the response; the status is in GET /admin."""
    _agents_on()
    from app.services.agents.review import job

    if not await job.is_on(db):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "REVIEW_OFF", "message": "Switch the weekly review on first."})
    run = await job.start(db, body.owner_id)
    await record_audit(db, user_id=user.id, action="agents.review_run", entity_type="agent_review_run", entity_id=run.id,
                       details={"owner_id": str(body.owner_id)} if body.owner_id else None)
    background.add_task(job.execute, run.id)
    return ReviewRunRead.model_validate(run)


@router.put("/admin", response_model=AgentsAdminRead, dependencies=_ADMIN)
async def admin_update(body: AgentsAdminUpdate, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    row = await get_settings(db)
    changes = diff(row, body.model_dump(exclude_none=True))
    if changes:
        for name, (_, new) in changes.items():
            setattr(row, name, new)
        row.updated_at = datetime.now(UTC)
        await db.flush()
        await record_audit(db, user_id=user.id, action="agents.toggle", entity_type="settings", entity_id=row.id,
                           details={"changes": changes})
    return await admin_read(db)
