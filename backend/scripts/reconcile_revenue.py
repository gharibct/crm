"""Brings the revenue rows of existing opportunities to their value (decision 2026-12-03: revenue always equals the
opportunity value; new changes are kept equal by services/opportunity_delivery.reconcile_revenue).

    python -m scripts.reconcile_revenue            # dry run: lists every open / Closed Won opportunity to fix
    python -m scripts.reconcile_revenue --apply    # reconciles them

Run after db/add_revenue_system_type.sql. An opportunity is fixed when its revenue differs from its value or its
system rows are not the one canonical row (decision 2026-12-03: exactly one All / System Generated row). Per
opportunity: people's rows that no longer fit are scaled down (a line's rows to the line's value, then the All rows),
the old system rows are folded into one, and that row takes value - people's rows. Recognized rows are never changed,
so a deal whose recognized revenue alone exceeds its value stays listed. Closed Lost is left alone. Idempotent: a
second run finds nothing to do. A summary is audited as revenue.reconcile.
"""

import argparse
import asyncio

from sqlalchemy import case, func, or_, select

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.opportunity import Opportunity, OpportunityLineItem, OpportunityRevenueTerm
from app.schemas.enums import LineStatus, StageType
from app.services.opportunity_delivery import reconcile_revenue, system_type_id
from app.services.reference import load_config


async def _mismatched(db, stage_ids) -> list[tuple[Opportunity, float]]:
    """(opportunity, counted revenue) where the counted rows (All + active lines) differ from the value."""
    counted = (
        select(OpportunityRevenueTerm.opportunity_id.label("opp_id"), func.sum(OpportunityRevenueTerm.amount).label("total"))
        .outerjoin(OpportunityLineItem, OpportunityLineItem.id == OpportunityRevenueTerm.line_item_id)
        .where(or_(OpportunityRevenueTerm.line_item_id.is_(None), OpportunityLineItem.status == LineStatus.ACTIVE.value))
        .group_by(OpportunityRevenueTerm.opportunity_id)
        .subquery()
    )
    rows = (await db.execute(
        select(Opportunity, func.coalesce(counted.c.total, 0))
        .outerjoin(counted, counted.c.opp_id == Opportunity.id)
        .where(Opportunity.sub_stage_id.in_(stage_ids))
        .order_by(Opportunity.code)
    )).tuples().all()
    return [(o, float(t)) for o, t in rows if round(float(o.estimated_value or 0) - float(t), 2) != 0]


async def _non_canonical(db, stage_ids, type_id) -> list[Opportunity]:
    """Open / Closed Won opportunities without exactly one system row that is All lines and System Generated."""
    canonical = (OpportunityRevenueTerm.line_item_id.is_(None)) & (OpportunityRevenueTerm.revenue_type_id == type_id)
    good = (
        select(OpportunityRevenueTerm.opportunity_id)
        .where(OpportunityRevenueTerm.system_generated.is_(True))
        .group_by(OpportunityRevenueTerm.opportunity_id)
        .having(func.count() == 1, func.sum(case((canonical, 1), else_=0)) == 1)
    )
    return list((await db.execute(
        select(Opportunity).where(Opportunity.sub_stage_id.in_(stage_ids), Opportunity.id.not_in(good)).order_by(Opportunity.code)
    )).scalars())


async def reconcile_all(db, *, apply: bool) -> tuple[list[tuple[str, float, float]], list[str]]:
    """([(code, value, revenue before)] that differ, [codes still differing after applying]). Writes only when
    `apply`; the caller commits."""
    cfg = await load_config(db)
    stage_ids = [s.id for s in cfg.sub_stages.values() if s.stage_type in (StageType.OPEN.value, StageType.WON.value)]
    found = await _mismatched(db, stage_ids)
    report = [(o.code, float(o.estimated_value or 0), total) for o, total in found]
    seen = {o.id for o, _ in found}
    reshape = [o for o in await _non_canonical(db, stage_ids, system_type_id(cfg)) if o.id not in seen]
    report += [(o.code, float(o.estimated_value or 0), float(o.estimated_value or 0)) for o in reshape]
    left: list[str] = []
    if apply and report:
        for opp in [o for o, _ in found] + reshape:
            await reconcile_revenue(db, cfg, opp)
        left = [o.code for o, _ in await _mismatched(db, stage_ids)]
        await record_audit(db, user_id=None, action="revenue.reconcile", entity_type="opportunity", entity_id=None,
                           details={"reconciled": len(report) - len(left), "still_different": left})
    return report, left


async def main(apply: bool) -> None:
    async with AsyncSessionLocal() as db:
        report, left = await reconcile_all(db, apply=apply)
        if apply:
            await db.commit()
    print(f"{len(report)} open / Closed Won opportunities need their revenue reconciled:")
    for code, value, total in report:
        gap = f"revenue {total:,.2f} ({total - value:+,.2f})" if round(total - value, 2) else "system row to merge"
        print(f"  {code}: value {value:,.2f}, {gap}")
    if apply:
        print(f"Reconciled {len(report) - len(left)}.")
        if left:
            print(f"{len(left)} still differ (recognized revenue above the value): {', '.join(left)}")
    else:
        print("Dry run: nothing changed. Re-run with --apply.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="reconcile them (default: dry run)")
    asyncio.run(main(parser.parse_args().apply))
