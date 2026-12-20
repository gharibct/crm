"""Emails as HTML with inline styles (mail clients drop style sheets). Everything that came from a record, a person or the
model is escaped. Colours follow the app's theme (frontend theme.css)."""

from dataclasses import dataclass, field
from datetime import date, datetime
from html import escape
from typing import Any

from app.core.config import settings
from app.schemas.assistant import AnswerTable, AssistantAnswer
from app.schemas.enums import AssistantStatus
from app.services.assistant.answer import compact
from app.services.channels.email.charts import INK, LINE, MUTED, chart_png
from app.services.channels.email.graph import Attachment
from app.services.excel import XLSX, workbook_bytes

TABLE_ROWS = 10  # more than this: the first ten in the email, all of them as Excel (decision D8)
LINK = "#0042b7"
_CELL = f"padding:6px 10px;border-bottom:1px solid {LINE};vertical-align:top"


@dataclass
class Email:
    html: str
    attachments: list[Attachment] = field(default_factory=list)


def url(path: str) -> str:
    return settings.frontend_base_url.rstrip("/") + path


def anchor(path: str, label: str) -> str:
    return f'<a href="{escape(url(path), quote=True)}" style="color:{LINK}">{escape(label)}</a>'


def para(text: str, *, muted: bool = False) -> str:
    body = escape(text).replace("\n", "<br>")
    return f'<p style="margin:0 0 12px;color:{MUTED if muted else INK}">{body}</p>'


def page(*parts: str) -> str:
    body = "".join(p for p in parts if p)
    return (f'<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.45;color:{INK};max-width:680px">{body}'
            f'<p style="margin:20px 0 0;font-size:12px;color:{MUTED}">CRMpulse assistant. Answers contain only what you can see in '
            "CRMpulse; don't forward them to people who shouldn't see the figures.</p></div>")


def grid(headers: list[str], rows: list[list[str]], right: set[int] | None = None) -> str:
    """`rows` are HTML already."""
    def cells(tag: str, values: list[str], style: str) -> str:
        return "".join(f'<{tag} style="{style};text-align:{"right" if right and i in right else "left"}">{v}</{tag}>'
                       for i, v in enumerate(values))
    head = f'<tr>{cells("th", [escape(h) for h in headers], f"{_CELL};color:{MUTED};font-weight:600")}</tr>' if headers else ""
    return (f'<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 14px;font-size:13px">{head}'
            + "".join(f"<tr>{cells('td', r, _CELL)}</tr>" for r in rows) + "</table>")


def show(value: Any, fmt: str) -> str:
    if value is None or value == "":
        return "–"
    if isinstance(value, int | float) and not isinstance(value, bool):
        return (compact(value) if fmt == "money" else f"{value:.0f}%" if fmt == "percent" else f"{value:,.0f} days" if fmt == "days"
                else f"{value:,.0f}" if fmt == "count" else str(value))
    if fmt == "date":
        try:
            day = value if isinstance(value, date) else datetime.fromisoformat(str(value))
            return f"{day.day} {day:%b %Y}"
        except ValueError:
            pass
    return str(value)


def simple(text: str, *more: str) -> Email:
    return Email(page(para(text), *more))


def _excel(table: AnswerTable) -> Attachment:
    money = {i for i, c in enumerate(table.columns) if c.format == "money"}
    content = workbook_bytes(table.title, [c.label for c in table.columns], [[r.get(c.key) for c in table.columns] for r in table.rows],
                             money_columns=money)
    return Attachment("crmpulse-answer.xlsx", XLSX, content)


def answer(a: AssistantAnswer) -> Email:
    """The same answer the web shows (docs/AI_ASSISTANT.md section 14)."""
    if a.status == AssistantStatus.CLARIFY and a.clarify:
        options = [[f"{n}.", escape(o.label) + (f' <span style="color:{MUTED}">{escape(o.sub)}</span>' if o.sub else "")]
                   for n, o in enumerate(a.clarify.options, start=1)]
        return simple(a.clarify.prompt, grid([], options) if options else "",
                      para("Reply with the number." if options else "Ask again with the full name.", muted=True))
    if a.status != AssistantStatus.ANSWERED:
        examples = "".join(f"<li>{escape(e)}</li>" for e in a.examples)
        return simple(a.message or "I have no answer to that.", f"<ul>{examples}</ul>" if examples else "")
    attachments: list[Attachment] = []
    parts = [para(a.summary or a.title or "")]
    if a.message:
        parts.append(para(a.message, muted=True))
    if a.filters:
        parts.append(para("Understood as: " + " · ".join(f"{f.label}: {f.value}" for f in a.filters), muted=True))
    if a.tiles:
        parts.append(grid([], [[escape(t.label), f"<b>{escape(show(t.value, t.format))}</b>", escape(t.sub or "")] for t in a.tiles], {1}))
    for n, chart in enumerate(a.charts[:2]):
        if chart.points:
            attachments.append(Attachment(f"chart-{n + 1}.png", "image/png", chart_png(chart), content_id=f"chart{n + 1}"))
            parts.append(f'<p style="margin:0 0 14px"><img src="cid:chart{n + 1}" width="600" alt="{escape(chart.title, quote=True)}" '
                         'style="max-width:100%;height:auto"></p>')
    if a.table and a.table.rows:
        t = a.table
        rows = []
        for r in t.rows[:TABLE_ROWS]:
            cells = [escape(show(r.get(c.key), c.format)) for c in t.columns]
            if t.row_href_key and (href := r.get(t.row_href_key)):
                cells[0] = anchor(str(href), show(r.get(t.columns[0].key), t.columns[0].format))
            rows.append(cells)
        parts += [f'<p style="margin:0 0 6px"><b>{escape(t.title)}</b></p>',
                  grid([c.label for c in t.columns], rows, {i for i, c in enumerate(t.columns) if c.format in ("money", "count", "percent")})]
        if len(t.rows) > TABLE_ROWS:
            attachments.append(_excel(t))
            parts.append(para(f"The first {TABLE_ROWS} of {len(t.rows)} rows; all of them are in the attached Excel file.", muted=True))
        if t.total_rows > len(t.rows):
            parts.append(para(f"{t.total_rows} rows in all: open it in CRMpulse to see the rest.", muted=True))
    if a.link:
        parts.append(f"<p>{anchor(a.link.href, a.link.label)}</p>")
    return Email(page(*parts), attachments)
