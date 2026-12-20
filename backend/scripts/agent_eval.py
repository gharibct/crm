"""Evals of the AI agents against the configured model (AGENT_* in .env): use them to choose AGENT_MODEL
(docs/AI_AGENTS.md section 13). Not part of pytest, except that `--gold` is: it checks the cases themselves.

Capture: each message of tests/agent_eval/capture/*.yaml goes through the real agent in a made-up company. Prints field
accuracy (expected values found), missing-field recall (asked for what the text leaves out) and the wrong-value rate
(values that are wrong or not in the text). Review: precision and recall of the high-risk flag.

It ALWAYS works on its own temporary SQLite file, never on DATABASE_URL. The model gets invented data only, but every
run costs tokens.

Run from backend/:  python -m scripts.agent_eval [--only capture|review] [--case ID] [--model NAME] [--show-failures]
                    python -m scripts.agent_eval --gold      (no model: plays the expected answers)
"""

import os
import re
import sys
import tempfile
from pathlib import Path

if "app.core.config" not in sys.modules:  # under pytest, conftest has already chosen a temporary database
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{Path(tempfile.mkdtemp()).as_posix()}/agent_eval.db"
    os.environ["ENABLE_SCHEDULER"] = "false"

import argparse  # noqa: E402
import asyncio  # noqa: E402
import json  # noqa: E402
from calendar import monthrange  # noqa: E402
from contextlib import nullcontext  # noqa: E402
from dataclasses import dataclass, field  # noqa: E402
from datetime import date, timedelta  # noqa: E402
from typing import Any  # noqa: E402
from uuid import uuid4  # noqa: E402

import yaml  # noqa: E402
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart  # noqa: E402
from pydantic_ai.models.function import FunctionModel  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.api.deps import build_scope  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.core.db import AsyncSessionLocal  # noqa: E402
from app.models.users import User  # noqa: E402
from app.schemas.enums import AssistantChannel, DraftEntity, ReviewRisk  # noqa: E402
from app.services.agents import runtime  # noqa: E402
from app.services.agents.capture import service  # noqa: E402
from app.services.agents.capture.agent import PROMPT_VERSION, capture_agent  # noqa: E402
from app.services.agents.capture.draft import Draft, DraftItem  # noqa: E402
from app.services.agents.capture.fields import Kind, fields_of  # noqa: E402
from app.services.agents.review import agent as review  # noqa: E402
from app.services.agents.review.collect import Deal  # noqa: E402
from app.services.agents.runtime import AgentFailed, Users  # noqa: E402
from app.services.reference import ConfigSnapshot, load_config  # noqa: E402
from tests.agent_eval import world  # noqa: E402

FILES = Path(__file__).resolve().parents[1] / "tests" / "agent_eval"
_DATE = re.compile(r"\{([+-]\d+|friday|eom)\}")
_REFERENCES = {Kind.ACCOUNT, Kind.CONTACTS, Kind.LEAD, Kind.OPPORTUNITY, Kind.PERSON}  # shown as "code · name"


def day(token: str, today: date) -> date:
    if token == "friday":
        return today + timedelta(days=(4 - today.weekday()) % 7 or 7)
    if token == "eom":
        return today.replace(day=monthrange(today.year, today.month)[1])
    return today + timedelta(days=int(token))


def dated(value: Any, today: date, *, iso: bool) -> Any:
    """Fills in {+3} and the like, also inside lists and dicts."""
    if isinstance(value, dict):
        return {k: dated(v, today, iso=iso) for k, v in value.items()}
    if isinstance(value, list):
        return [dated(v, today, iso=iso) for v in value]
    if not isinstance(value, str):
        return value
    return _DATE.sub(lambda m: day(m[1], today).isoformat() if iso else f"{day(m[1], today).day} {day(m[1], today):%B %Y}", value)


def load(kind: str) -> list[dict[str, Any]]:
    return [case for path in sorted((FILES / kind).glob("*.yaml")) for case in yaml.safe_load(path.read_text(encoding="utf-8"))]


# --- capture ----------------------------------------------------------------------------------------------------------


@dataclass
class Want:
    entity: str
    fields: dict[str, Any]
    missing: list[str]
    absent: list[str]


def wants(case: dict[str, Any], today: date) -> list[Want]:
    out = []
    for item in dated(case["expect"], today, iso=True):
        entity = next(k for k in item if k not in ("missing", "absent"))
        out.append(Want(DraftEntity(entity).value, item[entity], item.get("missing", []), item.get("absent", [])))
    return out


@dataclass
class Score:
    cases: int = 0
    perfect: int = 0
    records_ok: int = 0  # exactly the expected records, no more and no less
    expected: int = 0
    found: int = 0
    asked: int = 0
    to_ask: int = 0
    given: int = 0  # values the model set whose right answer is known
    wrong: int = 0
    failures: list[str] = field(default_factory=list)


