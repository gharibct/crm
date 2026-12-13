"""The configured LLM client (Settings.ai_*), built once per process."""

from functools import lru_cache

from app.core.config import settings
from app.schemas.enums import AiOutputMode, AiProvider
from app.services.assistant.llm.anthropic import AnthropicClient
from app.services.assistant.llm.base import LLMClient
from app.services.assistant.llm.openai_compat import OpenAICompatClient
from app.services.assistant.llm.stub import StubClient


def build_llm_client() -> LLMClient:
    provider = AiProvider(settings.ai_provider)
    if provider == AiProvider.STUB:
        return StubClient()
    if provider == AiProvider.ANTHROPIC:
        return AnthropicClient(base_url=settings.ai_base_url, api_key=settings.ai_api_key, model=settings.ai_model,
                               timeout=settings.ai_timeout_seconds)
    return OpenAICompatClient(base_url=settings.ai_base_url, api_key=settings.ai_api_key, model=settings.ai_model,
                              output_mode=AiOutputMode(settings.ai_output_mode).value,
                              timeout=settings.ai_timeout_seconds)


@lru_cache(maxsize=1)
def get_llm_client() -> LLMClient:
    """Cached: settings are read at startup. Tests that switch provider call get_llm_client.cache_clear()."""
    return build_llm_client()


def output_mode() -> str:
    """The mode actually used: Anthropic always calls tools; the stub needs no schema."""
    provider = AiProvider(settings.ai_provider)
    if provider == AiProvider.ANTHROPIC:
        return AiOutputMode.TOOLS.value
    if provider == AiProvider.STUB:
        return "rules"
    return AiOutputMode(settings.ai_output_mode).value
