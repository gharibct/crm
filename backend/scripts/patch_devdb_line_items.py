"""One-off for the local SQLite dev.db only: bring its already-split Leads / Opportunities to the line-item model
(decision 2026-11-27, docs/SPLIT_LEADS_OPPORTUNITIES.md). A fresh migration does the same in
scripts/migrate_split_leads_opportunities.py; this patches a dev.db migrated before that.

    python -m scripts.patch_devdb_line_items            # dry run: report only
    python -m scripts.patch_devdb_line_items --commit   # back up dev.db first

- opportunity_line_items is rebuilt with SBU / Type / offering / product (refused if it has rows); revenue terms
  table created; lead_line_items dropped (refused if it has rows).
- Reference data as in db/add_split_leads_opportunities.sql: Product classification, Practice retired, Salesforce
  revenue streams, payment terms.
- Every opportunity without lines gets one line: its header SBU, Services, its header Service Offering (else
  "Unassigned"), worth its estimated value. Header SBU / Offering / Practice rows are then removed.
Run scripts.import_salesforce --step line_items afterwards to replace those lines with the Salesforce ones."""

import argparse
import asyncio
from collections import Counter
from uuid import uuid4

from sqlalchemy import func, select, text

from app.api.v1.router import api_router  # noqa: F401  (registers every model)
from app.core.config import settings
from app.core.db import Base, engine
from app.models.config import LookupValue
from app.models.opportunity import Opportunity, OpportunityClassificationValue, OpportunityLineItem, OpportunityRevenueTerm
from app.models.sales_structure import Classification, ClassificationValue
from scripts.baseline import LOOKUPS
from scripts.migrate_split_leads_opportunities import NOT_ON_OPPORTUNITY_HEADER, UNASSIGNED
from app.schemas.enums import LookupCategory


