"""Fill Geography / Region on migrated opportunities from the Salesforce Region__c (decision 2026-12-05).

The Salesforce importer never mapped Region, so every migrated deal came over blank. This reads Region__c from the
Opportunity export, follows the import ledger (Salesforce Id -> CRMpulse id) and sets region_id plus the geography the
region belongs to.

- Salesforce countries with no CRMpulse region (Egypt, Kuwait, ...) are created as INACTIVE regions: historical deals
  keep their country, but nobody can pick them on new records. Sri Lanka goes under APAC, the rest under
  Rest of MEA (RMEA).
- Only blank records are filled. A record whose region was set in CRMpulse is left alone, and so is one whose
  geography was set to a different geography than the Salesforce region's (both counted in the report).
- Deals with a blank Region__c stay blank, unless --legal-entity: then the region is inferred from Legal_Entity__c
  (LEGAL_ENTITY_REGION, decision 2026-12-05, from where each entity's deals WITH a region sit). Inferred, not
  migrated: an entity's deals in other countries land on its home region. Entities not in the map stay blank.
- The ledger's "opportunity" ids are looked up in opportunities, and in leads as a fallback (the split kept ids).

Dry run unless --apply.

    python -m scripts.backfill_sf_regions "<Opportunity.csv>" "<import_ledger.csv>" [--legal-entity] [--apply]
        [--report out.csv]
"""

import argparse
import asyncio
import csv
import uuid
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select, update

from app.core.db import AsyncSessionLocal
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.sales_structure import Geography, Region
from app.models.users import User  # noqa: F401  (registers "users" so the regions.created_by FK resolves on insert)

# Salesforce Region__c (upper-cased) -> CRMpulse region code, where the names differ.
ALIASES = {"USA": "US", "SRI LANKA": "SRI_LANKA"}
# Regions Salesforce uses that CRMpulse lacks: code -> (name, geography code). Created inactive.
MISSING = {
    "EGYPT": ("EGYPT", "RMEA"), "KUWAIT": ("KUWAIT", "RMEA"), "TUNISIA": ("TUNISIA", "RMEA"),
    "MOROCCO": ("MOROCCO", "RMEA"), "ALGERIA": ("ALGERIA", "RMEA"), "BAHRAIN": ("BAHRAIN", "RMEA"),
    "KENYA": ("KENYA", "RMEA"), "SRI_LANKA": ("SRI LANKA", "APAC"),
}
# Salesforce Legal_Entity__c -> CRMpulse region code, for deals whose Region__c is blank (--legal-entity only).
LEGAL_ENTITY_REGION = {
    "Bahwan CyberTek LLC": "OMAN", "Bahwan CyberTek Fz-LLC": "UAE", "Bahwan CyberTek Inc": "US",
    "Bahwan CyberTek Private Limited (COE)": "INDIA", "BCT QFC BRANCH": "QATAR", "Bahwan CyberTek PTE": "SINGAPORE",
    "BAHWAN CYBERTEK SDN BHD": "BRUNEI",
}
CHUNK = 1000


def read_sf_regions(opp_csv: Path, ledger: Path, by_entity: bool) -> tuple[dict[uuid.UUID, str], Counter]:
    stats: Counter = Counter()
    crm_ids = {r["sf_id"]: uuid.UUID(r["crm_id"]) for r in csv.DictReader(open(ledger, newline="", encoding="utf-8-sig"))
               if r["entity"] == "opportunity"}
    out: dict[uuid.UUID, str] = {}
    for r in csv.DictReader(open(opp_csv, newline="", encoding="utf-8-sig", errors="replace")):
        sf_region = (r.get("Region__c") or "").strip().upper()
        if not sf_region and by_entity:
            sf_region = LEGAL_ENTITY_REGION.get((r.get("Legal_Entity__c") or "").strip(), "")
            if sf_region:
                stats["Salesforce Region blank, inferred from legal entity"] += 1
        if not sf_region:
            stats["Salesforce Region blank (left blank)"] += 1
            continue
        crm = crm_ids.get(r["Id"])
        if crm is None:
            stats["not in ledger (not migrated)"] += 1
            continue
        out[crm] = ALIASES.get(sf_region, sf_region)
    return out, stats


async def ensure_regions(db, needed: set[str], stats: Counter, apply: bool) -> dict[str, Region]:
    geos = {g.code: g for g in (await db.execute(select(Geography))).scalars()}
    regions = {r.code: r for r in (await db.execute(select(Region))).scalars()}
    now = datetime.now(UTC)
    for code in sorted(needed - regions.keys()):
        if code not in MISSING:
            raise SystemExit(f"Salesforce region {code!r} has no CRMpulse region and no entry in MISSING")
        name, geo_code = MISSING[code]
        r = Region(id=uuid.uuid4(), code=code, name=name, geography_id=geos[geo_code].id, is_active=False,
                   created_at=now, updated_at=now)
        if apply:  # a dry run only reads, even on the shared database
            db.add(r)
        regions[code] = r
        stats[f"region created inactive: {name} ({geo_code})"] += 1
    if apply:
        await db.flush()  # the regions must exist before the records point at them
    return regions


async def run(a: argparse.Namespace) -> None:
    targets, stats = read_sf_regions(a.opportunity_csv, a.ledger, a.legal_entity)
    report: list[tuple[str, str, str, str, str]] = []
    async with AsyncSessionLocal() as db:
        regions = await ensure_regions(db, set(targets.values()), stats, a.apply)
        for model, label in ((Opportunity, "opportunity"), (Lead, "lead")):
            rows = (await db.execute(
                select(model.id, model.code, model.geography_id, model.region_id).where(model.id.in_(list(targets)))
            )).all() if targets else []
            by_region: dict[str, list[uuid.UUID]] = defaultdict(list)
            for rid, code, geo_id, region_id in rows:
                region = regions[targets.pop(rid)]
                if region_id is not None:
                    stats[f"{label}: region already set in CRMpulse (kept)"] += 1
                    status = "kept (region set)"
                elif geo_id is not None and geo_id != region.geography_id:
                    stats[f"{label}: other geography set in CRMpulse (kept)"] += 1
                    status = "kept (other geography)"
                else:
                    by_region[region.code].append(rid)
                    stats[f"{label}: filled -> {region.name}"] += 1
                    status = "filled"
                report.append((label, code, str(rid), region.name, status))
            if a.apply:
                for code, ids in by_region.items():
                    r = regions[code]
                    for i in range(0, len(ids), CHUNK):
                        await db.execute(update(model).where(model.id.in_(ids[i:i + CHUNK]), model.region_id.is_(None))
                                         .values(region_id=r.id, geography_id=r.geography_id))
        stats["ledger id not found in CRMpulse"] += len(targets)
        if a.apply:
            await db.commit()
        else:
            await db.rollback()
    for key in sorted(stats):
        print(f"{stats[key]:>8,}  {key}")
    print("APPLIED" if a.apply else "DRY RUN: nothing written (use --apply)")
    if a.report:
        with open(a.report, "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["entity", "code", "crm_id", "sf_region", "status"])
            w.writerows(report)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("opportunity_csv", type=Path)
    p.add_argument("ledger", type=Path)
    p.add_argument("--legal-entity", action="store_true", help="infer a blank Region__c from Legal_Entity__c")
    p.add_argument("--apply", action="store_true")
    p.add_argument("--report", type=Path)
    asyncio.run(run(p.parse_args()))


if __name__ == "__main__":
    main()
