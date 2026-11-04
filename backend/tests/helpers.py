"""Payload builders shared by the CRM tests (ids come from conftest.seeded_db)."""

from datetime import date, timedelta

API = "/api/v1"


def si_payload(ids, **overrides) -> dict:
    """A Prospect on ABC Bank with the mandatory SBU classification."""
    body = {
        "name": "ABC Bank – GenAI Assistant",
        "account_id": str(ids["account"]),
        "main_status": "Prospect",
        "sub_stage_id": str(ids["stage:Identified"]),
        "currency": "USD",
        "provisional_value": 100_000,
        "geography_id": str(ids["geo:ME"]),
        "region_id": str(ids["reg:UAE"]),
        "classifications": {str(ids["cls:SBU"]): str(ids["val:DIGITAL"])},
        # A record without a next step needs attention (initiatives.attention_flags).
        "next_step": "Schedule a discovery call",
    }
    body.update(overrides)
    return body


def opportunity_payload(ids, stage: str = "Opportunity Identification", **overrides) -> dict:
    """Created directly as an Opportunity: needs a business requirement and a value."""
    return si_payload(ids, main_status="Opportunity", sub_stage_id=str(ids[f"stage:{stage}"]),
                      bant_need="Automate customer service", **overrides)


async def create_si(c, ids, **overrides) -> dict:
    resp = await c.post(f"{API}/initiatives", json=si_payload(ids, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


async def create_opportunity(c, ids, stage: str = "Opportunity Identification", **overrides) -> dict:
    resp = await c.post(f"{API}/initiatives", json=opportunity_payload(ids, stage, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


async def move(c, si_id: str, ids, stage: str, main_status: str = "Opportunity", effective: date | None = None, **extra):
    return await c.post(
        f"{API}/initiatives/{si_id}/transition",
        json={"main_status": main_status, "sub_stage_id": str(ids[f"stage:{stage}"]),
              "effective_date": (effective or date.today()).isoformat(), **extra},
    )


async def win(c, si_id: str, ids, effective: date | None = None, stage: str = "Closed Won") -> dict:
    resp = await move(c, si_id, ids, stage, effective=effective)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def lose(c, si_id: str, ids, effective: date | None = None, reason: str = "No budget") -> dict:
    resp = await move(c, si_id, ids, "Closed Lost", effective=effective, loss_reason_id=str(ids[f"LOSS_REASON:{reason}"]))
    assert resp.status_code == 200, resp.text
    return resp.json()


def current_fy_start(today: date | None = None) -> date:
    today = today or date.today()
    return date(today.year if today.month >= 4 else today.year - 1, 4, 1)


def fy_quarter_date(fy_start: date, quarter: int, day: int = 15) -> date:
    """A date inside quarter 1..4 of the FY starting on fy_start."""
    month_index = fy_start.month - 1 + 3 * (quarter - 1)
    return date(fy_start.year + month_index // 12, month_index % 12 + 1, day)


def current_quarter(today: date | None = None) -> int:
    today = today or date.today()
    start = current_fy_start(today)
    return ((today.year - start.year) * 12 + today.month - start.month) // 3 + 1


def yesterday() -> date:
    return date.today() - timedelta(days=1)
