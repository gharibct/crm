"""Gives every open opportunity without revenue rows its system revenue rows (one per line, decision 2026-12-16) (decision 2026-12-02: the pipeline counts
revenue rows, so a deal without any shows only as "Not scheduled").

    python -m scripts.backfill_system_revenue            # dry run: prints what would change
    python -m scripts.backfill_system_revenue --apply    # applies it

Run after db/add_revenue_system_row.sql. Idempotent: an opportunity that already has a revenue row is skipped, so a
second run finds nothing. Open opportunities without an expected close date cannot be dated: they are listed for the
team to fix (set the date, and the next run adds the row). A summary is audited as revenue.system_backfill.
"""

import argparse
import asyncio

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.opportunity import Opportunity, OpportunityRevenueTerm
from app.schemas.enums import StageType
from app.services.opportunity_delivery import add_system_revenue
from app.services.reference import load_config


async def backfill(db, *, apply: bool) -> tuple[list[str], list[str]]:
    """(codes given a row, codes left without a date). Writes only when `apply`; the caller commits."""
    cfg = await load_config(db)
    open_ids = [s.id for s in cfg.sub_stages.values() if s.stage_type == StageType.OPEN.value]
    has_rows = select(OpportunityRevenueTerm.id).where(OpportunityRevenueTerm.opportunity_id == Opportunity.id).exists()
    candidates = (await db.execute(
        select(Opportunity).where(Opportunity.sub_stage_id.in_(open_ids), ~has_rows).order_by(Opportunity.code)
    )).scalars().all()
    added, undated = [], []
    for opp in candidates:
        if opp.expected_close_date is None:
            undated.append(opp.code)
            continue
        if apply:
            await add_system_revenue(db, cfg, opp)
        added.append(opp.code)
    if apply and added:
        await record_audit(db, user_id=None, action="revenue.system_backfill", entity_type="opportunity", entity_id=None,
                           details={"added": len(added), "without_close_date": len(undated)})
    return added, undated


async def main(apply: bool) -> None:
    async with AsyncSessionLocal() as db:
        added, undated = await backfill(db, apply=apply)
        if apply:
            await db.commit()
    verb = "Added" if apply else "Would add"
    print(f"{verb} a system revenue row on {len(added)} open opportunities.")
    if undated:
        print(f"{len(undated)} open opportunities have no expected close date (set it, then run again):")
        for code in undated:
            print(f"  {code}")
    if not apply:
        print("Dry run: nothing changed. Re-run with --apply.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="write the rows (default: dry run)")
    asyncio.run(main(parser.parse_args().apply))
