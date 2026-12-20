"""The connector's tools and the one path every call takes (docs/MCP_SERVER.md sections 8 and 8.1): rate limit -> scope of
the signed-in person -> screen permission -> validate -> run -> log. The question tools run the Ask CRMpulse handlers
(services/assistant/engine.execute), so their figures are the assistant's; the record tools are services/mcp_records.py.

Descriptions are what Claude picks a tool from: written for a salesperson's questions, with defaults and units."""

import json
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from mcp.types import CallToolResult, Tool, ToolAnnotations
from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import build_scope
from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.crud import assistant as crud
from app.mcp_server.serialize import Reply, answer_reply, clarify_reply, failed, no_data_reply, record_reply
from app.models.assistant import AssistantQuery
from app.models.users import User
from app.schemas import assistant as S
from app.schemas import mcp as P
from app.schemas.enums import AssistantChannel, AssistantStatus
from app.schemas.enums import AssistantQuestionType as Q
from app.services import mcp_records as records
from app.services.assistant import catalog, engine
from app.services.assistant.errors import Clarify, NoData
from app.services.assistant.handlers.common import Context
from app.services.assistant.ratelimit import RateLimiter
from app.services.assistant.resolve import Resolver
from app.services.reference import ConfigSnapshot, load_config

log = logging.getLogger(__name__)
limiter = RateLimiter()

# Arguments of a refused call are logged only up to this size (the caller controls them).
MAX_LOGGED_CHARS = 4000
INTERNAL_MESSAGE = "Something went wrong in CRMpulse. Try again, or open the screen directly."
RATE_MESSAGE = "Too many CRMpulse calls in a minute. Wait a little before calling again."

Handler = Callable[[Context, Any], Awaitable[dict[str, Any]]]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    title: str
    description: str
    params: type[BaseModel]
    permissions: tuple[str, ...]  # any one of them opens the tool
    screen: str  # for "You don't have access to ..."
    question: Q | None = None  # an Ask CRMpulse question type ...
    handler: Handler | None = None  # ... or a record tool

    def definition(self) -> Tool:
        return Tool(name=self.name, title=self.title, description=self.description,
                    inputSchema=self.params.model_json_schema(),
                    annotations=ToolAnnotations(title=self.title, readOnlyHint=True, destructiveHint=False,
                                                idempotentHint=True, openWorldHint=False))


def _question(name: str, key: Q, title: str, description: str) -> ToolSpec:
    entry = catalog.BY_KEY[key.value]
    assert entry.permission is not None
    return ToolSpec(name, title, description, entry.params, (entry.permission,), entry.screen, question=key)


_WHO = ("`who`: me, my_team, everyone, or a person by name; default: the user themselves for a salesperson, their team for "
        "a manager.")
_PERIOD = "`period`: default this quarter; years are financial years."

