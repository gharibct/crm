"""Ask CRMpulse LLM layer (docs/AI_ASSISTANT.md 8.2): request bodies per provider and output mode, response parsing,
failures. No network: httpx.MockTransport stands in for the model server."""

import json

import httpx
import pytest

from app.services.assistant.llm.anthropic import AnthropicClient
from app.services.assistant.llm.base import AssistantError
from app.services.assistant.llm.openai_compat import OpenAICompatClient
from app.services.assistant.llm.stub import NAMES_MARKER, StubClient, route_question
from app.services.assistant.params import AccountSnapshotParams, PipelineParams, SalesPerformanceParams
from app.services.assistant.schema import SchemaEntry, build_route_schema

ENTRIES = [SchemaEntry("sales_performance", "Won sales or revenue.", SalesPerformanceParams),
           SchemaEntry("pipeline", "Open pipeline.", PipelineParams),
           SchemaEntry("account_snapshot", "One account.", AccountSnapshotParams)]
SCHEMA = build_route_schema(ENTRIES, ["SBU"])


def _openai(handler, mode: str = "json_schema", api_key: str = "k") -> tuple[OpenAICompatClient, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client = OpenAICompatClient(base_url="http://gpu:8000/v1/", api_key=api_key, model="qwen", output_mode=mode,
                                timeout=5, transport=httpx.MockTransport(record))
    return client, seen


def _chat(message: dict) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": message}]})


def test_schema_is_strict_and_generated_from_the_params_models():
    root = SCHEMA.json_schema
    assert root["required"] == ["route", "also_asked"] and root["additionalProperties"] is False
    variants = root["properties"]["route"]["anyOf"]
    assert [v["properties"]["type"]["enum"] for v in variants] == [["sales_performance"], ["pipeline"], ["account_snapshot"]]
    s1 = variants[0]["properties"]["params"]
    # Every property required (optional ones nullable), no $refs, defaults or titles left.
    assert set(s1["required"]) == set(s1["properties"]) and s1["additionalProperties"] is False
    text = json.dumps(root)
    assert "$ref" not in text and '"default"' not in text and '"title"' not in text
    # group_by and the classification code are narrowed to the configured codes.
    group_enum = next(m for m in s1["properties"]["group_by"]["anyOf"] if m.get("type") == "string")["enum"]
    assert "salesperson" in group_enum and "SBU" in group_enum
    assert SCHEMA.tools[2].parameters["required"] == ["account"]


async def test_openai_json_schema_mode_request_and_parse():
    route = {"route": {"type": "pipeline", "params": {"measure": None}}, "also_asked": False}
    client, seen = _openai(lambda r: _chat({"content": "```json\n" + json.dumps(route) + "\n```"}))
    result = await client.route("system text", "What's in my pipeline?", SCHEMA)
    assert result.raw == {"type": "pipeline", "params": {"measure": None}}
    assert (result.provider, result.model) == ("openai_compat", "qwen")
    req = seen[0]
    assert str(req.url) == "http://gpu:8000/v1/chat/completions" and req.headers["Authorization"] == "Bearer k"
    body = json.loads(req.content)
    assert body["temperature"] == 0 and body["max_tokens"] == 400 and body["model"] == "qwen"
    assert body["messages"][0] == {"role": "system", "content": "system text"}
    assert body["response_format"]["type"] == "json_schema"
    assert body["response_format"]["json_schema"]["strict"] is True
    assert body["response_format"]["json_schema"]["schema"] == SCHEMA.json_schema
    assert "tools" not in body


async def test_openai_tools_mode_request_and_parse():
    calls = [{"function": {"name": "account_snapshot", "arguments": json.dumps({"account": "Acme"})}},
             {"function": {"name": "pipeline", "arguments": "{}"}}]
    client, seen = _openai(lambda r: _chat({"content": None, "tool_calls": calls}), mode="tools", api_key="")
    result = await client.route("s", "Tell me about Acme and my pipeline", SCHEMA)
    assert result.raw == {"type": "account_snapshot", "params": {"account": "Acme"}, "also_asked": True}
    body = json.loads(seen[0].content)
    assert body["tool_choice"] == "required" and "response_format" not in body
    assert [t["function"]["name"] for t in body["tools"]] == ["sales_performance", "pipeline", "account_snapshot"]
    assert "Authorization" not in seen[0].headers  # local Ollama: no key


async def test_openai_corrections_and_failures():
    client, seen = _openai(lambda r: _chat({"content": "not json"}))
    with pytest.raises(AssistantError) as err:
        await client.route("s", "q", SCHEMA, correction="params.period: bad")
    assert err.value.code == "NOT_UNDERSTOOD"
    assert "params.period: bad" in json.loads(seen[0].content)["messages"][1]["content"]

    def timeout(request):
        raise httpx.ReadTimeout("slow", request=request)

    client, _ = _openai(timeout)
    with pytest.raises(AssistantError) as err:
        await client.route("s", "q", SCHEMA)
    assert err.value.code == "LLM_UNAVAILABLE"
    client, _ = _openai(lambda r: httpx.Response(503))
    with pytest.raises(AssistantError) as err:
        await client.route("s", "q", SCHEMA)
    assert err.value.code == "LLM_UNAVAILABLE"


async def test_openai_health_checks_the_model_is_served():
    client, seen = _openai(lambda r: httpx.Response(200, json={"data": [{"id": "qwen"}]}))
    assert (await client.health()).ok and str(seen[0].url) == "http://gpu:8000/v1/models"
    client, _ = _openai(lambda r: httpx.Response(200, json={"data": [{"id": "other"}]}))
    health = await client.health()
    assert not health.ok and "qwen" in health.detail

    def refused(request):
        raise httpx.ConnectError("refused", request=request)

    client, _ = _openai(refused)
    assert not (await client.health()).ok


async def test_anthropic_request_and_parse():
    seen: list[httpx.Request] = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"content": [{"type": "text", "text": "ok"},
                                                     {"type": "tool_use", "name": "pipeline", "input": {"funnel": ["L1"]}}]})

    client = AnthropicClient(base_url="http://localhost:8000/v1", api_key="sk", model="claude-haiku-5-5", timeout=5,
                             transport=httpx.MockTransport(handler))
    result = await client.route("system", "Commit for my team", SCHEMA)
    assert result.raw == {"type": "pipeline", "params": {"funnel": ["L1"]}}
    req = seen[0]
    # A non-Anthropic AI_BASE_URL (the vLLM default) is not used for Anthropic.
    assert str(req.url) == "https://api.anthropic.com/v1/messages"
    assert req.headers["x-api-key"] == "sk" and req.headers["anthropic-version"]
    body = json.loads(req.content)
    assert body["system"] == "system" and body["tool_choice"] == {"type": "any"} and body["max_tokens"] == 400
    assert body["tools"][0] == {"name": "sales_performance", "description": "Won sales or revenue.",
                                "input_schema": SCHEMA.tools[0].parameters}


