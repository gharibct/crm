"""Payload builders shared by the CRM tests (ids come from conftest.seeded_db)."""

from datetime import date, timedelta

API = "/api/v1"


def lead_payload(ids, stage: str = "Identified", **overrides) -> dict:
    """A lead on ABC Bank with the mandatory SBU classification."""
    body = {
        "name": "ABC Bank – GenAI Assistant",
        "account_id": str(ids["account"]),
        "sub_stage_id": str(ids[f"stage:{stage}"]),
        "currency": "USD",
        "provisional_value": 100_000,
        "geography_id": str(ids["geo:ME"]),
        "region_id": str(ids["reg:UAE"]),
        "classifications": {str(ids["cls:SBU"]): str(ids["val:DIGITAL"])},
        # A record without a next step needs attention (attention_flags).
        "next_step": "Schedule a discovery call",
    }
    body.update(overrides)
    return body


def line(ids, value: float | None = 100_000, *, sbu: str = "DIGITAL", offering: str | None = "GENAI",
         product: str | None = None, **extra) -> dict:
    """One opportunity line: Services with a Service Offering, or Product when `product` is given."""
    body = {"sbu_value_id": str(ids[f"val:{sbu}"]), "description": "GenAI assistant rollout", "line_value": value}
    if product:
        body.update(item_type="Product", product_value_id=str(ids[f"val:{product}"]))
    else:
        body.update(item_type="Services", offering_value_id=str(ids[f"val:{offering}"]))
    body.update(extra)
    return body


def opportunity_payload(ids, stage: str = "Opportunity Identification", **overrides) -> dict:
    """Created directly as an Opportunity: needs a business requirement and at least one line (its SBU and value).
    `provisional_value=` is a shortcut for the single line's value."""
    value = overrides.pop("provisional_value", 100_000)
    body = lead_payload(ids, bant_need="Automate customer service")
    del body["provisional_value"]
    body["classifications"] = {}  # SBU is on the lines
    body["sub_stage_id"] = str(ids[f"stage:{stage}"])
    body["line_items"] = [line(ids, value)]
    # Required on every new opportunity (decision 2026-12-02): it dates the system revenue row.
    body["expected_close_date"] = date.today().isoformat()
    body.update(overrides)
    return body


async def create_lead(c, ids, stage: str = "Identified", **overrides) -> dict:
    resp = await c.post(f"{API}/leads", json=lead_payload(ids, stage, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


async def create_opportunity(c, ids, stage: str = "Opportunity Identification", **overrides) -> dict:
    resp = await c.post(f"{API}/opportunities", json=opportunity_payload(ids, stage, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


def fy_date(month: int, years_on: int = 0) -> str:
    """The 15th of month 1-12 (April = 1) of the current financial year, or `years_on` years later."""
    start = current_fy_start()
    year, index = divmod(start.month - 1 + month - 1, 12)
    return date(start.year + years_on + year, index + 1, 15).isoformat()


async def first_line_id(c, opp_id: str) -> str:
    return (await c.get(f"{API}/opportunities/{opp_id}/line-items")).json()[0]["id"]


async def unschedule(c, opp: dict) -> dict:
    """Removes the opportunity's revenue rows straight in the database, like a legacy (imported) deal without a
    schedule: the revenue-based pipeline shows it as "Not scheduled" (decision 2026-12-02). Through the API the
    system would put a row back (revenue always equals the value, decision 2026-12-03)."""
    from uuid import UUID

    from sqlalchemy import delete

    from app.core.db import AsyncSessionLocal
    from app.models.opportunity import OpportunityRevenueTerm

    async with AsyncSessionLocal() as db:
        await db.execute(delete(OpportunityRevenueTerm).where(OpportunityRevenueTerm.opportunity_id == UUID(opp["id"])))
        await db.commit()
    return opp


async def attach_po(c, opp_id: str, po_number: str = "PO-TEST-1") -> dict:
    """Upload a PO / Contract file to the opportunity; returns the Closed Won fields that point at it."""
    up = await c.post(f"{API}/attachments/opportunity/{opp_id}", files={"file": ("po.pdf", b"%PDF-1.4", "application/pdf")})
    return {"po_number": po_number, "po_attachment_id": up.json()["id"] if up.status_code == 201 else None}


async def move(c, opp_id: str, ids, stage: str, effective: date | None = None, **extra):
    """Opportunity stage change. Closed Won needs a PO / Contract (decision 2026-12-03): one is attached unless the
    test passes its own po_number / po_attachment_id."""
    if stage.startswith("Closed Won") and not {"po_number", "po_attachment_id"} & extra.keys():
        extra = {**await attach_po(c, opp_id), **extra}
    return await c.post(
        f"{API}/opportunities/{opp_id}/transition",
        json={"sub_stage_id": str(ids[f"stage:{stage}"]), "effective_date": (effective or date.today()).isoformat(), **extra},
    )


async def move_lead(c, lead_id: str, ids, stage: str, effective: date | None = None, **extra):
    return await c.post(
        f"{API}/leads/{lead_id}/transition",
        json={"sub_stage_id": str(ids[f"stage:{stage}"]), "effective_date": (effective or date.today()).isoformat(), **extra},
    )


async def convert(c, lead_id: str, ids, stage: str = "Opportunity Identification", **extra):
    """The first line defaults to Services / GenAI Assistant; its SBU and value come from the lead."""
    body = {"sub_stage_id": str(ids[f"stage:{stage}"]), "expected_close_date": date.today().isoformat(),
            "first_line": {"item_type": "Services", "offering_value_id": str(ids["val:GENAI"])}, **extra}
    return await c.post(f"{API}/leads/{lead_id}/convert", json=body)


async def win(c, opp_id: str, ids, effective: date | None = None, stage: str = "Closed Won") -> dict:
    resp = await move(c, opp_id, ids, stage, effective=effective)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def lose(c, opp_id: str, ids, effective: date | None = None, reason: str = "No budget") -> dict:
    resp = await move(c, opp_id, ids, "Closed Lost", effective=effective, loss_reason_id=str(ids[f"LOSS_REASON:{reason}"]))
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


def current_month(today: date | None = None) -> int:
    """Today's month of the financial year, 1..12 (targets are monthly)."""
    today = today or date.today()
    start = current_fy_start(today)
    return (today.year - start.year) * 12 + today.month - start.month + 1


def first_month(quarter: int) -> int:
    """The FY month that opens a quarter: a single target there makes the quarter's target that figure."""
    return 3 * quarter - 2


def yesterday() -> date:
    return date.today() - timedelta(days=1)
