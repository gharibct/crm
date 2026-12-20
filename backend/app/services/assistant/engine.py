"""Ask CRMpulse engine (docs/AI_ASSISTANT.md sections 3 and 8.8): route -> validate -> resolve -> screen permission ->
handler -> answer -> log. Channel-neutral: nothing here assumes the web (Phase 2 email calls ask() too).

Every outcome is an answer (HTTP 200), logged in assistant_queries; only the guards (switches, permission, rate limit,
question length) are HTTP errors, raised before any work. The log row is written on the request's session; an
unexpected error rolls back whatever the handler did first, so the failed question is still logged."""

import logging
import time
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.core.config import settings
from app.crud import assistant as crud
from app.models.assistant import AssistantQuery
from app.models.users import User
from app.schemas import assistant as S
from app.schemas.enums import AssistantChannel, AssistantQuestionType, AssistantStatus
from app.services import home as home_svc
from app.services.assistant import catalog, prompt
from app.services.assistant.answer import Parts
from app.services.assistant.errors import Clarify, NoData, Option
from app.services.assistant.handlers.common import Context
from app.services.assistant.llm.base import AssistantError, Health
from app.services.assistant.llm.factory import get_llm_client
from app.services.assistant.ratelimit import limiter
from app.services.assistant.resolve import Resolver
from app.services.assistant.schema import build_route_schema
from app.services.reference import REPORTING_CURRENCY, ConfigSnapshot, get_settings, load_config

log = logging.getLogger(__name__)

UNSUPPORTED_MESSAGE = "I can answer questions about sales, revenue, pipeline, targets, leads and accounts."
FAILED_MESSAGES = {
    "LLM_UNAVAILABLE": "Assistant is temporarily unavailable. Try again shortly.",
    "NOT_UNDERSTOOD": "Sorry, I couldn't understand that question. Try rephrasing it, or start from an example.",
    "INVALID_ROUTE": "That question can't be re-run. Ask it again.",
    "INTERNAL": "Something went wrong while answering. Try again, or open the screen directly.",
}
ALSO_ASKED = "You asked more than one thing: I answered the first. Ask the others separately."
HEALTH_SECONDS = 60.0
TEST_QUESTION = "How much did my team win this quarter?"


# --- switches (section 4) ------------------------------------------------------------------------------------------

def _unavailable(code: str, message: str) -> HTTPException:
    return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, {"code": code, "message": message})


async def check_switches(db: AsyncSession) -> None:
    if not settings.ai_enabled:
        raise _unavailable("ASSISTANT_UNAVAILABLE", "Ask CRMpulse is not configured on this server.")
    if not (await get_settings(db)).assistant_enabled:
        raise _unavailable("ASSISTANT_OFF", "Ask CRMpulse is switched off.")


def check_rate(user_id: UUID) -> None:
    if not limiter.allow(user_id, settings.ai_rate_limit_per_minute):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                            {"code": "ASSISTANT_RATE_LIMIT", "message": "Too many questions in a minute. Try again shortly."})


def check_question(question: str) -> str:
    text = question.strip()
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, {"code": "QUESTION_EMPTY", "message": "Type a question."})
    if len(text) > settings.ai_max_question_chars:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, {
            "code": "QUESTION_TOO_LONG",
            "message": f"Keep the question under {settings.ai_max_question_chars} characters."})
    return text


_health: tuple[float, Health] | None = None


async def health(force: bool = False) -> Health:
    """The model server's health, cached HEALTH_SECONDS so status calls never hammer it."""
    global _health
    now = time.monotonic()
    if not force and _health is not None and now - _health[0] < HEALTH_SECONDS:
        return _health[1]
    try:
        result = await get_llm_client().health()
    except Exception as exc:  # a broken adapter must not break the status call
        result = Health(False, type(exc).__name__)
    _health = (now, result)
    return result


def reset_health() -> None:
    global _health
    _health = None