TOOLS: tuple[ToolSpec, ...] = (
    _question("sales_performance", Q.SALES_PERFORMANCE, "Sales performance",
              "Won business in a period: 'how much did I / my team win', 'sales by region', 'revenue by SBU', 'top "
              "salespeople', 'top customers by won value', 'how do we compare with last year'. Returns the total in USD, "
              "the number of deals, the change against the same period last year and a breakdown (`group_by`). `measure`: "
              "sales (default) = the whole value of deals won in the period; revenue = the revenue scheduled in the "
              f"period. {_PERIOD} One financial year per call. {_WHO}"),
    _question("pipeline_summary", Q.PIPELINE, "Pipeline summary",
              "Open pipeline (deals not yet won or lost) expected to close in a period: 'what is in my pipeline', 'commit "
              "versus best case', 'pipeline for Acme', 'do we have enough coverage'. Returns open and weighted value in "
              "USD, deal count, coverage of the remaining target, the split by funnel level (L1 commit, L2 best case, L3 "
              f"pipeline) and the largest deals. {_PERIOD} A month is widened to its quarter. {_WHO} For the deals "
              "themselves use list_opportunities."),
    _question("target_achievement", Q.TARGET_ACHIEVEMENT, "Target achievement",
              "Targets against what was achieved: 'am I on target', 'which regions are behind', 'how far is the team from "
              "its number'. Returns target, achieved, achievement % and gap in USD per target. Targets of different people "
              f"or dimensions overlap: never add them up. `measure`: sales (default) or revenue. {_PERIOD} {_WHO}"),
    _question("lead_summary", Q.LEAD_SUMMARY, "Lead summary",
              "How many leads were created in a period and where they came from: 'how many leads did we get this quarter', "
              "'leads by source', 'open leads of my team'. Returns counts with a breakdown by lead source (default), lead "
              f"type, salesperson, status, quarter or month. {_PERIOD} {_WHO} For the leads themselves use list_leads."),
    _question("account_snapshot", Q.ACCOUNT_SNAPSHOT, "Account snapshot",
              "Quick overview of one customer by name: 'tell me about Acme', 'how is Acme doing'. Returns customer value, "
              "won this financial year, open and weighted pipeline, open orders (USD), days since the last interaction, "
              "orders by year and the largest open deals the user can see. For contacts and activities use get_account."),
    _question("my_summary", Q.MY_SUMMARY, "My summary",
              "The user's own overview, as on their CRMpulse Home page: 'how am I doing', 'give me my weekly summary', "
              "'what needs my attention'. Returns this quarter's won value against target, open pipeline (USD), tasks due "
              "and overdue, and deals needing attention. Takes no input."),
    ToolSpec("get_reference_data", "Reference data",
             "The names CRMpulse uses: financial years and quarters with their dates and which is current, geographies, "
             "regions, classifications (SBU, offering, ...) and their values, lead sources and types, sales stages with "
             "their funnel level. Call it before filtering by one of these, so the name is valid. Takes no input.",
             P.NoParams,
             ("analysis.view", "pipeline.view", "report.view", "lead_analysis.view", "account.view", "home.view",
              "opportunity.view", "lead.view", "activity.view"), "CRMpulse data", handler=records.reference_data),
    ToolSpec("search_accounts", "Search accounts",
             "Find customers (accounts) by part of their name or code. Returns id, code, name, lifecycle (Prospect, Lead, "
             "Opportunity or Customer), owner, open pipeline and customer value in USD; at most 20. Use it to get the "
             "exact name or code for the other tools.",
             P.SearchAccountsParams, ("account.view",), "Accounts", handler=records.search_accounts),
    ToolSpec("list_opportunities", "List opportunities",
             "The deals (opportunities) the user can see, with filters: 'my biggest open deals', 'deals closing this "
             "quarter', 'what did we lose last quarter', 'deals over 1M at commit'. Default: open deals of everyone the "
             "user can see, any close date, largest first. Returns code, name, account, owner, stage, funnel level, value "
             "in USD, probability, close dates, days open and why a deal needs attention (no_next_step, past_close, "
             "stale_stage, long_open). `total` is the number of matches; page with next_offset. For totals use "
             "pipeline_summary or sales_performance instead of adding up rows.",
             P.ListOpportunitiesParams, ("opportunity.view",), "Opportunities", handler=records.list_opportunities),
    ToolSpec("get_opportunity", "Opportunity details",
             "Everything about one deal by its code (or id): value in USD, stage, next step, what is sold (line items), "
             "revenue schedule, stage history with the days in each stage, contributors and the last 10 activities. Use "
             "it for 'why is this deal stuck', 'what happened on OPP-...'.",
             P.GetOpportunityParams, ("opportunity.view",), "Opportunities", handler=records.get_opportunity),
    ToolSpec("list_leads", "List leads",
             "The leads the user can see, newest first: 'my open leads', 'leads from LinkedIn this month'. Default: open "
             "leads of everyone the user can see, created at any time. Returns code, name, company, owner, stage, status, "
             "source, created date and indicative value in USD. For counts use lead_summary.",
             P.ListLeadsParams, ("lead.view",), "Leads", handler=records.list_leads),
    ToolSpec("get_account", "Account details",
             "One customer in full by code, id or exact name: profile, figures in USD (customer value, won this year, "
             "pipeline, orders by financial year), key contacts, the 10 largest open deals, number of open leads and the "
             "last 10 activities. Use it to prepare for a customer meeting.",
             P.GetAccountParams, ("account.view",), "Accounts", handler=records.get_account),
    ToolSpec("list_activities", "List activities",
             "Logged customer activities (calls, meetings, e-mails), latest first, optionally for one account, opportunity, "
             "person or period: 'when did we last meet Acme', 'what did my team do this month'. Planned activities are "
             "included. Returns date, type, purpose, subject, owner and the related record.",
             P.ListActivitiesParams, ("activity.view",), "Activities", handler=records.list_activities),
)
BY_NAME: dict[str, ToolSpec] = {t.name: t for t in TOOLS}


# --- one call -------------------------------------------------------------------------------------------------------

def _parse_json_strings(arguments: dict[str, Any]) -> dict[str, Any]:
    """Some clients send a nested object as a JSON string: {"period": "{\\"relative\\": ...}"}."""
    out = dict(arguments)
    for key, value in arguments.items():
        if isinstance(value, str) and value.lstrip()[:1] in ("{", "["):
            try:
                out[key] = json.loads(value)
            except ValueError:
                pass
    return out


def _validate(spec: ToolSpec, arguments: dict[str, Any], codes: list[str]) -> BaseModel:
    """Raises ValueError with a message Claude can act on."""
    try:
        return spec.params.model_validate(arguments, context={"classification_codes": codes})
    except ValidationError as exc:
        parsed = _parse_json_strings(arguments)
        if parsed != arguments:
            return _validate(spec, parsed, codes)
        raise ValueError("; ".join(f"{'.'.join(map(str, e['loc'])) or 'input'}: {e['msg']}" for e in exc.errors()[:5])) from exc


