"""Anthropic Messages API, tools mode (one tool per question type, tool_choice any). Plain httpx, no vendor SDK."""

import time
from typing import Any

import httpx

from app.services.assistant.llm.base import AssistantError, Health, RouteResult, RouteSchema
from app.services.assistant.llm.openai_compat import user_message

DEFAULT_BASE_URL = "https://api.anthropic.com/v1"
API_VERSION = "2023-06-01"
MAX_TOKENS = 400


class AnthropicClient:
    provider = "anthropic"

    def __init__(self, *, base_url: str, api_key: str, model: str, timeout: float,
                 transport: httpx.AsyncBaseTransport | None = None):
        # AI_BASE_URL defaults to a local vLLM; it is used here only when it points at Anthropic (or a proxy named so).
        self.base_url = base_url.rstrip("/") if "anthropic" in base_url else DEFAULT_BASE_URL
        self.api_key = api_key
        self.model = model
        self.timeout = timeout
        self._transport = transport

    def _headers(self) -> dict[str, str]:
        return {"x-api-key": self.api_key, "anthropic-version": API_VERSION}

    def request_body(self, system: str, question: str, schema: RouteSchema, correction: str | None = None) -> dict:
        return {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            # No temperature: current Claude models reject it (HTTP 400 "temperature is deprecated for this model").
            "system": system,
            "messages": [{"role": "user", "content": user_message(question, correction)}],
            "tools": [{"name": t.name, "description": t.description, "input_schema": t.parameters} for t in schema.tools],
            "tool_choice": {"type": "any"},
        }

    async def _post(self, body: dict) -> dict:
        try:
            async with httpx.AsyncClient(timeout=self.timeout, transport=self._transport) as client:
                resp = await client.post(f"{self.base_url}/messages", json=body, headers=self._headers())
        except httpx.HTTPError as exc:
            raise AssistantError("LLM_UNAVAILABLE", type(exc).__name__) from exc
        if resp.status_code >= 400:
            raise AssistantError("LLM_UNAVAILABLE", f"HTTP {resp.status_code}")
        try:
            return resp.json()
        except ValueError as exc:
            raise AssistantError("LLM_UNAVAILABLE", "The API did not return JSON.") from exc

    async def route(self, system: str, question: str, schema: RouteSchema, *, correction: str | None = None
                    ) -> RouteResult:
        started = time.perf_counter()
        data = await self._post(self.request_body(system, question, schema, correction))
        ms = int((time.perf_counter() - started) * 1000)
        calls = [b for b in data.get("content") or [] if isinstance(b, dict) and b.get("type") == "tool_use"]
        if not calls:
            raise AssistantError("NOT_UNDERSTOOD", "No tool was called.")
        params = calls[0].get("input")
        raw: dict[str, Any] = {"type": calls[0].get("name"), "params": params if isinstance(params, dict) else {}}
        if len(calls) > 1:
            raw["also_asked"] = True
        return RouteResult(raw=raw, provider=self.provider, model=self.model, ms=ms)

    async def health(self) -> Health:
        """A minimal request: the key, the model name and the network all have to work."""
        body = {"model": self.model, "max_tokens": 1, "messages": [{"role": "user", "content": "ping"}]}
        try:
            await self._post(body)
        except AssistantError as exc:
            return Health(False, f"Anthropic API not usable ({exc.detail or exc.code}).")
        return Health(True, "OK")