async def test_stub_routes_by_keywords_with_the_prompt_names():
    names = {"financial_years": ["FY26-27"], "geographies": ["Middle East"], "regions": ["UAE"],
             "classifications": {"SBU": ["Digital"]}, "lead_sources": ["LinkedIn"], "lead_types": []}
    system = f"rules...\n{NAMES_MARKER}\n{json.dumps(names)}\n"
    assert route_question("Delete all my leads", system)["type"] == "unsupported"
    assert route_question("How am I doing?", system)["type"] == "my_summary"
    assert route_question("Tell me about acme", system) == {"type": "account_snapshot", "params": {"account": "acme"}}
    leads = route_question("How many leads did we get from LinkedIn this quarter?", system)["params"]
    assert leads["lead_source"] == "LinkedIn" and leads["period"]["relative"] == "this_quarter" and leads["status"] == "any"
    s1 = route_question("Revenue by region this year", system)
    assert s1["type"] == "sales_performance" and s1["params"]["measure"] == "revenue"
    assert s1["params"]["group_by"] == "region" and s1["params"]["period"]["relative"] == "this_fy"
    s2 = route_question("What's in my team's pipeline for next quarter in UAE?", system)
    assert s2["type"] == "pipeline" and s2["params"]["who"]["kind"] == "my_team" and s2["params"]["region"] == "UAE"
    assert (await StubClient().health()).ok
