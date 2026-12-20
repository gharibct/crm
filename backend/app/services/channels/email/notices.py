"""Emails the assistant starts itself: an account was reviewed, a draft is about to expire, the weekly review. Each is
an in-app notification first; `data.email` = "pending" asks for the email, which is then sent at most once."""

import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from html import escape
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import build_scope
from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.crud import agent_reviews
from app.models.agents import AgentConversation, MailMessage
from app.models.notification import Notification
from app.models.users import User
from app.schemas.agents import DealReviewRead
from app.schemas.enums import AgentConversationStatus as Status
from app.schemas.enums import AssistantChannel
from app.services.agents.capture import replies
from app.services.agents.capture import service as capture
from app.services.agents.review import deliver
from app.services.assistant.answer import money
from app.services.channels.email.graph import GraphClient, GraphError
from app.services.channels.email.render import Email, anchor, grid, page, para
from app.services.reference import load_config

log = logging.getLogger(__name__)

DIGEST_DEALS = 10
MAX_AGE = timedelta(days=2)  # after a pause, old news stays in the app only
Renderer = Callable[[AsyncSession, Notification], Awaitable[Email | None]]


async def _conversation(db: AsyncSession, note: Notification) -> Email | None:
    row = await db.get(AgentConversation, note.entity_id)
    if row is None:
        return None
    intro = para(f"{note.title}. {note.body or ''}".strip())
    if row.status in (Status.CANCELLED.value, Status.EXPIRED.value):
        return Email(page(intro))
    if row.channel != AssistantChannel.EMAIL.value:  # an answer to this email would not find its draft
        return Email(page(intro, f"<p>{anchor(note.link or '/assistant', 'Open the draft in CRMpulse')}</p>"))
    return Email(page(intro) + replies.capture_html(capture.read(row)))


def _deal(r: DealReviewRead, *, owner: bool) -> list[str]:
    d = r.deal
    who = f"{d.account_name} · {r.owner_name}" if owner else d.account_name
    why = "".join(f"<li>{escape(x.text)}</li>" for x in r.reasons)
    ideas = "" if owner else "".join(f"<li>{escape(_KINDS[s.kind])}: {escape(s.proposal)}. {escape(s.why)}</li>" for s in r.suggestions)
    return [f"{anchor(f'/opportunities/{d.id}', d.code)}<br>{escape(d.name)}<br>{escape(who)}", f"<b>{r.risk.capitalize()}</b>",
            escape(money(d.value_usd)), f"<ul style='margin:0;padding-left:16px'>{why}</ul>"
            + (f"<p style='margin:8px 0 2px'>Suggested</p><ul style='margin:0;padding-left:16px'>{ideas}</ul>" if ideas else "")]


_KINDS = {"close_date": "Close date", "probability": "Probability", "stage": "Stage", "next_step": "Next step",
          "follow_up": "Follow up on", "other": "Other"}


def _deals(items: list[DealReviewRead], *, owner: bool) -> str:
    return grid(["Deal", "Risk", "Value", "Why"], [_deal(r, owner=owner) for r in items[:DIGEST_DEALS]], {2}) + (
        para(f"The first {DIGEST_DEALS} of {len(items)} deals.", muted=True) if len(items) > DIGEST_DEALS else "")


async def _owner_digest(db: AsyncSession, note: Notification) -> Email | None:
    found = await agent_reviews.reviews(db, await load_config(db), note.recipient_id, {note.recipient_id}, str(note.entity_id))
    if not found.items:
        return None
    return Email(page(para(f"{note.title}."), _deals(found.items, owner=False),
                      f"<p>{anchor(note.link or deliver.PAGE, 'Open the weekly review')}</p>"))


async def _manager_digest(db: AsyncSession, note: Notification) -> Email | None:
    text = await agent_reviews.commentary(db, note.recipient_id, str(note.entity_id))
    if text is None:
        return None
    scope = await build_scope(db, await db.get(User, note.recipient_id))
    team = await agent_reviews.reviews(db, await load_config(db), note.recipient_id, scope.people, str(note.entity_id))
    sections = "".join(f'<p style="margin:0 0 2px"><b>{escape(s.title)}</b></p>{para(s.text)}' for s in text.sections)
    return Email(page(para(text.headline), sections, _deals(team.items, owner=True) if team.items else "",
                      f"<p>{anchor(note.link or deliver.PAGE, 'Open the weekly review')}</p>"))


RENDERERS: dict[str, Renderer] = {
    "capture_account_reviewed": _conversation, "capture_expiring": _conversation, deliver.OWNER: _owner_digest,
    deliver.MANAGER: _manager_digest,
}


async def send_pending(graph: GraphClient) -> int:
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(select(Notification.id, Notification.data).where(
            Notification.type.in_(RENDERERS), Notification.created_at > datetime.now(UTC) - MAX_AGE)
            .order_by(Notification.created_at))).tuples().all()
    sent = 0
    for note_id in [i for i, data in rows if (data or {}).get("email") == "pending"]:
        sent += await _send_one(graph, note_id)
    return sent


async def _send_one(graph: GraphClient, note_id: UUID) -> bool:
    async with AsyncSessionLocal() as db:
        note = await db.get(Notification, note_id)
        user = await db.get(User, note.recipient_id)
        allowed = user is not None and user.is_active and user.email.lower().rpartition("@")[2] in settings.mail_domain_list
        email = await RENDERERS[note.type](db, note) if allowed else None
        # Marked before it is sent: a failed send is logged, a second copy is not possible.
        note.data = {**note.data, "email": "sent" if email else "skipped"}
        thread = await _thread(db, note) if email else None
        to, title = user.email if user else "", note.title
        await db.commit()
    if email is None:
        return False
    try:
        original = await graph.find(thread) if thread else None
        if original:
            await graph.reply(original, to, email.html, email.attachments)
        else:
            await graph.send(to, f"CRMpulse: {title}", email.html, email.attachments)
    except GraphError as exc:
        log.warning("notice email not sent: %s", exc)
        return False
    return True


async def _thread(db: AsyncSession, note: Notification) -> str | None:
    """The last message of the draft's email thread, so that a CONFIRM to this notice reaches the draft."""
    row = await db.get(AgentConversation, note.entity_id) if note.entity_type == "agent_conversation" else None
    if row is None or row.channel != AssistantChannel.EMAIL.value or not row.thread_key:
        return None
    return await db.scalar(select(MailMessage.internet_message_id).where(MailMessage.conversation_key == row.thread_key)
                           .order_by(MailMessage.received_at.desc()).limit(1))
