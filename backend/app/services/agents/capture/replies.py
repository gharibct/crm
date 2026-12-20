"""A capture conversation as an email: what will be saved, what is open, and how to answer. The structured part is this
template, never the model's prose (docs/AI_AGENTS.md 6.2). The web draws the same CaptureRead as a card."""

from html import escape
from urllib.parse import quote

from app.schemas.agents import CaptureRead, DraftItemRead
from app.schemas.enums import AgentConversationStatus as Status
from app.schemas.enums import DraftEntity as E
from app.schemas.enums import DraftItemStatus
from app.services.channels.email.render import MUTED, anchor, grid, page, para

LABELS = {E.ACCOUNT: "New account", E.CONTACT: "New contact", E.LEAD: "New lead", E.OPPORTUNITY: "New opportunity",
          E.ACTIVITY: "Activity", E.TASK: "Task", E.LEAD_UPDATE: "Lead change", E.OPPORTUNITY_UPDATE: "Opportunity change",
          E.LEAD_STAGE: "Lead stage change", E.OPPORTUNITY_STAGE: "Opportunity stage change"}
ATTACHMENTS = "Attachments are not read yet: put what matters in the text, and add files to the record in CRMpulse."
MAX_OPTIONS = 12


def record_path(entity: E, record_id: str, code: str) -> str:
    match entity:
        case E.ACCOUNT:
            return f"/accounts/{record_id}"
        case E.CONTACT:
            return f"/contacts/{record_id}"
        case E.LEAD | E.LEAD_UPDATE | E.LEAD_STAGE:
            return f"/leads/{record_id}"
        case E.TASK:
            return f"/tasks?open={record_id}"
        case E.ACTIVITY:
            return f"/activities?search={quote(code)}&period=all&who=all"
        case _:
            return f"/opportunities/{record_id}"


def _options(labels: list[str]) -> str:
    more = f", ... ({len(labels)} in all)" if len(labels) > MAX_OPTIONS else ""
    return ", ".join(labels[:MAX_OPTIONS]) + more


def _item(item: DraftItemRead, closed: bool) -> str:
    head = f'<p style="margin:14px 0 6px"><span style="color:{MUTED}">{LABELS[item.entity]}:</span> <b>{escape(item.title)}</b>'
    if item.record:
        verb = "already there" if item.record.action == "existing" else "saved"
        waiting = ", waiting for approval" if item.record.pending else ""
        link = anchor(record_path(item.entity, item.record.id, item.record.code), item.record.code)
        return f"{head} · {link} {verb}{waiting}</p>"
    after = " (created after the new account is approved)" if item.status == DraftItemStatus.AFTER_APPROVAL else ""
    rows = [[escape(r.label), (f'<s style="color:{MUTED}">{escape(r.before)}</s> ' if r.before is not None else "") + escape(r.value)
             + (f' <span style="color:{MUTED}">(default)</span>' if r.default else "")] for r in item.rows]
    out = f"{head}{after}</p>{grid([], rows)}"
    if closed:
        return out
    needed = [f"<li>{escape(m.label)}" + (f': <span style="color:{MUTED}">{escape(_options([o.label for o in m.options]))}</span>'
                                         if m.options else "") + "</li>" for m in item.missing]
    if needed:
        out += f'<p style="margin:0 0 4px"><b>Still needed</b></p><ul style="margin:0 0 12px">{"".join(needed)}</ul>'
    for q in item.questions:
        options = "".join(f"<li>{escape(o.label)}" + (f' <span style="color:{MUTED}">{escape(o.sub)}</span>' if o.sub else "") + "</li>"
                          for o in q.options)
        out += f'<p style="margin:0 0 4px"><b>{escape(q.prompt)}</b></p><ul style="margin:0 0 12px">{options}</ul>'
    return out + "".join(para(t) for t in [*item.problems, *item.warnings])


def capture_html(card: CaptureRead, *, attachments: bool = False) -> str:
    match card.status:
        case Status.COMMITTED:
            ask = "Saved in CRMpulse."
        case Status.CANCELLED:
            return page(para("The draft was cancelled. Nothing more will be saved."))
        case Status.EXPIRED | Status.FAILED:
            ask = "This draft is closed. Send a new email to start again."
        case Status.WAITING_ACCOUNT_APPROVAL:
            ask = "The rest is kept until the new account is approved. I will write to you then."
        case Status.AWAITING_CONFIRMATION:
            ask = "Reply CONFIRM to save, CANCEL to discard, or tell me what to change."
        case _:
            ask = "Reply with what is missing or what to change, or CANCEL to discard." if card.can_reply else "Complete it in CRMpulse."
    closed = card.status not in (Status.ACTIVE, Status.AWAITING_USER, Status.AWAITING_CONFIRMATION, Status.WAITING_ACCOUNT_APPROVAL)
    draft = "" if closed else f"<p>{anchor(f'/assistant?draft={card.id}', 'Open the draft in CRMpulse')}</p>"
    return page(para(card.message) if card.message else "", *(_item(i, closed) for i in card.items), f"<p><b>{escape(ask)}</b></p>",
                para(ATTACHMENTS, muted=True) if attachments else "", draft)
