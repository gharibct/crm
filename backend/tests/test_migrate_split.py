"""scripts.migrate_split_leads_opportunities: the unified Sales Initiative data moves into Leads and Opportunities
with the same ids, new codes, re-pointed references and a rebuilt Converted lead for an opportunity that was
promoted in place."""

import csv
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

from sqlalchemy import select, text

from app.core.db import AsyncSessionLocal, engine
from app.models.engagement import Activity
from app.models.lead import Lead, LeadClassificationValue, LeadHistory
from app.models.opportunity import Opportunity, OpportunityClassificationValue, OpportunityHistory, OpportunityLineItem
from app.models.sales_structure import ClassificationValue
from app.models.order import CustomerOrder
from scripts import migrate_split_leads_opportunities as mig

_OLD_DDL = [
    """CREATE TABLE sales_initiatives (id CHAR(32) PRIMARY KEY, code TEXT, name TEXT, account_id CHAR(32), main_status TEXT,
       sub_stage_id CHAR(32), stage_effective_date DATE, owner_id CHAR(32), sales_team_id CHAR(32), geography_id CHAR(32),
       region_id CHAR(32), lead_type_id CHAR(32), lead_source_id CHAR(32), business_category_id CHAR(32), currency TEXT,
       provisional_value NUMERIC, estimated_value NUMERIC, probability INTEGER, probability_overridden BOOLEAN,
       probability_justification TEXT, expected_close_date DATE, actual_close_date DATE, next_step TEXT,
       next_follow_up_date DATE, description TEXT, bant_budget TEXT, bant_authority TEXT, bant_need TEXT, bant_timeline TEXT,
       qualification_remarks TEXT, loss_reason_id CHAR(32), closure_remarks TEXT, on_hold BOOLEAN, hold_reason_id CHAR(32),
       hold_remarks TEXT, hold_resume_date DATE, disposition TEXT, disposition_remarks TEXT, disposition_date DATE,
       origin_initiative_id CHAR(32), origin_type TEXT, origin_at DATETIME, created_by CHAR(32), updated_by CHAR(32),
       created_at DATETIME, updated_at DATETIME)""",
    "CREATE TABLE initiative_classification_values (id CHAR(32), initiative_id CHAR(32), classification_id CHAR(32), value_id CHAR(32))",
    "CREATE TABLE initiative_contributors (id CHAR(32), initiative_id CHAR(32), user_id CHAR(32), role_id CHAR(32))",
    "CREATE TABLE initiative_contacts (id CHAR(32), initiative_id CHAR(32), contact_id CHAR(32))",
    "CREATE TABLE initiative_contact_roles (id CHAR(32), initiative_contact_id CHAR(32), role_id CHAR(32))",
    """CREATE TABLE initiative_line_items (id CHAR(32), initiative_id CHAR(32), line_number INTEGER, category_id CHAR(32),
       description TEXT, quantity NUMERIC, unit_price NUMERIC, line_value NUMERIC, revenue_stream_id CHAR(32), arr NUMERIC,
       remarks TEXT)""",
    """CREATE TABLE initiative_history (id CHAR(32), initiative_id CHAR(32), from_main_status TEXT, from_sub_stage_id CHAR(32),
       to_main_status TEXT, to_sub_stage_id CHAR(32), effective_date DATE, probability INTEGER, is_backward BOOLEAN,
       remarks TEXT, changed_by CHAR(32), recorded_at DATETIME)""",
    "ALTER TABLE activities ADD COLUMN initiative_id CHAR(32)",
    "ALTER TABLE tasks ADD COLUMN initiative_id CHAR(32)",
    "ALTER TABLE customer_orders ADD COLUMN initiative_id CHAR(32)",
]


