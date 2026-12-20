"""The eval cases and their scoring (scripts/agent_eval.py), without a model: the numbers it prints decide which model is
used, so a wrong answer must count as wrong."""

import os
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.services.agents import runtime
from app.services.agents.capture.draft import Draft, DraftItem
from app.services.reference import load_config
from scripts import agent_eval as ev
from tests.agent_eval import world

TODAY = date.today()


@pytest.fixture
async def company(monkeypatch):
    monkeypatch.setattr(settings, "agent_model", "gold")
    runtime.get_model.cache_clear()
    await world.build()


async def test_every_case_can_be_answered(company):
    cases = ev.load("capture")
    assert len(cases) >= 40 and len({c["id"] for c in cases}) == len(cases)
    score = await ev.run_capture(cases, gold=True, today=TODAY)
    assert score.failures == [] and (score.found, score.asked, score.wrong) == (score.expected, score.to_ask, 0)
    result = await ev.run_review(ev.load("review"), gold=True, today=TODAY)
    assert result["hit"] == result["flagged"] == result["high"] > 0 and result["reviewed"] == result["deals"]


async def test_wrong_answers_count_as_wrong(company):
    case = {"id": "x", "text": "", "expect": [
        {"lead": {"name": "~chatbot", "sbu": "Digital", "value": 5}, "missing": ["account"], "absent": ["lead_source"]}]}
    async with AsyncSessionLocal() as db:
        cfg = await load_config(db)

    def judged(*items: DraftItem) -> ev.Score:
        score = ev.Score()
        ev.judge(cfg, case, Draft(items=list(items)), TODAY, score, None)
        return score

    bad = judged(DraftItem(key="a", entity="lead", fields={"name": "Portal", "sbu": "Digital", "lead_source": "Referral"}))
    assert (bad.found, bad.expected, bad.wrong, bad.given, bad.asked, bad.perfect) == (1, 3, 2, 3, 0, 0)
    nothing = judged()
    assert (nothing.found, nothing.expected, nothing.records_ok) == (0, 3, 0)
    extra = judged(DraftItem(key="a", entity="lead", fields={"name": "Chatbot", "sbu": "Digital", "value": "5"}),
                   DraftItem(key="b", entity="task", fields={"title": "Invented"}))
    assert (extra.found, extra.wrong, extra.records_ok) == (3, 1, 0)


def test_only_a_temporary_database(monkeypatch):
    monkeypatch.setattr(settings, "database_url", "postgresql+asyncpg://host/crm")
    with pytest.raises(SystemExit):
        world.allow_sqlite_only()
    # run as a script it picks its own file, whatever DATABASE_URL says
    env = {**os.environ, "DATABASE_URL": "postgresql+asyncpg://nobody@127.0.0.1:1/none"}
    out = subprocess.run([sys.executable, "-c", "import scripts.agent_eval; from app.core.config import settings; print(settings.database_url)"],
                         cwd=Path(__file__).parents[1], env=env, capture_output=True, text=True, timeout=120)
    assert out.stdout.startswith("sqlite+aiosqlite:///") and "agent_eval.db" in out.stdout, out.stderr


def test_the_agent_library_contacts_nobody():
    assert os.environ["PYDANTIC_AI_NO_VERSION_CHECK"] == "1"
