"""Agent runtime and intake: model settings per provider, intake's types, and a real HTTP exchange with a local
OpenAI-compatible server (the client library is not mocked)."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from sqlalchemy import select

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.models.assistant import AssistantQuery
from app.schemas.enums import Intent
from app.services.agents import intake, runtime
from app.services.agents.runtime import AgentFailed, Users
from app.services.assistant.llm.base import AssistantError
from app.services.assistant.llm.factory import get_llm_client
from tests.agent_helpers import URL, capture_on


def test_model_per_provider(monkeypatch):
    monkeypatch.setattr(settings, "agent_model", "")
    with pytest.raises(AgentFailed):
        runtime.build_model()
    monkeypatch.setattr(settings, "agent_model", "some-model")
    assert runtime.build_model().system == "openai" and runtime.model_settings()["temperature"] == 0
    monkeypatch.setattr(settings, "agent_provider", "anthropic")
    monkeypatch.setattr(settings, "agent_api_key", "k")
    model = runtime.build_model()
    assert model.system == "anthropic" and "localhost" not in model.base_url
    assert "temperature" not in runtime.model_settings()


@pytest.mark.parametrize("text,intent", [
    ("How much did my team win this quarter?", Intent.QUESTION), ("Met Asha at ABC Bank today, next step is a demo", Intent.CAPTURE),
    ("Thanks a lot", Intent.OTHER)])
async def test_intake(seeded_db, monkeypatch, text, intent):
    await capture_on(monkeypatch)
    users = Users(seeded_db["seller"], seeded_db["seller"])
    async with AsyncSessionLocal() as db:
        assert await intake.classify(db, users, text) == intent
        row = (await db.execute(select(AssistantQuery))).scalar_one()
    assert (row.channel, row.question_type, row.resolved) == ("agent", "intake", {"intent": intent.value})


async def test_intake_sees_only_the_message(seeded_db, monkeypatch):
    await capture_on(monkeypatch)
    seen = {}

    async def route(self, system, question, schema, *, correction=None):
        seen.update(system=system, question=question)
        raise AssistantError("LLM_UNAVAILABLE")

    monkeypatch.setattr(type(get_llm_client()), "route", route)
    async with AsyncSessionLocal() as db:
        with pytest.raises(AssistantError):
            await intake.classify(db, Users(seeded_db["seller"], seeded_db["seller"]), "Met Asha")
    assert seen["question"] == "Met Asha" and "ABC Bank" not in seen["system"] and "Seller" not in seen["system"]


async def test_a_run_over_http(seller, monkeypatch):
    """Request shape and tool loop against a local server: two requests, a tool call, then text."""
    bodies = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            bodies.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            message = {"role": "assistant", "content": None, "tool_calls": [{"id": "c1", "type": "function", "function": {
                "name": "find_accounts", "arguments": '{"name": "ABC"}'}}]} if len(bodies) == 1 else {
                "role": "assistant", "content": "Which deal do you mean?"}
            data = json.dumps({"id": "x", "object": "chat.completion", "created": 1, "model": "m", "choices": [
                {"index": 0, "message": message, "finish_reason": "tool_calls" if len(bodies) == 1 else "stop"}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        await capture_on(monkeypatch)
        monkeypatch.setattr("pydantic_ai.models.ALLOW_MODEL_REQUESTS", True)
        monkeypatch.setattr(settings, "agent_base_url", f"http://127.0.0.1:{server.server_port}/v1")
        runtime.get_model.cache_clear()
        card = (await seller.post(f"{URL}/capture", json={"text": "update the ABC deal"})).json()
    finally:
        runtime.get_model.cache_clear()
        server.shutdown()
    assert card["message"] == "Which deal do you mean?" and len(bodies) == 2
    assert bodies[0]["temperature"] == 0 and bodies[0]["model"] == "scripted"
    assert "request_commit" in {t["function"]["name"] for t in bodies[0]["tools"]}
    assert "ABC Bank" in bodies[1]["messages"][-1]["content"]
    async with AsyncSessionLocal() as db:
        row = (await db.execute(select(AssistantQuery))).scalar_one()
    assert row.params == {"requests": 2, "tool_calls": 1, "tokens_in": 20, "tokens_out": 10}
