"""The PydanticAI model from AGENT_* settings, run limits and usage logging. The only file that creates a model.

Every run is one assistant_queries row (channel `agent`, question_type = AgentCall): model, time, tokens, outcome."""

import logging
import time
from dataclasses import dataclass
from datetime import timedelta
from functools import lru_cache
from typing import Any
from uuid import UUID, uuid4

from pydantic_ai import Agent, UsageLimits
from pydantic_ai.exceptions import AgentRunError, UsageLimitExceeded, UserError
from pydantic_ai.models import Model
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.anthropic import AnthropicProvider
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.settings import ModelSettings
from pydantic_ai.usage import RunUsage
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.crud import assistant as log_crud
from app.models.assistant import AssistantQuery
from app.schemas.enums import AgentCall, AgentProvider, AssistantChannel, AssistantStatus
from app.services.assistant.ratelimit import RateLimiter

log = logging.getLogger(__name__)

MAX_OUTPUT_TOKENS = 4000
# Messages per user (or mailbox sender) per hour: an agent run costs far more than one routed question.
MESSAGES_PER_HOUR = 40
limiter = RateLimiter(window=timedelta(hours=1).total_seconds())


class AgentFailed(Exception):
    """UNAVAILABLE (model server, credentials, configuration) or LIMIT (tool calls used up)."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code, self.detail = code, detail


@dataclass(frozen=True)
class Users:
    """Plain ids: they survive a rollback, the ORM instances don't."""

    signed_in: UUID
    acting: UUID


def build_model() -> Model:
    if not settings.agent_model:
        raise AgentFailed("UNAVAILABLE", "AGENT_MODEL is not set.")
    if AgentProvider(settings.agent_provider) == AgentProvider.ANTHROPIC:
        # AGENT_BASE_URL defaults to a local vLLM: used here only when it names Anthropic (as for AI_BASE_URL).
        base = settings.agent_base_url if "anthropic" in settings.agent_base_url else None
        return AnthropicModel(settings.agent_model, provider=AnthropicProvider(api_key=settings.agent_api_key, base_url=base))
    # Local servers need no key, but the client insists on one.
    return OpenAIChatModel(settings.agent_model, provider=OpenAIProvider(
        base_url=settings.agent_base_url, api_key=settings.agent_api_key or "not-needed"))


@lru_cache(maxsize=1)
def get_model() -> Model:
    return build_model()


def model_settings() -> ModelSettings:
    out = ModelSettings(max_tokens=MAX_OUTPUT_TOKENS, timeout=settings.agent_timeout_seconds, max_retries=1)
    if AgentProvider(settings.agent_provider) == AgentProvider.OPENAI_COMPAT:
        out["temperature"] = 0  # current Claude models refuse it
    return out


async def log_call(db: AsyncSession, users: Users, call: AgentCall, *, started: float, text: str | None, ok: bool,
                   error: str | None = None, provider: str | None = None, model: str | None = None,
                   usage: RunUsage | None = None, resolved: dict[str, Any] | None = None) -> None:
    ms = int((time.perf_counter() - started) * 1000)
    params = {"requests": usage.requests, "tool_calls": usage.tool_calls, "tokens_in": usage.input_tokens,
              "tokens_out": usage.output_tokens} if usage else None
    await log_crud.add_query(db, AssistantQuery(
        id=uuid4(), signed_in_user_id=users.signed_in, acting_user_id=users.acting, channel=AssistantChannel.AGENT.value,
        question=text if settings.agent_log_text else None, question_type=call.value, params=params, resolved=resolved,
        status=(AssistantStatus.ANSWERED if ok else AssistantStatus.FAILED).value, error_code=error, provider=provider,
        model=model, llm_ms=ms, total_ms=ms, retried=False, feedback=None, feedback_note=None, created_at=None))


async def run[OutputT](db: AsyncSession, users: Users, agent: Agent[Any, OutputT], prompt: str | None, *, call: AgentCall,
                       resolved: dict[str, Any] | None = None, tool_calls: int | None = None, log_text: bool = True,
                       **kwargs: Any):
    """One logged agent run. Raises AgentFailed; whatever the tools changed before that stays with the caller.
    `log_text=False`: the prompt is CRM data, which the Administrator reading the log may not be allowed to see."""
    started, usage, error = time.perf_counter(), RunUsage(), None
    tools = settings.agent_max_tool_calls if tool_calls is None else tool_calls
    try:
        # A test's agent.override(model=...) wins over the model passed here.
        return await agent.run(prompt, model=get_model(), model_settings=model_settings(), usage=usage,
                               usage_limits=UsageLimits(request_limit=tools + 3, tool_calls_limit=tools), **kwargs)
    except AgentFailed as exc:
        error = exc.code
        raise
    except UsageLimitExceeded as exc:
        error = "LIMIT"
        raise AgentFailed("LIMIT", str(exc)) from exc
    except (AgentRunError, UserError, TimeoutError, OSError) as exc:
        log.warning("agent run failed (%s): %s", call.value, type(exc).__name__)
        error = "UNAVAILABLE"
        raise AgentFailed("UNAVAILABLE", type(exc).__name__) from exc
    finally:
        await log_call(db, users, call, started=started, text=prompt if log_text else None, ok=error is None, error=error,
                       provider=settings.agent_provider, model=settings.agent_model, usage=usage, resolved=resolved)