async def patch(commit: bool) -> Counter:
    if not settings.database_url.startswith("sqlite"):
        raise SystemExit("This one-off is for the local SQLite dev.db only (the shared Postgres uses the runbook).")
    report: Counter = Counter()
    async with engine.connect() as conn:
        trans = await conn.begin()
        columns = [r[1] for r in (await conn.execute(text("PRAGMA table_info(opportunity_line_items)"))).all()]
        if "category_id" in columns:
            if await conn.scalar(text("SELECT count(*) FROM opportunity_line_items")):
                raise SystemExit("opportunity_line_items has rows: refusing to rebuild it.")
            await conn.execute(text("DROP TABLE opportunity_line_items"))
            report["opportunity_line_items rebuilt"] = 1
        if "lead_line_items" in (await conn.run_sync(lambda c: c.dialect.get_table_names(c))):
            if await conn.scalar(text("SELECT count(*) FROM lead_line_items")):
                raise SystemExit("lead_line_items has rows: refusing to drop it.")
            await conn.execute(text("DROP TABLE lead_line_items"))
            report["lead_line_items dropped"] = 1
        await conn.run_sync(lambda c: Base.metadata.create_all(
            c, tables=[OpportunityLineItem.__table__, OpportunityRevenueTerm.__table__]))

        # Reference data.
        if not await conn.scalar(select(Classification.id).where(Classification.code == "PRODUCT")):
            order = await conn.scalar(select(func.max(Classification.sort_order))) or 0
            await conn.execute(Classification.__table__.insert(), [{
                "id": uuid4(), "code": "PRODUCT", "name": "Product", "description": "What a Product line sells",
                "sort_order": order + 1, "is_mandatory": False, "depends_on_id": None, "is_active": True}])
            report["Product classification added"] = 1
        await conn.execute(Classification.__table__.update().where(Classification.code == "PRACTICE").values(is_active=False))
        for category in (LookupCategory.REVENUE_STREAM, LookupCategory.PAYMENT_TERM):
            have = {label.lower() for label in (await conn.execute(
                select(LookupValue.label).where(LookupValue.category == category.value))).scalars()}
            for order, label in enumerate(LOOKUPS[category], start=1):
                if label.lower() not in have:
                    await conn.execute(LookupValue.__table__.insert(), [{
                        "id": uuid4(), "category": category.value, "label": label, "description": None, "sort_order": order,
                        "is_interaction": False, "is_key_role": False, "is_active": True}])
                    report[f"{category.value} values added"] += 1

        # Header SBU / Offering -> one line per opportunity without lines.
        codes = dict((await conn.execute(select(Classification.id, Classification.code))).tuples().all())
        sbu, offering = {}, {}
        drop_ids = []
        for row_id, opp_id, cls_id, value_id in (await conn.execute(select(
            OpportunityClassificationValue.id, OpportunityClassificationValue.opportunity_id,
            OpportunityClassificationValue.classification_id, OpportunityClassificationValue.value_id,
        ))).tuples():
            code = codes.get(cls_id)
            if code == "SBU":
                sbu[opp_id] = value_id
            elif code == "OFFERING":
                offering[opp_id] = value_id
            if code in NOT_ON_OPPORTUNITY_HEADER:
                drop_ids.append(row_id)

        async def value_id(cls_code: str) -> object:
            cls_id = next(k for k, v in codes.items() if v == cls_code)
            found = await conn.scalar(select(ClassificationValue.id).where(
                ClassificationValue.classification_id == cls_id, ClassificationValue.name == UNASSIGNED))
            if found:
                return found
            new_id = uuid4()
            order = await conn.scalar(select(func.max(ClassificationValue.sort_order)).where(ClassificationValue.classification_id == cls_id)) or 0
            await conn.execute(ClassificationValue.__table__.insert(), [{
                "id": new_id, "classification_id": cls_id, "code": "UNASSIGNED", "name": UNASSIGNED, "description": None,
                "sort_order": order + 1, "is_active": True}])
            report[f"{cls_code} value '{UNASSIGNED}' added"] = 1
            return new_id

        unassigned_offering = await value_id("OFFERING")
        unassigned_sbu = None
        with_lines = set((await conn.execute(select(OpportunityLineItem.opportunity_id).distinct())).scalars())
        lines = []
        for opp_id, name, value in (await conn.execute(select(Opportunity.id, Opportunity.name, Opportunity.estimated_value))).tuples():
            if opp_id in with_lines:
                continue
            if opp_id not in sbu:
                unassigned_sbu = unassigned_sbu or await value_id("SBU")
                report["opportunities without a header SBU (SBU Unassigned)"] += 1
            lines.append({
                "id": uuid4(), "opportunity_id": opp_id, "line_number": 1, "sbu_value_id": sbu.get(opp_id, unassigned_sbu),
                "item_type": "Services", "offering_value_id": offering.get(opp_id, unassigned_offering),
                "product_value_id": None, "description": name, "quantity": None, "unit_price": None,
                "line_value": value or 0, "revenue_stream_id": None, "arr": None, "remarks": None,
            })
        for start in range(0, len(lines), 2000):
            await conn.execute(OpportunityLineItem.__table__.insert(), lines[start:start + 2000])
        report["opportunities given one line"] = len(lines)
        for start in range(0, len(drop_ids), 500):
            await conn.execute(OpportunityClassificationValue.__table__.delete().where(
                OpportunityClassificationValue.id.in_(drop_ids[start:start + 500])))
        report["header SBU / Offering / Practice rows removed"] = len(drop_ids)
        if commit:
            await trans.commit()
        else:
            await trans.rollback()
    await engine.dispose()
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--commit", action="store_true", help="write the changes (default: dry run)")
    args = parser.parse_args()
    report = asyncio.run(patch(args.commit))
    print("COMMITTED" if args.commit else "DRY RUN (rolled back)")
    for key, count in report.items():
        print(f"{count:>8,}  {key}")


if __name__ == "__main__":
    main()
