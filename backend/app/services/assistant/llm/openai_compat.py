"""OpenAI-compatible chat completions: vLLM, Ollama, OpenAI, LM Studio (decision D3). Plain httpx, no vendor SDK."""

import json
import time
from typing import Any

import httpx

from app.services.assistant.llm.base import AssistantError, Health, RouteResult, RouteSchema, unwrap

MAX_TOKENS = 400


def strip_fences(text: str) -> str:
    """Some local models wrap JSON in a ```json fence even under guided decoding."""
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else ""
        text = text.rsplit("```", 1)[0]
    return text.strip()


def parse_json(text: str) -> Any:
    try:
        return json.loads(strip_fences(text))
    except json.JSONDecodeError as exc:
        raise AssistantError("NOT_UNDERSTOOD", f"Invalid JSON: {exc.msg}") from exc


def user_message(question: str, correction: str | None) -> str:
    if not correction:
        return question
    return (f"{question}\n\n(Your previous answer was not a valid route: {correction}. "
            "Answer again with exactly one valid route.)")


class OpenAICompatClient:
    provider = "openai_compat"

    def __init__(self, *, base_url: str, api_key: str, model: str, output_mode: str, timeout: float,
                 transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.output_mode = output_mode
        self.timeout = timeout
        self._transport = transport

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}

    def request_body(self, system: str, question: str, schema: RouteSchema, correction: str | None = None) -> dict:
        body: dict[str, Any] = {
            "model": self.model,
            "temperature": 0,
            "max_tokens": MAX_TOKENS,
            "messages": [{"role": "system", "content": system},
                         {"role": "user", "content": user_message(question, correction)}],
        }
        if self.output_mode == "tools":
            body["tools"] = [{"type": "function", "function": {"name": t.name, "description": t.description,
                                                               "parameters": t.parameters}} for t in schema.tools]
            body["tool_choice"] = "required"
        else:
            body["response_format"] = {"type": "json_schema",
                                       "json_schema": {"name": "route", "schema": schema.json_schema, "strict": True}}
        return body

    async def _post(self, path: str, body: dict) -> dict:
        try:
            async with httpx.AsyncClient(timeout=self.timeout, transport=self._transport) as client:
                resp = await client.post(f"{self.base_url}{path}", json=body, headers=self._headers())
        except httpx.HTTPError as exc:  # timeout, connection refused, DNS, ...
            raise AssistantError("LLM_UNAVAILABLE", type(exc).__name__) from exc
        if resp.status_code >= 400:
            raise AssistantError("LLM_UNAVAILABLE", f"HTTP {resp.status_code}")
        try:
            return resp.json()
        except ValueError as exc:
            raise AssistantError("LLM_UNAVAILABLE", "The model server did not return JSON.") from exc

    async def route(self, system: str, question: str, schema: RouteSchema, *, correction: str | None = None
                    ) -> RouteResult:
        started = time.perf_counter()
        data = await self._post("/chat/completions", self.request_body(system, question, schema, correction))
        ms = int((time.perf_counter() - started) * 1000)
        try:
            message = data["choices"][0]["message"]
        except (KeyError, IndexError, TypeError) as exc:
            raise AssistantError("NOT_UNDERSTOOD", "No message in the response.") from exc
        if self.output_mode == "tools":
            calls = message.get("tool_calls") or []
            if not calls:
                raise AssistantError("NOT_UNDERSTOOD", "No tool was called.")
            fn = calls[0].get("function") or {}
            args = fn.get("arguments") or "{}"
            params = parse_json(args) if isinstance(args, str) else args
            raw: dict[str, Any] = {"type": fn.get("name"), "params": params}
            if len(calls) > 1:
                raw["also_asked"] = True
        else:
            raw = unwrap(parse_json(message.get("content") or ""))
        return RouteResult(raw=raw, provider=self.provider, model=self.model, ms=ms)

    async def health(self) -> Health:
        try:
            async with httpx.AsyncClient(timeout=self.timeout, transport=self._transport) as client:
                resp = await client.get(f"{self.base_url}/models", headers=self._headers())
        except httpx.HTTPError as exc:
            return Health(False, f"Cannot reach the model server ({type(exc).__name__}).")
        if resp.status_code >= 400:
            return Health(False, f"The model server answered HTTP {resp.status_code}.")
        try:
            ids = {m.get("id") for m in resp.json().get("data", [])}
        except (ValueError, AttributeError):
            return Health(False, "The model server's model list is not readable.")
        if self.model not in ids:
            return Health(False, f"Model '{self.model}' is not served (available: {', '.join(sorted(map(str, ids)))[:200]}).")
        return Health(True, "OK")