def _same(want: Any, seen: list[Any], kind: Kind | None) -> bool:
    if isinstance(want, list):
        return any(_same(w, seen, kind) for w in want)
    if isinstance(want, int | float):
        for s in seen:
            try:
                if float(str(s).replace(",", "")) == float(want):
                    return True
            except ValueError:
                continue
        return False
    text, loose = str(want).lower(), str(want).startswith("~") or kind in _REFERENCES
    text = text.lstrip("~")
    if kind in (Kind.DATE, Kind.DATETIME):
        return any(str(s).startswith(text) for s in seen)
    return any(text in str(s).lower() if loose else text == str(s).strip().lower() for s in seen)


def _seen(item: DraftItem, name: str, key: str) -> list[Any]:
    """The value as the model wrote it, as shown, and as it would be saved."""
    values = [item.fields.get(name), *(r.value for r in item.rows if r.field == name), item.payload.get(key)]
    return [v for v in values if v not in (None, "")]


def compare(cfg: ConfigSnapshot, want: Want, item: DraftItem) -> tuple[list[str], list[str], list[str], int]:
    """(expected fields not found, wrong values, fields not asked for, values judged)."""
    specs = {f.name: f for f in fields_of(cfg, item.entity)}
    lost, wrong, judged = [], [], 0
    for name, value in want.fields.items():
        spec = specs.get(re.sub(r"^line_\d_", "", name))
        seen = _seen(item, name, spec.key if spec else name)
        judged += name in item.fields
        if not _same(value, seen, spec.kind if spec else None):
            lost.append(f"{name}={seen[:1] or None} (want {value!r})")
            if name in item.fields:
                wrong.append(name)
    for name in want.absent:
        if name in item.fields:
            judged += 1
            wrong.append(f"{name}={item.fields[name]!r} is not in the text")
    asked = {m.field for m in item.missing} | {q.field for q in item.questions}
    return lost, wrong, [m for m in want.missing if m not in asked], judged


def judge(cfg: ConfigSnapshot, case: dict[str, Any], draft: Draft, today: date, score: Score, error: str | None) -> None:
    expected, left, notes = wants(case, today), list(draft.items), []
    score.cases += 1
    same_records = sorted(w.entity for w in expected) == sorted(i.entity.value for i in left)
    score.records_ok += same_records
    if not same_records:
        notes.append(f"records {[i.entity.value for i in left]} (want {[w.entity for w in expected]})")
    for want in expected:
        score.expected += len(want.fields)
        score.to_ask += len(want.missing)
        same = [i for i in left if i.entity.value == want.entity]
        if not same:
            continue  # every field of it counts as not found
        best = min(same, key=lambda i: len(compare(cfg, want, i)[0]))
        left.remove(best)
        lost, wrong, unasked, judged = compare(cfg, want, best)
        score.found += len(want.fields) - len(lost)
        score.asked += len(want.missing) - len(unasked)
        score.given += judged
        score.wrong += len(wrong)
        notes += [*lost, *(w for w in wrong if " is not in " in w), *(f"did not ask for {m}" for m in unasked)]
    for extra in left:  # a record nobody asked for: all its values are wrong
        score.given += len(extra.fields)
        score.wrong += len(extra.fields)
    if error:
        notes.append(error)
    score.perfect += not notes
    if notes:
        score.failures.append(f"  ✗ {case['id']}\n      " + "\n      ".join(notes))


def _gold(case: dict[str, Any], today: date) -> FunctionModel:
    """Plays the expected draft, then stops."""
    calls = []
    for n, want in enumerate(wants(case, today)):
        fields = {k: v[0] if isinstance(v, list) else v.lstrip("~") if isinstance(v, str) else v for k, v in want.fields.items()}
        calls.append(ToolCallPart(tool_name="set_draft", args={"item_key": f"i{n}", "entity": want.entity, "fields": fields}))
    steps = [ModelResponse(parts=calls)] if calls else []
    return FunctionModel(lambda messages, info: steps.pop(0) if steps else ModelResponse(parts=[TextPart("Done.")]))


async def run_capture(cases: list[dict[str, Any]], *, gold: bool, today: date) -> Score:
    score = Score()
    for case in cases:
        async with AsyncSessionLocal() as db:
            user = (await db.execute(select(User).where(User.ldap_username == world.WRITER))).scalar_one()
            users, cfg, scope = Users(user.id, user.id), await load_config(db), await build_scope(db, user)
            row = await service.start(db, users, AssistantChannel.WEB)
            text = dated(case["text"], today, iso=False)
            with capture_agent.override(model=_gold(case, today)) if gold else nullcontext():
                row = await service.handle_message(db, scope, user, users, row, text)
            draft = service.draft_of(row)
            failed = draft.message if draft.message in (service.UNAVAILABLE, service.LIMIT) else None
            judge(cfg, case, draft, today, score, failed)
            await db.rollback()  # every case starts from the same data
    return score


