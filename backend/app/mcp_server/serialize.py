"""Answers -> MCP tool results (docs/MCP_SERVER.md 8.1): structured data, plus text for clients that only read text. An
Ask CRMpulse answer is reduced to its data: no theme tokens, no in-app links except the one absolute link."""

import json
from dataclasses import dataclass
from typing import Any

from mcp.types import CallToolResult, TextContent

from app.core.config import settings
from app.schemas import assistant as S
from app.schemas.enums import AssistantStatus
from app.services.assistant.answer import Parts
from app.services.reference import REPORTING_CURRENCY


@dataclass
class Reply:
    """One tool call's outcome. Only `failed` is an MCP error; the others are results Claude can act on."""

    status: AssistantStatus
    text: str
    data: dict[str, Any] | None = None
    error_code: str | None = None

    def result(self) -> CallToolResult:
        data = {**(self.data if self.data is not None else {"message": self.text}), "status": self.status.value}
        return CallToolResult(content=[TextContent(type="text", text=self.text)], structuredContent=data,
                              isError=self.status == AssistantStatus.FAILED)


def failed(code: str, message: str) -> Reply:
    return Reply(AssistantStatus.FAILED, message, error_code=code)


def record_reply(data: dict[str, Any]) -> Reply:
    """Record tools: the text is the same data as JSON (the MCP convention for structured results)."""
    return Reply(AssistantStatus.ANSWERED, json.dumps(data, ensure_ascii=False, default=str), data)


def _number(value: Any, fmt: str) -> str:
    if value is None:
        return "N/A"
    if isinstance(value, str):
        return value
    return {"money": f"{REPORTING_CURRENCY} {value:,.0f}", "count": f"{value:,.0f}", "percent": f"{value:g}%",
            "days": f"{value:g} days"}.get(fmt, str(value))


def _cell(value: Any, fmt: str) -> str:
    """One markdown table cell: CRM text can't break out of it."""
    return " ".join(_number(value, fmt).split()).replace("|", "\\|")


def _table_markdown(table: S.AnswerTable) -> str:
    head = [f"| {' | '.join(_cell(c.label, 'text') for c in table.columns)} |", f"|{' --- |' * len(table.columns)}"]
    body = [f"| {' | '.join(_cell(row.get(c.key), c.format) for c in table.columns)} |" for row in table.rows]
    more = [f"Showing {len(table.rows)} of {table.total_rows}."] if table.total_rows > len(table.rows) else []
    return "\n".join([f"{table.title}:", "", *head, *body, *more])


def answer_reply(parts: Parts) -> Reply:
    table = parts.table
    link = f"{settings.mcp_base_url}{parts.link.href}" if parts.link else None
    data = {
        "title": parts.title, "summary": parts.summary, "note": parts.message,
        "reporting_currency": REPORTING_CURRENCY,
        "filters": [{"label": f.label, "value": f.value} for f in parts.filters],
        "tiles": [{"label": t.label, "value": t.value, "format": t.format, "detail": t.sub} for t in parts.tiles],
        "charts": [{"title": c.title, "unit": c.unit, "series": {s.key: s.label for s in c.series},
                    "points": [{"label": p.label, **p.values} for p in c.points]} for c in parts.charts],
        # Only the columns: rows also carry in-app links and ids for the screens.
        "table": {"title": table.title, "columns": [c.model_dump() for c in table.columns],
                  "rows": [{c.key: row.get(c.key) for c in table.columns} for row in table.rows],
                  "total_rows": table.total_rows} if table else None,
        "link": link,
    }
    text = [f"**{parts.title}**", parts.summary]
    if parts.message:
        text.append(parts.message)
    text.append("Filters: " + "; ".join(f"{f.label}: {f.value}" for f in parts.filters)) if parts.filters else None
    if parts.tiles:
        text.append("Figures: " + "; ".join(
            f"{t.label}: {_number(t.value, t.format)}{f' ({t.sub})' if t.sub else ''}" for t in parts.tiles))
    if table and table.rows:
        text.append(_table_markdown(table))
    if link:
        text.append(f"Open in CRMpulse: {link}")
    return Reply(AssistantStatus.ANSWERED, "\n\n".join(text), data)


def clarify_reply(tool: str, clarify: S.Clarify) -> Reply:
    """A name matched several records (or none): Claude picks or asks the user, then calls again."""
    # An account's id is worth showing: two accounts can share a name, and get_account takes the id.
    accounts = clarify.param == "account"
    options = [{"name": o.label, "detail": o.sub, **({"id": o.id} if accounts else {})} for o in clarify.options]
    text = [clarify.prompt]
    if options:
        text += [f"- {o['name']}" + (f" ({o['detail']})" if o["detail"] else "") + (f" [id {o['id']}]" if accounts else "")
                 for o in options]
        text.append(f"Ask the user which one they mean if it isn't clear, then call {tool} again with the chosen name."
                    + (" If two accounts share the name, use get_account with the id." if accounts else ""))
    return Reply(AssistantStatus.CLARIFY, "\n".join(text), {"parameter": clarify.param, "prompt": clarify.prompt, "options": options})


def no_data_reply(message: str, filters: list[S.AnswerFilter]) -> Reply:
    return Reply(AssistantStatus.NO_DATA, message, {
        "message": message, "filters": [{"label": f.label, "value": f.value} for f in filters]})
