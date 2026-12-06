"""Move Practice to the opportunity lines and fill it from Salesforce (decisions 2026-12-05).

Practice is captured per opportunity line ("Opportunity Line Item"), as Salesforce keeps it (New_Practice__c on each
line). The capture level cannot be switched in Sales Structure while header values exist, so this does it in one
transaction:

1. Every opportunity line gets a Practice:
   - a line imported from Salesforce (import ledger "opp_line": Salesforce line Id -> CRMpulse line id) takes its own
     New_Practice__c. Mapping: Digital Engineering, EAM, Data and AI -> Data, Cloud -> Cloud / Infra services;
     TIBCO, Oracle and Managed Services are INACTIVE values (created when missing). "Others" is not a practice:
     such a line stays blank.
   - any other line (created in CRMpulse, or the one line the split gave a deal without lines) takes the deal's
     header Practice, if it had one.
   A line that already has a Practice is kept.
2. The opportunity header Practice rows are deleted (leads keep theirs: leads have no lines).
3. PRACTICE.capture_level becomes "Opportunity Line Item".

Dry run unless --apply. Idempotent: a re-run finds no header rows and changes nothing.

    python -m scripts.backfill_sf_practice "<Opportunity_Line_Item__c.csv>" "<import_ledger.csv>" [--apply]
"""

import argparse
import asyncio
import csv
import uuid
from collections import Counter
from pathlib import Path

from sqlalchemy import delete, insert, select, update

from app.core.db import AsyncSessionLocal
from app.models.opportunity import OpportunityClassificationValue, OpportunityLineClassificationValue, OpportunityLineItem
from app.models.sales_structure import Classification, ClassificationValue
from app.schemas.enums import ClassificationLevel

# Salesforce New_Practice__c -> CRMpulse PRACTICE value code. None = not a practice (line left blank).
PRACTICE_MAP: dict[str, str | None] = {
    "Digital Engineering": "DE", "EAM": "EAM", "Data and AI": "DATA", "Cloud": "CIS",
    "TIBCO": "TIBCO", "Oracle": "ORACLE", "Managed Services": "MS", "Others": None,
}
# Practices CRMpulse lacks: code -> name. Created inactive.
MISSING = {"TIBCO": "TIBCO", "ORACLE": "Oracle", "MS": "Managed Services"}
DESCRIPTION = "The practice (service line) of what is sold; captured on each opportunity line"
CHUNK = 1000


def read_line_practices(lines_csv: Path, ledger: Path) -> dict[uuid.UUID, str | None]:
    """CRMpulse line id -> practice code (None = Salesforce "Others") for every line imported from Salesforce."""
    crm_ids = {r["sf_id"]: uuid.UUID(r["crm_id"]) for r in csv.DictReader(open(ledger, newline="", encoding="utf-8-sig"))
               if r["entity"] == "opp_line"}
    out: dict[uuid.UUID, str | None] = {}
    for r in csv.DictReader(open(lines_csv, newline="", encoding="utf-8-sig", errors="replace")):
        sf = (r.get("New_Practice__c") or "").strip()
        if sf not in PRACTICE_MAP:
            raise SystemExit(f"Salesforce practice {sf!r} has no entry in PRACTICE_MAP")
        if r["Id"] in crm_ids:
            out[crm_ids[r["Id"]]] = PRACTICE_MAP[sf]
    return out


async def run(a: argparse.Namespace) -> None:
    from_sf = read_line_practices(a.lines_csv, a.ledger)
    stats: Counter = Counter()
    async with AsyncSessionLocal() as db:
        cls = (await db.execute(select(Classification).where(Classification.code == "PRACTICE"))).scalar_one()
        values = {v.code: v for v in (await db.execute(
            select(ClassificationValue).where(ClassificationValue.classification_id == cls.id))).scalars()}
        order = max((v.sort_order for v in values.values()), default=0)
        for code in sorted(MISSING.keys() - values.keys()):
            order += 1
            v = ClassificationValue(id=uuid.uuid4(), classification_id=cls.id, code=code, name=MISSING[code],
                                    description=None, sort_order=order, is_active=False)
            if a.apply:  # a dry run only reads, even on the shared database
                db.add(v)
            values[code] = v
            stats[f"practice created inactive: {MISSING[code]}"] += 1
        if a.apply:
            await db.flush()  # the values must exist before the lines point at them
        names = {v.id: v.name for v in values.values()}

        header = dict((await db.execute(select(OpportunityClassificationValue.opportunity_id, OpportunityClassificationValue.value_id)
                                        .where(OpportunityClassificationValue.classification_id == cls.id))).tuples().all())
        has_line = set((await db.execute(select(OpportunityLineClassificationValue.line_item_id)
                                         .where(OpportunityLineClassificationValue.classification_id == cls.id))).scalars())
        lines = (await db.execute(select(OpportunityLineItem.id, OpportunityLineItem.opportunity_id))).tuples().all()

        rows = []
        for line_id, opp_id in lines:
            if line_id in has_line:
                stats["line Practice already set (kept)"] += 1
                continue
            if line_id in from_sf:
                code = from_sf[line_id]
                if code is None:
                    stats["Salesforce line 'Others' (left blank)"] += 1
                    continue
                value_id, source = values[code].id, "Salesforce line"
            elif opp_id in header:
                value_id, source = header[opp_id], "deal's header Practice"
            else:
                stats["no Salesforce line, no header Practice (left blank)"] += 1
                continue
            rows.append({"id": uuid.uuid4(), "line_item_id": line_id, "classification_id": cls.id, "value_id": value_id})
            stats[f"line filled from {source}: {names[value_id]}"] += 1
        stats["lines in CRMpulse"] = len(lines)
        stats["opportunity header Practice rows removed"] = len(header)
        stats[f"capture level: {cls.capture_level} -> {ClassificationLevel.LINE_ITEM.value}"] += 1

        if a.apply:
            for i in range(0, len(rows), CHUNK):
                await db.execute(insert(OpportunityLineClassificationValue), rows[i:i + CHUNK])
            await db.execute(delete(OpportunityClassificationValue)
                             .where(OpportunityClassificationValue.classification_id == cls.id))
            await db.execute(update(Classification).where(Classification.id == cls.id)
                             .values(capture_level=ClassificationLevel.LINE_ITEM.value, description=DESCRIPTION))
            await db.commit()
        else:
            await db.rollback()
    for key in sorted(stats):
        print(f"{stats[key]:>8,}  {key}")
    print("APPLIED" if a.apply else "DRY RUN: nothing written (use --apply)")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("lines_csv", type=Path)
    p.add_argument("ledger", type=Path)
    p.add_argument("--apply", action="store_true")
    asyncio.run(run(p.parse_args()))


if __name__ == "__main__":
    main()