# --- review -----------------------------------------------------------------------------------------------------------

DEFAULTS: dict[str, Any] = dict(
    account="Customer", funnel=None, close_date_moves=0, next_step=None, next_follow_up_date=None, qualification_remarks=None,
    hold_remarks=None, attention_flags=[])


def deals(cases: list[dict[str, Any]], today: date) -> list[Deal]:
    out = []
    for n, case in enumerate(cases, start=1):
        facts = {**DEFAULTS, **dated(case["facts"], today, iso=True)}
        for name in ("expected_close_date", "next_follow_up_date"):
            facts[name] = date.fromisoformat(facts[name]) if facts[name] else None
        acts = dated(case.get("activities", []), today, iso=True)
        out.append(Deal(id=uuid4(), owner_id=uuid4(), code=f"OPP-E-{n:03}", activities=acts,
                        last_activity_date=date.fromisoformat(acts[0]["date"]) if acts else None, **facts))
    return out


async def run_review(cases: list[dict[str, Any]], *, gold: bool, today: date) -> dict[str, int]:
    half = (len(cases) + 1) // 2  # the file lists the high ones first: shuffled like cards, so that a batch holds both
    cases = [cases[i // 2 + (i % 2) * half] for i in range(len(cases))]
    listed = deals(cases, today)
    high = {d.code for d, c in zip(listed, cases, strict=True) if c["high"]}

    def answer(messages, info) -> ModelResponse:
        batch = json.loads(messages[0].parts[0].content)["deals"]
        return ModelResponse(parts=[TextPart(json.dumps({"reviews": [
            {"code": d["code"], "risk": "high" if d["code"] in high else "none", "confidence": "high", "suggestions": [],
             "reasons": [{"text": "See the stage.", "evidence": "stage"}]} for d in batch]}))])

    out = dict.fromkeys(("deals", "reviewed", "hit", "flagged", "high"), 0)
    out["deals"], out["high"] = len(listed), len(high)
    async with AsyncSessionLocal() as db:
        user = (await db.execute(select(User).where(User.ldap_username == world.WRITER))).scalar_one()
        users = Users(user.id, user.id)
        for i in range(0, len(listed), review.BATCH):
            with review.review_agent.override(model=FunctionModel(answer)) if gold else nullcontext():
                try:
                    found = await review.review(db, users, listed[i:i + review.BATCH], today)
                except AgentFailed as exc:
                    print(f"  ✗ batch {i // review.BATCH + 1}: {exc}")
                    continue
            for deal, result, _ in found:
                out["reviewed"] += 1
                flagged = result.risk == ReviewRisk.HIGH
                out["flagged"] += flagged
                out["hit"] += flagged and deal.code in high
        await db.rollback()
    return out


# --- report -----------------------------------------------------------------------------------------------------------


def pct(part: int, total: int) -> str:
    return f"{part / total:.0%} ({part}/{total})" if total else "–"


def print_capture(s: Score, show: bool) -> None:
    print(f"Capture: {s.cases} messages\n"
          f"  right records            {pct(s.records_ok, s.cases)}\n"
          f"  field accuracy           {pct(s.found, s.expected)}\n"
          f"  missing-field recall     {pct(s.asked, s.to_ask)}\n"
          f"  wrong-value rate         {pct(s.wrong, s.given)}\n"
          f"  messages without a miss  {pct(s.perfect, s.cases)}")
    if s.failures:
        print("\n".join(s.failures) if show else f"  {len(s.failures)} with misses; --show-failures lists them.")


async def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--only", choices=["capture", "review"])
    ap.add_argument("--case", help="one capture case by id")
    ap.add_argument("--model", help="override AGENT_MODEL")
    ap.add_argument("--gold", action="store_true", help="no model: play the expected answers, to check the cases")
    ap.add_argument("--show-failures", action="store_true")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    if args.model:
        settings.agent_model = args.model
    if not args.gold and not settings.agent_model:
        print("AGENT_MODEL is not set: set AGENT_PROVIDER, AGENT_BASE_URL, AGENT_API_KEY and AGENT_MODEL, or use --gold.")
        return 2
    if args.gold:
        settings.agent_model = "gold"
    runtime.get_model.cache_clear()
    await world.build()
    today = date.today()
    print(f"Model {settings.agent_model} ({'no model' if args.gold else settings.agent_provider}) · capture prompt {PROMPT_VERSION}\n")
    if args.only != "review":
        cases = [c for c in load("capture") if args.case in (None, c["id"])]
        print_capture(await run_capture(cases, gold=args.gold, today=today), args.show_failures)
    if args.only != "capture" and not args.case:
        r = await run_review(load("review"), gold=args.gold, today=today)
        print(f"\nReview: {r['reviewed']} of {r['deals']} deals answered\n"
              f"  high-risk precision      {pct(r['hit'], r['flagged'])}\n  high-risk recall         {pct(r['hit'], r['high'])}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