async def status_of(db: AsyncSession, permissions: frozenset[str]) -> S.AssistantStatusRead:
    can_ask = "assistant.ask" in permissions
    available = settings.ai_enabled
    row = await get_settings(db)
    enabled = row.assistant_enabled
    healthy = (await health()).ok if available and enabled and can_ask else False
    reason = ("not_configured" if not available else "off" if not enabled else "no_permission" if not can_ask
              else None if healthy else "unhealthy")
    return S.AssistantStatusRead(available=available, enabled=enabled, healthy=healthy, can_ask=can_ask, reason=reason,
                                 examples=catalog.examples_for(permissions) if can_ask else [],
                                 max_question_chars=settings.ai_max_question_chars,
                                 can_capture=settings.agents_enabled and row.capture_agent_enabled and "agent.capture" in permissions,
                                 can_review=settings.agents_enabled and row.review_agent_enabled and "agent.review" in permissions,
                                 max_capture_chars=settings.mail_max_body_chars,
                                 mcp_available=settings.mcp_enabled, mcp_enabled=row.mcp_enabled)


# --- routing ------------------------------------------------------------------------------------------------------

def classification_codes(cfg: ConfigSnapshot) -> list[str]:
    return [c.code for c in sorted((c for c in cfg.classifications if c.is_active), key=lambda c: c.sort_order)]


@dataclass
class Validated:
    route: S.RouteIn
    params: BaseModel
    also_asked: bool = False