async def test_migration_partitions_repoints_and_is_idempotent(seeded_db, tmp_path):
    ids = seeded_db
    now = datetime.now(UTC)
    last_year = now - timedelta(days=400)

    def si(code, status, stage, created, **extra):
        return {
            "id": uuid4(), "code": code, "name": code, "account_id": ids["account"], "main_status": status,
            "sub_stage_id": ids[f"stage:{stage}"], "stage_effective_date": created.date(), "owner_id": ids["seller"],
            "sales_team_id": None, "geography_id": None, "region_id": None, "lead_type_id": None,
            "lead_source_id": None, "business_category_id": None, "currency": "USD", "provisional_value": 50_000,
            "estimated_value": 50_000, "probability": 20, "probability_overridden": False, "probability_justification": None,
            "expected_close_date": None, "actual_close_date": None, "next_step": None, "next_follow_up_date": None,
            "description": None, "bant_budget": None, "bant_authority": None, "bant_need": "Need", "bant_timeline": None,
            "qualification_remarks": None, "loss_reason_id": None, "closure_remarks": None, "on_hold": False,
            "hold_reason_id": None, "hold_remarks": None, "hold_resume_date": None, "disposition": None,
            "disposition_remarks": None, "disposition_date": None, "origin_initiative_id": None, "origin_type": None,
            "origin_at": None, "created_by": ids["seller"], "updated_by": ids["seller"], "created_at": created,
            "updated_at": created, **extra,
        }

    lead = si("SI-2025-0002", "Lead", "Qualification", last_year)
    prospect = si("SI-2026-0001", "Prospect", "Identified", now)
    dropped = si("SI-2026-0002", "Lead", "Active Dialogue", now, disposition="Unqualified", disposition_date=date.today())
    promoted = si("SI-2025-0001", "Opportunity", "Solution Development", last_year - timedelta(days=1))
    split = si("SI-2026-0003", "Opportunity", "Solution Development", now, origin_initiative_id=promoted["id"],
               origin_type="Split", origin_at=now)
    rows = [lead, prospect, dropped, promoted, split]

    def hist(record, frm, to, stage, when):
        return {"id": uuid4(), "initiative_id": record["id"], "from_main_status": frm, "from_sub_stage_id": None,
                "to_main_status": to, "to_sub_stage_id": ids[f"stage:{stage}"], "effective_date": when.date(),
                "probability": 10, "is_backward": False, "remarks": None, "changed_by": ids["seller"], "recorded_at": when}

    history = [hist(lead, None, "Lead", "Qualification", last_year), hist(prospect, None, "Prospect", "Identified", now),
               hist(dropped, None, "Lead", "Active Dialogue", now),
               hist(promoted, None, "Lead", "Qualified", last_year - timedelta(days=1)),
               hist(promoted, "Lead", "Opportunity", "Solution Development", last_year),
               hist(split, None, "Opportunity", "Solution Development", now)]
    activity_id, order_id = uuid4(), uuid4()
    async with engine.begin() as conn:
        for ddl in _OLD_DDL:
            await conn.execute(text(ddl))
        await conn.execute(mig.SI.insert(), rows)
        await conn.execute(mig.IH.insert(), history)
        await conn.execute(mig.ICV.insert(), [{"id": uuid4(), "initiative_id": r["id"], "classification_id": ids["cls:SBU"],
                                               "value_id": ids["val:DIGITAL"]} for r in rows])
        await conn.execute(mig.ICV.insert(), [{"id": uuid4(), "initiative_id": promoted["id"], "classification_id": ids["cls:OFFERING"],
                                               "value_id": ids["val:MIGRATION"]}])
        await conn.execute(mig.ILI.insert(), [
            {"id": uuid4(), "initiative_id": promoted["id"], "line_number": 1, "category_id": ids["SALES_ITEM_CATEGORY:Hardware"],
             "description": "Servers", "quantity": None, "unit_price": None, "line_value": 30_000, "revenue_stream_id": None,
             "arr": None, "remarks": None},
            {"id": uuid4(), "initiative_id": lead["id"], "line_number": 1, "category_id": ids["SALES_ITEM_CATEGORY:Hardware"],
             "description": "Dropped", "quantity": None, "unit_price": None, "line_value": 1, "revenue_stream_id": None,
             "arr": None, "remarks": None}])
        await conn.execute(text("UPDATE sub_stages SET main_status = 'Prospect' WHERE name = 'Identified'"))
    async with AsyncSessionLocal() as db:
        db.add(Activity(id=activity_id, code="ACT-T-1", type_id=ids["ACTIVITY_TYPE:Phone Call"], purpose_id=None, subject="Call",
                        context_type="initiative", account_id=ids["account"], activity_at=now, owner_id=ids["seller"],
                        notes=None, follow_up_required=False, created_by=ids["seller"], created_at=now, updated_at=now))
        db.add(CustomerOrder(id=order_id, code="ORD-T-1", account_id=ids["account"], opportunity_id=None, customer_reference=None,
                             order_date=None, order_value=1, currency="USD", exchange_rate=1, order_value_usd=1, status="Draft", order_type="Current",
                             expected_completion_date=None, actual_completion_date=None, salesperson_id=None,
                             cancellation_reason=None, variance_reason=None, remarks=None, created_by=ids["seller"],
                             created_at=now, updated_at=now))
        await db.commit()
    async with engine.begin() as conn:
        await conn.execute(text("UPDATE activities SET initiative_id = :i WHERE code = 'ACT-T-1'"), {"i": lead["id"].hex})
        await conn.execute(text("UPDATE customer_orders SET initiative_id = :i WHERE code = 'ORD-T-1'"), {"i": promoted["id"].hex})
    ledger = tmp_path / "import_ledger.csv"
    with open(ledger, "w", newline="", encoding="utf-8") as fh:
        csv.writer(fh).writerows([["entity", "sf_id", "crm_id"], ["initiative", "00Q1", str(lead["id"])],
                                  ["initiative", "0061", str(promoted["id"])], ["account", "0011", str(ids["account"])]])

    dry = await mig.migrate(commit=False, ledger=ledger)
    assert dry["leads inserted"] == 4 and dry["opportunities inserted"] == 2  # 3 leads + 1 rebuilt
    async with AsyncSessionLocal() as db:
        assert (await db.execute(select(Lead))).first() is None  # dry run: rolled back

    report = await mig.migrate(commit=True, ledger=ledger)
    assert report["converted leads rebuilt from history"] == 1 and report["Prospect sub-stages -> Lead"] == 1
    async with AsyncSessionLocal() as db:
        leads = {x.legacy_code: x for x in (await db.execute(select(Lead))).scalars()}
        opps = {x.legacy_code: x for x in (await db.execute(select(Opportunity))).scalars()}
        # Same ids; codes per creation year, in creation order; the rebuilt lead keeps the opportunity's SI code.
        assert leads["SI-2025-0002"].id == lead["id"] and opps["SI-2025-0001"].id == promoted["id"]
        year, prev = now.year, last_year.year
        assert {x.code for x in leads.values()} == {f"LD-{prev}-0001", f"LD-{prev}-0002", f"LD-{year}-0001", f"LD-{year}-0002"}
        assert opps["SI-2025-0001"].code == f"OP-{prev}-0001" and opps["SI-2026-0003"].code == f"OP-{year}-0001"
        assert leads["SI-2026-0002"].status == "disqualified" and leads["SI-2026-0001"].status == "open"
        rebuilt = next(x for x in leads.values() if x.status == "converted")
        assert rebuilt.converted_opportunity_id == promoted["id"] and opps["SI-2025-0001"].lead_id == rebuilt.id
        assert rebuilt.sub_stage_id == ids["stage:Qualified"] and rebuilt.legacy_code == "SI-2025-0001"
        assert opps["SI-2026-0003"].origin_opportunity_id == promoted["id"]
        lead_history = (await db.execute(select(LeadHistory.lead_id))).scalars().all()
        assert sorted(map(str, lead_history)) == sorted(map(str, [lead["id"], prospect["id"], dropped["id"], rebuilt.id]))
        assert len((await db.execute(select(OpportunityHistory))).all()) == 2  # the pre-Opportunity row moved to the lead
        cls = (await db.execute(select(LeadClassificationValue.lead_id))).scalars().all()
        assert rebuilt.id in cls and len(cls) == 5  # 4 SBU rows + the rebuilt lead's offering
        # Opportunities: SBU / Offering moved onto the lines; one with no lines got one worth its value.
        assert (await db.execute(select(OpportunityClassificationValue))).first() is None
        lines = {(x.opportunity_id, x.description, x.line_value, x.sbu_value_id, x.offering_value_id)
                 for x in (await db.execute(select(OpportunityLineItem))).scalars()}
        unassigned = await db.scalar(select(ClassificationValue.id).where(ClassificationValue.name == "Unassigned"))
        assert lines == {(promoted["id"], "Servers", 30_000, ids["val:DIGITAL"], ids["val:MIGRATION"]),
                         (split["id"], split["name"], 50_000, ids["val:DIGITAL"], unassigned)}
        assert report["line items on leads (dropped: leads have none)"] == 1
        act = await db.get(Activity, activity_id)
        assert act.lead_id == lead["id"] and act.context_type == "lead"
        assert (await db.get(CustomerOrder, order_id)).opportunity_id == promoted["id"]
    entities = {r["sf_id"]: r["entity"] for r in csv.DictReader(open(ledger, encoding="utf-8"))}
    assert entities == {"00Q1": "lead", "0061": "opportunity", "0011": "account"}

    again = await mig.migrate(commit=True, ledger=None)  # idempotent
    assert again["leads inserted"] == 0 and again["opportunities inserted"] == 0
    assert again["leads already migrated (skipped)"] == 3 and again["total leads now"] == 4
