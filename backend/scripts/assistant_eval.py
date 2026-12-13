"""Ask CRMpulse routing eval (docs/AI_ASSISTANT.md 10): runs tests/assistant_eval/questions.yaml through the configured
LLM (or --provider stub) exactly as /ask routes a question (same prompt, schema, validation and one retry) and prints
the accuracy per question type. Use it to choose the model and tune the prompt; it is not part of pytest.

It needs no database: the prompt's allowed names come from the questions file. It sends only the questions and the
prompt to the model, never CRM data.

Run from backend/:  python -m scripts.assistant_eval [--provider stub] [--file ...] [--show-failures]
"""

import argparse
import asyncio
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

import yaml

from app.core.config import settings
from app.services.assistant import catalog, engine, prompt
from app.services.assistant.llm import factory
from app.services.assistant.schema import build_route_schema
from app.schemas.enums import AssistantStatus

DEFAULT_FILE = Path(__file__).resolve().parents[1] / "tests" / "assistant_eval" / "questions.yaml"


def _get(params: dict[str, Any], path: str) -> Any:
    value: Any = params
    for part in path.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(part)
    return value


def _same(got: Any, want: Any) -> bool:
    if isinstance(want, list):
        return isinstance(got, list) and {str(x).lower() for x in got} == {str(x).lower() for x in want}
    if isinstance(want, bool) or isinstance(got, bool):
        return bool(got) == bool(want)
    if isinstance(want, int) and not isinstance(want, bool):
        return str(got) == str(want)
    return got is not None and str(got).strip().lower() == str(want).strip().lower()


async def route_one(question: str, system: str, schema, codes: list[str]) -> tuple[str | None, dict, bool, str | None]:
    """(type, params, also_asked, error code) as /ask would route it."""
    out = engine.Outcome(status=AssistantStatus.FAILED)
    validated = await engine._route_with_retry(question, system, schema, codes, out)  # the production path
    if validated is None:
        return None, {}, False, out.error_code
    return validated.route.type.value, validated.route.params, validated.also_asked, None


async def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--file", type=Path, default=DEFAULT_FILE)
    ap.add_argument("--provider", choices=["openai_compat", "anthropic", "stub"], help="override AI_PROVIDER")
    ap.add_argument("--show-failures", action="store_true", help="list every miss with what the router returned")
    args = ap.parse_args()

    if args.provider:
        settings.ai_provider = args.provider
    factory.get_llm_client.cache_clear()
    client = factory.get_llm_client()
    data = yaml.safe_load(args.file.read_text(encoding="utf-8"))
    today = date.fromisoformat(str(data["today"]))
    view = data.get("view", "manager")
    names = {"today": today.isoformat(), "asker_view": view, **data["names"]}
    codes = list(names.get("classifications", {}))
    system = prompt.prompt_from_names(names, view, today)
    schema = build_route_schema(catalog.schema_entries(), codes)

    print(f"Provider {client.provider} · model {client.model} · prompt {prompt.PROMPT_VERSION} · "
          f"{len(data['questions'])} questions\n")
    by_type: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])  # total, type right, type + params right
    failures: list[str] = []
    for item in data["questions"]:
        want_type, expect = item["type"], item.get("expect") or {}
        got_type, params, also, error = await route_one(item["q"], system, schema, codes)
        stats = by_type[want_type]
        stats[0] += 1
        type_ok = got_type == want_type
        wrong = [] if type_ok else [f"type {got_type or error}"]
        if type_ok:
            stats[1] += 1
            for path, want in expect.items():
                got = also if path == "also_asked" else _get(params, path)
                if not _same(got, want):
                    wrong.append(f"{path}={got!r} (want {want!r})")
            if not wrong:
                stats[2] += 1
        if wrong:
            failures.append(f"  ✗ [{want_type}] {item['q']}\n      {'; '.join(wrong)}\n      params {params}")

    width = max(map(len, by_type))
    print(f"{'type':<{width}}  questions  type ok   type+params ok")
    totals = [0, 0, 0]
    for key, (n, t, full) in by_type.items():
        totals = [totals[0] + n, totals[1] + t, totals[2] + full]
        print(f"{key:<{width}}  {n:>9}  {t / n:>7.0%}   {full / n:>14.0%}")
    n, t, full = totals
    print(f"{'overall':<{width}}  {n:>9}  {t / n:>7.0%}   {full / n:>14.0%}")
    if failures and args.show_failures:
        print(f"\nMisses ({len(failures)}):")
        print("\n".join(failures))
    elif failures:
        print(f"\n{len(failures)} misses; --show-failures lists them.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