async def _ask(ctx: Context, spec: ToolSpec, params: BaseModel) -> Reply:
    assert spec.question is not None
    route = S.RouteIn(type=spec.question, params=params.model_dump(mode="json", exclude_none=True))
    out = await engine.execute(ctx.db, ctx.cfg, ctx.scope, route, params, {}, ctx.today)
    if out.status == AssistantStatus.ANSWERED and out.parts is not None:
        return answer_reply(out.parts)
    if out.status == AssistantStatus.CLARIFY and out.clarify is not None:
        return clarify_reply(spec.name, out.clarify)
    message = out.message or INTERNAL_MESSAGE
    if out.status == AssistantStatus.NO_DATA:
        return no_data_reply(message, out.filters)
    return Reply(out.status, message, error_code=out.error_code)


async def _records(ctx: Context, spec: ToolSpec, params: BaseModel) -> Reply:
    assert spec.handler is not None
    try:
        return record_reply(await spec.handler(ctx, params))
    except Clarify as c:
        return clarify_reply(spec.name, S.Clarify(param=c.param, prompt=c.prompt, options=[
            S.ClarifyOption(id=o.id, label=o.label, sub=o.sub) for o in c.options]))
    except NoData as nd:
        return no_data_reply(nd.message, nd.filters)
    except HTTPException as exc:  # a service rule; its message is written for users
        detail = exc.detail if isinstance(exc.detail, str) else (exc.detail or {}).get("message")
        return no_data_reply("Not found.", []) if exc.status_code == 404 else failed("SERVICE", str(detail or INTERNAL_MESSAGE))


@dataclass
class _Call:
    """What gets logged: the validated arguments, or the raw ones when they were refused."""

    params: dict[str, Any] | None


async def _run(db: AsyncSession, spec: ToolSpec, arguments: dict[str, Any], user_id: UUID, call: _Call) -> Reply:
    user = await db.get(User, user_id)
    if user is None:
        return failed("NO_USER", INTERNAL_MESSAGE)
    scope = await build_scope(db, user)
    if not any(scope.can(p) for p in spec.permissions):
        return Reply(AssistantStatus.NO_ACCESS, f"You don't have access to {spec.screen}.")
    cfg: ConfigSnapshot = await load_config(db)
    try:
        params = _validate(spec, arguments, engine.classification_codes(cfg))
    except ValueError as exc:
        return failed("INVALID_PARAMS", f"Invalid input: {exc}")
    call.params = params.model_dump(mode="json", exclude_none=True)
    today = date.today()
    ctx = Context(db=db, cfg=cfg, scope=scope, today=today, resolver=Resolver(db=db, cfg=cfg, scope=scope, today=today))
    return await (_ask if spec.question else _records)(ctx, spec, params)


async def _log(db: AsyncSession, spec: ToolSpec, user_id: UUID, call: _Call, reply: Reply, started: float) -> None:
    """Who called what with which arguments and how it ended; never the result."""
    await crud.add_query(db, AssistantQuery(
        id=uuid4(), signed_in_user_id=user_id, acting_user_id=user_id, channel=AssistantChannel.MCP.value, question=None,
        question_type=spec.name, params=call.params, resolved=None, status=reply.status.value, error_code=reply.error_code,
        provider=None, model=None, llm_ms=None, total_ms=int((time.perf_counter() - started) * 1000), retried=False,
        feedback=None, feedback_note=None, created_at=None))


async def call_tool(name: str, arguments: dict[str, Any], user_id: UUID) -> CallToolResult:
    """Always returns a result: an exception's text could carry data or SQL, so it stays in the server log."""
    spec = BY_NAME.get(name)
    if spec is None:
        return failed("UNKNOWN_TOOL", "Unknown tool.").result()
    started = time.perf_counter()
    raw_size = len(json.dumps(arguments, default=str))
    call = _Call(arguments if raw_size <= MAX_LOGGED_CHARS else {"_omitted": f"{raw_size} characters"})
    try:
        async with AsyncSessionLocal() as db:
            if not limiter.allow(user_id, settings.mcp_rate_limit_per_minute):
                reply = failed("RATE_LIMIT", RATE_MESSAGE)
            else:
                try:
                    reply = await _run(db, spec, arguments, user_id, call)
                except Exception:
                    log.exception("MCP tool %s failed", name)
                    await db.rollback()
                    reply = failed("INTERNAL", INTERNAL_MESSAGE)
            await _log(db, spec, user_id, call, reply, started)
            await db.commit()
        return reply.result()
    except Exception:  # not even the log could be written: no unlogged data leaves
        log.exception("MCP call log failed")
        return failed("INTERNAL", INTERNAL_MESSAGE).result()
