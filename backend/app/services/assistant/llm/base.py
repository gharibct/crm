"""The provider-neutral LLM interface. One call per question (decision D1): route() returns the raw route the model
chose, as {"type": ..., "params": {...}}; validation happens in the engine, never here."""

from dataclasses import dataclass
from typing import Any, Protocol


class AssistantError(Exception):
    """A failure the engine turns into a `failed` answer (never an HTTP error): LLM_UNAVAILABLE (timeout, connection,
    5xx, bad credentials) or NOT_UNDERSTOOD (output that is not a valid route)."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


@dataclass
class RouteResult:
    raw: dict[str, Any]  # {"type": "<question type>", "params": {...}}; may carry "also_asked": true
    provider: str
    model: str
    ms: int


@dataclass
class Health:
    ok: bool
    detail: str = ""


@dataclass
class RouteTool:
    """One question type as a tool (tools mode): name = the type key, parameters = its params schema."""

    name: str
    description: str
    parameters: dict[str, Any]


@dataclass
class RouteSchema:
    """What the model must return, in both output modes (built by services/assistant/schema.py)."""

    json_schema: dict[str, Any]  # json_schema mode: {"route": {"type": ..., "params": ...}, "also_asked": bool}
    tools: list[RouteTool]  # tools mode


class LLMClient(Protocol):
    provider: str
    model: str

    async def route(self, system: str, question: str, schema: RouteSchema, *, correction: str | None = None
                    ) -> RouteResult:
        """`correction`: the validation error of the previous attempt (the one retry, section 8.2)."""
        ...

    async def health(self) -> Health: ...


def unwrap(raw: Any) -> dict[str, Any]:
    """json_schema mode wraps the route (a JSON schema root must be an object for OpenAI structured outputs)."""
    if not isinstance(raw, dict):
        raise AssistantError("NOT_UNDERSTOOD", "The model did not return a JSON object.")
    if isinstance(raw.get("route"), dict):
        route = dict(raw["route"])
        if raw.get("also_asked"):
            route["also_asked"] = True
        return route
    return raw