def validate_route(raw: dict[str, Any], codes: list[str]) -> Validated:
    """The LLM's raw route against the catalog and the type's params model. Raises ValueError with a message the
    model can act on (the one retry)."""
    key = raw.get("type") if isinstance(raw, dict) else None
    entry = catalog.BY_KEY.get(key or "")
    if entry is None:
        raise ValueError(f"type must be one of {', '.join(catalog.BY_KEY)}")
    params = raw.get("params") or {}
    if not isinstance(params, dict):
        raise ValueError("params must be an object")
    try:
        model = entry.params.model_validate(params, context={"classification_codes": codes})
    except ValidationError as exc:
        problems = "; ".join(f"params.{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:5])
        raise ValueError(problems) from exc
    return Validated(S.RouteIn(type=entry.key, params=model.model_dump(mode="json", exclude_none=True)), model,
                     bool(raw.get("also_asked")))


@dataclass
class Outcome:
    status: AssistantStatus
    question_type: AssistantQuestionType | None = None
    route: S.RouteIn | None = None
    parts: Parts | None = None
    clarify: S.Clarify | None = None
    message: str | None = None
    examples: list[str] = field(default_factory=list)
    filters: list[S.AnswerFilter] = field(default_factory=list)
    error_code: str | None = None
    resolved: dict[str, Any] | None = None
    provider: str | None = None
    model: str | None = None
    llm_ms: int | None = None
    retried: bool = False


def _clarify(c: Clarify) -> S.Clarify:
    return S.Clarify(param=c.param, prompt=c.prompt,
                     options=[S.ClarifyOption(id=o.id, label=o.label, sub=o.sub) for o in c.options])


def _fy_clarify(cfg: ConfigSnapshot, prompt_text: str) -> S.Clarify:
    current = cfg.current_fy
    return _clarify(Clarify("period", prompt_text, [
        Option(str(fy.id), fy.label, "current" if current and fy.id == current.id else None)
        for fy in reversed(cfg.financial_years)][:8]))


async def execute(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, route: S.RouteIn, params: BaseModel | None,
                  choices: dict[str, str], today: date) -> Outcome:
    """Steps 4-8 for a route that is already known (from the LLM, or re-run from /run)."""
    entry = catalog.BY_KEY[route.type.value]
    out = Outcome(status=AssistantStatus.ANSWERED, question_type=entry.key, route=route)
    if entry.handler is None:
        out.status, out.message = AssistantStatus.UNSUPPORTED, UNSUPPORTED_MESSAGE
        out.examples = catalog.examples_for(scope.permissions, limit=4)
        return out
    if entry.permission not in scope.permissions:
        # A permission, not a record, so naming the screen reveals nothing (section 5).
        out.status, out.message = AssistantStatus.NO_ACCESS, f"You don't have access to {entry.screen}."
        out.examples = catalog.examples_for(scope.permissions, limit=4)
        return out
    if params is None:
        try:
            params = entry.params.model_validate(route.params, context={"classification_codes": classification_codes(cfg)})
        except ValidationError:
            out.status, out.error_code, out.message = AssistantStatus.FAILED, "INVALID_ROUTE", FAILED_MESSAGES["INVALID_ROUTE"]
            return out

    resolver = Resolver(db=db, cfg=cfg, scope=scope, choices=dict(choices), today=today)
    ctx = Context(db=db, cfg=cfg, scope=scope, resolver=resolver, today=today)
    try:
        out.parts = await entry.handler(ctx, params)
    except Clarify as c:
        out.status, out.clarify = AssistantStatus.CLARIFY, _clarify(c)
    except NoData as nd:
        out.status, out.message, out.filters = AssistantStatus.NO_DATA, nd.message, nd.filters
    except HTTPException as exc:
        # A service rule (unprocessable): a fixable parameter becomes a question back, anything else a failure.
        detail = exc.detail if isinstance(exc.detail, str) else (exc.detail or {}).get("message", "")
        if exc.status_code == 422 and "financial year" in str(detail).lower():
            out.status, out.clarify = AssistantStatus.CLARIFY, _fy_clarify(cfg, str(detail) or "Pick one financial year.")
        elif exc.status_code == 404:
            out.status, out.message = AssistantStatus.NO_DATA, "Not found."
        else:
            out.status, out.error_code, out.message = AssistantStatus.FAILED, "SERVICE", str(detail) or FAILED_MESSAGES["INTERNAL"]
    out.resolved = {"filters": resolver.resolved, "choices": dict(choices)} if (resolver.resolved or choices) else None
    return out


# --- ask / run -----------------------------------------------------------------------------------------------------

async def _route_with_retry(question: str, system: str, schema, codes: list[str], out: Outcome) -> Validated | None:
    client = get_llm_client()
    out.provider, out.model = client.provider, client.model
    correction: str | None = None
    for attempt in (1, 2):
        try:
            result = await client.route(system, question, schema, correction=correction)
            out.llm_ms = (out.llm_ms or 0) + result.ms
            return validate_route(result.raw, codes)
        except AssistantError as exc:
            if exc.code == "LLM_UNAVAILABLE":
                out.error_code = exc.code
                return None
            correction = exc.detail or exc.code
        except ValueError as exc:
            correction = str(exc)
        if attempt == 1:
            out.retried = True
    out.error_code = "NOT_UNDERSTOOD"
    return None


def _envelope(query_id: UUID, question: str | None, out: Outcome) -> S.AssistantAnswer:
    p = out.parts
    message = out.message
    if p is not None and p.message:
        message = f"{message} {p.message}".strip() if message else p.message
    return S.AssistantAnswer(
        query_id=query_id, status=out.status, question=question, question_type=out.question_type,
        title=p.title if p else (catalog.BY_KEY[out.question_type.value].title if out.question_type else None),
        summary=p.summary if p else None, filters=p.filters if p else out.filters,
        tiles=p.tiles if p else [], charts=p.charts if p else [], table=p.table if p else None,
        link=p.link if p else None, clarify=out.clarify, route=out.route, message=message, examples=out.examples,
        reporting_currency=REPORTING_CURRENCY, generated_at=datetime.now(UTC),
    )


async def _finish(db: AsyncSession, users: tuple[UUID, UUID], channel: AssistantChannel, question: str | None,
                  out: Outcome, started: float) -> S.AssistantAnswer:
    query_id = uuid4()
    row = AssistantQuery(
        id=query_id, signed_in_user_id=users[0], acting_user_id=users[1], channel=channel.value,
        question=question if settings.ai_log_questions else None,
        question_type=out.question_type.value if out.question_type else None,
        params=out.route.params if out.route else None, resolved=out.resolved, status=out.status.value,
        error_code=out.error_code, provider=out.provider, model=out.model, llm_ms=out.llm_ms,
        total_ms=int((time.perf_counter() - started) * 1000), retried=out.retried, feedback=None, feedback_note=None,
        created_at=None,
    )
    await crud.add_query(db, row)
    return _envelope(query_id, question, out)


async def _guarded(db: AsyncSession, work) -> Outcome:
    """Runs `work`; an unexpected error is rolled back and becomes a logged `failed` answer."""
    try:
        return await work()
    except HTTPException:
        raise
    except Exception:
        log.exception("Ask CRMpulse failed")
        await db.rollback()
        return Outcome(status=AssistantStatus.FAILED, error_code="INTERNAL", message=FAILED_MESSAGES["INTERNAL"])


async def ask(db: AsyncSession, scope: Scope, signed_in: User, acting: User, question: str,
              channel: AssistantChannel = AssistantChannel.WEB, today: date | None = None) -> S.AssistantAnswer:
    started = time.perf_counter()
    text = check_question(question)
    today = today or date.today()
    users = (signed_in.id, acting.id)  # read before any rollback expires the instances

    async def work() -> Outcome:
        cfg = await load_config(db)
        codes = classification_codes(cfg)
        system = prompt.system_prompt(cfg, home_svc.view_of(scope), today)
        schema = build_route_schema(catalog.schema_entries(), codes)
        routing = Outcome(status=AssistantStatus.FAILED)
        validated = await _route_with_retry(text, system, schema, codes, routing)
        if validated is None:
            routing.message = FAILED_MESSAGES[routing.error_code or "NOT_UNDERSTOOD"]
            routing.examples = catalog.examples_for(scope.permissions, limit=4)
            return routing
        out = await execute(db, cfg, scope, validated.route, validated.params, {}, today)
        out.provider, out.model, out.llm_ms, out.retried = routing.provider, routing.model, routing.llm_ms, routing.retried
        if validated.also_asked and out.status == AssistantStatus.ANSWERED:
            out.message = ALSO_ASKED
        return out

    return await _finish(db, users, channel, text, await _guarded(db, work), started)


async def run(db: AsyncSession, scope: Scope, signed_in: User, acting: User, body: S.RunIn,
              channel: AssistantChannel = AssistantChannel.WEB, today: date | None = None) -> S.AssistantAnswer:
    """A route the client already has (a clarification choice, a re-run from history). Never calls the LLM; every id
    in `choices` is re-checked by the resolver."""
    started = time.perf_counter()
    today = today or date.today()
    users = (signed_in.id, acting.id)

    async def work() -> Outcome:
        cfg = await load_config(db)
        return await execute(db, cfg, scope, body.route, None, body.choices, today)

    question = body.question.strip() if body.question else None
    return await _finish(db, users, channel, question, await _guarded(db, work), started)


async def test_route(db: AsyncSession, scope: Scope) -> S.AdminTestRead:
    """Administration -> Test connection: health plus one fixed routing question. Returns the route, never data."""
    checked = await health(force=True)
    cfg = await load_config(db)
    codes = classification_codes(cfg)
    system = prompt.system_prompt(cfg, home_svc.view_of(scope), date.today())
    schema = build_route_schema(catalog.schema_entries(), codes)
    started = time.perf_counter()
    try:
        result = await get_llm_client().route(system, TEST_QUESTION, schema)
        validated = validate_route(result.raw, codes)
    except AssistantError as exc:
        return S.AdminTestRead(ok=False, question=TEST_QUESTION, health_detail=checked.detail,
                               error=f"{exc.code}: {exc.detail}" if exc.detail else exc.code,
                               ms=int((time.perf_counter() - started) * 1000))
    except ValueError as exc:
        return S.AdminTestRead(ok=False, question=TEST_QUESTION, health_detail=checked.detail,
                               error=f"Not a valid route: {exc}", ms=int((time.perf_counter() - started) * 1000))
    return S.AdminTestRead(ok=True, question=TEST_QUESTION, route=validated.route.model_dump(mode="json"),
                           ms=int((time.perf_counter() - started) * 1000), health_detail=checked.detail)
