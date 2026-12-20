"""Helpers for the agent tests: switches on, and a scripted model (PydanticAI FunctionModel), never a network call."""

from contextlib import contextmanager
from uuid import uuid4

import pydantic_ai.models
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from sqlalchemy import select

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.models.access import RolePermission
from app.models.users import Role
from app.services.agents import runtime
from app.services.agents.capture.agent import capture_agent
from app.services.assistant.llm.factory import get_llm_client
from app.services.reference import get_settings

pydantic_ai.models.ALLOW_MODEL_REQUESTS = False
URL = "/api/v1/agents"


async def allow(permission: str, *role_codes: str) -> None:
    async with AsyncSessionLocal() as db:
        for code in role_codes:
            role = (await db.execute(select(Role).where(Role.code == code))).scalar_one()
            db.add(RolePermission(id=uuid4(), role_id=role.id, permission_code=permission))
        await db.commit()


async def switch(**switches: bool) -> None:
    async with AsyncSessionLocal() as db:
        row = await get_settings(db)
        for name, value in switches.items():
            setattr(row, name, value)
        await db.commit()


async def capture_on(monkeypatch) -> None:
    monkeypatch.setattr(settings, "agents_enabled", True)
    monkeypatch.setattr(settings, "agent_model", "scripted")
    monkeypatch.setattr(settings, "ai_enabled", True)
    monkeypatch.setattr(settings, "ai_provider", "stub")
    get_llm_client.cache_clear()
    runtime.get_model.cache_clear()
    runtime.limiter.reset()
    await switch(capture_agent_enabled=True, assistant_enabled=True)
    await allow("agent.capture", "SALESPERSON", "SALES_MANAGER", "SALES_HEAD")


def call(tool: str, **args) -> ToolCallPart:
    return ToolCallPart(tool_name=tool, args=args, tool_call_id=f"call-{uuid4().hex[:8]}")


def draft(key: str, entity: str, depends_on: str | None = None, **fields) -> ToolCallPart:
    return call("set_draft", item_key=key, entity=entity, fields=fields, **({"depends_on": depends_on} if depends_on else {}))


COMMIT = "COMMIT"


class Script:
    """Plays its steps, one per model request: tool calls, text, or COMMIT. Keeps what the model saw."""

    def __init__(self, *steps) -> None:
        self.steps = list(steps)
        self.requests: list[list[ModelMessage]] = []
        self.instructions: list[str] = []

    def __call__(self, messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        self.requests.append(messages)
        self.instructions.append(info.instructions or "")
        step = self.steps.pop(0) if self.steps else "Done."
        if step == COMMIT:
            step = call("request_commit")
        parts = step if isinstance(step, list) else [step]
        return ModelResponse(parts=[TextPart(p) if isinstance(p, str) else p for p in parts])

    @property
    def returns(self) -> list:
        """Every tool result the model got, in order (from the last request)."""
        return [p.content for m in self.requests[-1] for p in m.parts if isinstance(p, ToolReturnPart)]


@contextmanager
def model(*steps):
    script = Script(*steps)
    with capture_agent.override(model=FunctionModel(script)):
        yield script


async def say(client, text: str, *steps, **body):
    """One message through the web endpoint with a scripted model."""
    with model(*steps) as script:
        resp = await client.post(f"{URL}/capture", json={"text": text, **body})
    assert resp.status_code == 200, resp.text
    return resp.json(), script


def item(card: dict, key: str) -> dict:
    return next(i for i in card["items"] if i["key"] == key)


def rows(card: dict, key: str) -> dict[str, str]:
    return {r["field"]: r["value"] for r in item(card, key)["rows"]}


def missing(card: dict, key: str) -> set[str]:
    return {m["field"] for m in item(card, key)["missing"]}
