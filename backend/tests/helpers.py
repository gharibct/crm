"""Payload builders shared by the CRM tests (ids come from conftest.seeded_db)."""

from datetime import date, timedelta


def opp_payload(ids, **overrides) -> dict:
    body = {
        "name": "ABC Bank – GenAI Assistant",
        "account_id": str(ids["account"]),
        "org_unit_id": str(ids["unit_a"]),
        "value": 20_000_000,
        "currency": "INR",
        "stage_id": str(ids["stage:Prospecting"]),
        "dimensions": {str(ids["dim:Geography"]): str(ids["val:Middle East"])},
    }
    body.update(overrides)
    return body


async def create_opp(c, ids, **overrides) -> dict:
    resp = await c.post("/api/v1/opportunities", json=opp_payload(ids, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


def fy_quarter_date(ids_fy_start: date, quarter: int, day: int = 15) -> date:
    """A date inside quarter 1..4 of the FY starting on ids_fy_start."""
    month_index = ids_fy_start.month - 1 + 3 * (quarter - 1)
    return date(ids_fy_start.year + month_index // 12, month_index % 12 + 1, day)


def current_fy_start(today: date | None = None) -> date:
    today = today or date.today()
    return date(today.year if today.month >= 4 else today.year - 1, 4, 1)


async def win(c, opp_id: str, ids, effective: date | None = None) -> dict:
    resp = await c.post(
        f"/api/v1/opportunities/{opp_id}/stage",
        json={"stage_id": str(ids["stage:Closed Won"]), "effective_date": (effective or date.today()).isoformat()},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def yesterday() -> date:
    return date.today() - timedelta(days=1)
