"""The route schema the LLM is constrained by, generated from the params models (params.py) so it never drifts from
validation. Strict-mode friendly (OpenAI structured outputs, vLLM guided decoding): $refs inlined, every property
required (optional ones are nullable), no additional properties, no defaults or titles."""

import copy
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel

from app.services.assistant.llm.base import RouteSchema, RouteTool
from app.services.assistant.params import SALES_GROUP_BY

_DROP = ("title", "default", "discriminator")


@dataclass(frozen=True)
class SchemaEntry:
    key: str
    description: str
    params: type[BaseModel]


def _strict(node: Any, defs: dict[str, Any]) -> Any:
    if isinstance(node, list):
        return [_strict(n, defs) for n in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        return _strict(copy.deepcopy(defs[node["$ref"].rsplit("/", 1)[-1]]), defs)
    out = {k: _strict(v, defs) for k, v in node.items() if k not in _DROP and k != "$defs"}
    if out.get("type") == "object" or "properties" in out:
        out["type"] = "object"
        out.setdefault("properties", {})
        out["required"] = list(out["properties"])
        out["additionalProperties"] = False
    return out


def params_schema(model: type[BaseModel]) -> dict[str, Any]:
    raw = model.model_json_schema()
    return _strict(raw, raw.get("$defs", {}))


def _with_enum(prop: dict[str, Any], values: list[str]) -> None:
    """Narrow a nullable string property to `values` (keeps null)."""
    for member in prop.get("anyOf", []):
        if member.get("type") == "string":
            member["enum"] = values
    if prop.get("type") == "string":
        prop["enum"] = values


def build_route_schema(entries: list[SchemaEntry], classification_codes: list[str]) -> RouteSchema:
    variants, tools = [], []
    for entry in entries:
        params = params_schema(entry.params)
        props = params.get("properties", {})
        if "group_by" in props and entry.key == "sales_performance":
            _with_enum(props["group_by"], [*SALES_GROUP_BY, *classification_codes])
        if "classification" in props and classification_codes:
            for member in props["classification"].get("anyOf", [props["classification"]]):
                if "code" in member.get("properties", {}):
                    _with_enum(member["properties"]["code"], classification_codes)
        variants.append({
            "type": "object",
            "properties": {"type": {"type": "string", "enum": [entry.key]}, "params": params},
            "required": ["type", "params"],
            "additionalProperties": False,
        })
        tools.append(RouteTool(name=entry.key, description=entry.description, parameters=params))
    json_schema = {
        "type": "object",
        "properties": {
            "route": {"anyOf": variants},
            "also_asked": {"type": "boolean", "description": "true when the message asks more than one question."},
        },
        "required": ["route", "also_asked"],
        "additionalProperties": False,
    }
    return RouteSchema(json_schema=json_schema, tools=tools)
