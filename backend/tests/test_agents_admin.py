"""AI agents: switches, permissions and configuration defaults (docs/AI_AGENTS.md sections 3 and 4)."""

from sqlalchemy import select

from app.core.config import Settings, settings
from app.core.db import AsyncSessionLocal
from app.core.permissions import DEFAULT_ROLE_PERMISSIONS
from app.models.audit import UserActivityLog

URL = "/api/v1/agents/admin"
SWITCHES = ("capture_agent_enabled", "review_agent_enabled", "email_channel_enabled")


def test_everything_is_off_by_default(monkeypatch):
    for name in ("AGENTS_ENABLED", "MAIL_ENABLED"):
        monkeypatch.delenv(name, raising=False)
    fresh = Settings(_env_file=None)
    assert not fresh.agents_enabled and not fresh.mail_enabled and fresh.mail_domain_list == []
    for role, codes in DEFAULT_ROLE_PERMISSIONS.items():
        assert not codes & {"agent.capture", "agent.review"}, role


def test_domain_list_normalises():
    assert Settings(_env_file=None, mail_allowed_domains=" Example.com, @b.org ,").mail_domain_list == ["example.com", "b.org"]


async def test_admin_switches(admin, seller, monkeypatch):
    monkeypatch.setattr(settings, "agent_api_key", "sk-secret")
    monkeypatch.setattr(settings, "mail_client_secret", "graph-secret")
    assert (await seller.get(URL)).status_code == 403
    assert (await seller.put(URL, json={"capture_agent_enabled": True})).status_code == 403
    body = (await admin.get(URL)).json()
    assert [body[s] for s in SWITCHES] == [False] * 3 and not body["agents_enabled"] and not body["mail_enabled"]

    resp = await admin.put(URL, json={"capture_agent_enabled": True})
    assert resp.status_code == 200 and [resp.json()[s] for s in SWITCHES] == [True, False, False]
    assert "secret" not in resp.text
    await admin.put(URL, json={"capture_agent_enabled": True})  # no change: no second audit row
    async with AsyncSessionLocal() as db:
        rows = list((await db.execute(select(UserActivityLog).where(UserActivityLog.action == "agents.toggle"))).scalars())
    assert [r.details for r in rows] == [{"changes": {"capture_agent_enabled": [False, True]}}]
