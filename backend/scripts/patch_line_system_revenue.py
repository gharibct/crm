"""Patch for migrated data: replaces each All-lines system revenue row with one hidden row per line (decision
2026-12-16). No report total moves: the line rows carry the old row's amount and stored USD on the same date.
It also sets the revenue status by stage (same decision): Confirmed on Closed Won deals, Projected on open ones.
Lost deals and Recognized rows are left alone.

    python -m scripts.patch_line_system_revenue            # dry run: counts, writes nothing
    python -m scripts.patch_line_system_revenue --apply    # applies it

Deploy the code first (the old code makes a new All row on the next edit of a deal), then run this against the same
DATABASE_URL. --apply saves the old rows to a CSV before changing them and commits only if every opportunity's totals
per date are unchanged. Idempotent: a second run finds nothing. Rows that people entered are never touched; a deal
without an active line keeps its row and is listed. A summary is audited as revenue.line_system_rows.
"""

import argparse
import asyncio
import csv
from collections import defaultdict
from datetime import datetime
from uuid import uuid4

from sqlalchemy import func, select, update
from sqlalchemy.engine import make_url

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.opportunity import Opportunity, OpportunityLineItem, OpportunityRevenueTerm
from app.schemas.enums import LineStatus, RevenueStatus, StageType
from app.services.opportunity_delivery import line_shares
from app.services.reference import load_config

Term = OpportunityRevenueTerm
COLUMNS = [c.key for c in Term.__table__.columns]


async def _totals(db, opp_ids: list) -> dict:
    """{(opportunity, revenue date): (amount, USD)} over every row of those opportunities."""
    found = {}
    for start in range(0, len(opp_ids), 500):
        rows = await db.execute(
            select(Term.opportunity_id, Term.revenue_date, func.sum(Term.amount), func.sum(Term.amount_usd))
            .where(Term.opportunity_id.in_(opp_ids[start:start + 500])).group_by(Term.opportunity_id, Term.revenue_date))
        found.update({(o, d): (round(float(a), 2), round(float(u), 2)) for o, d, a, u in rows.tuples()})
    return found


async def patch(db, *, apply: bool, backup: str | None = None) -> dict:
    """Does the replacement in the caller's transaction (the caller commits). Returns what it found."""
    old = (await db.execute(
        select(Term, Opportunity.code).join(Opportunity, Opportunity.id == Term.opportunity_id)
        .where(Term.system_generated.is_(True), Term.line_item_id.is_(None))
        .order_by(Opportunity.code))).tuples().all()
    opp_ids = list({row.opportunity_id for row, _ in old})

    # Read in bulk: the database is remote and there are thousands of opportunities.
    lines: dict = defaultdict(dict)  # opportunity -> {active line: value}
    own: dict = defaultdict(float)  # line -> what people scheduled on it
    have: dict = {}  # line -> its system row, if the new code already made one
    last_sr: dict = defaultdict(int)
    for start in range(0, len(opp_ids), 500):
        chunk = opp_ids[start:start + 500]
        for opp_id, line_id, value in (await db.execute(
                select(OpportunityLineItem.opportunity_id, OpportunityLineItem.id, OpportunityLineItem.line_value)
                .where(OpportunityLineItem.opportunity_id.in_(chunk), OpportunityLineItem.status == LineStatus.ACTIVE.value)
                .order_by(OpportunityLineItem.line_number))).tuples():
            lines[opp_id][line_id] = float(value or 0)
        for row in (await db.execute(select(Term).where(Term.opportunity_id.in_(chunk)))).scalars():
            last_sr[row.opportunity_id] = max(last_sr[row.opportunity_id], row.sr_no)
            if row.line_item_id is None:
                continue
            if row.system_generated:
                have[row.line_item_id] = row
            else:
                own[row.line_item_id] += float(row.amount)

    todo = [(row, code) for row, code in old if lines.get(row.opportunity_id)]
    result = {
        "all_rows": len(old),
        "opportunities": len(todo),
        "no_line": [code for row, code in old if not lines.get(row.opportunity_id)],
        "line_rows": sum(len(lines[row.opportunity_id]) for row, _ in todo),
        "amount_usd": round(sum(float(row.amount_usd) for row, _ in todo), 2),
        "user_all_rows": await db.scalar(select(func.count()).select_from(Term).where(
            Term.system_generated.is_(False), Term.line_item_id.is_(None))),
    }
    if not apply or not todo:
        return result

    if backup:
        with open(backup, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["code", *COLUMNS])
            writer.writerows([code, *(getattr(row, c) for c in COLUMNS)] for row, code in old)
    touched = [row.opportunity_id for row, _ in todo]
    before = await _totals(db, touched)
    for row, _ in todo:
        values = lines[row.opportunity_id]
        amounts = line_shares(float(row.amount), values, own)
        in_usd = line_shares(float(row.amount_usd), values, own)
        template = {c: getattr(row, c) for c in COLUMNS}
        moved = False
        for line_id in values:
            current = have.get(line_id)
            if current is not None and current.revenue_date == row.revenue_date:
                current.amount = round(float(current.amount) + amounts[line_id], 2)
                current.amount_usd = round(float(current.amount_usd) + in_usd[line_id], 2)
                continue
            share = {"line_item_id": line_id, "amount": amounts[line_id], "amount_usd": in_usd[line_id]}
            if not moved:  # the old row itself moves to the first line
                for key, value in share.items():
                    setattr(row, key, value)
                moved = True
                continue
            last_sr[row.opportunity_id] += 1
            db.add(Term(**{**template, **share, "id": uuid4(), "sr_no": last_sr[row.opportunity_id]}))
        if not moved:
            await db.delete(row)
    await db.flush()

    after = await _totals(db, touched)
    changed = [k for k in before.keys() | after.keys() if before.get(k, (0, 0)) != after.get(k, (0, 0))]
    if changed:
        raise RuntimeError(f"Totals would change for {len(changed)} opportunity dates: nothing was committed.")
    await record_audit(db, user_id=None, action="revenue.line_system_rows", entity_type="opportunity", entity_id=None,
                       details={"opportunities": len(todo), "line_rows": result["line_rows"]})
    return result


async def align_statuses(db, *, apply: bool) -> dict[str, int]:
    """{status: rows that are (or were) not yet in it}. Writes only when `apply`; the caller commits."""
    cfg = await load_config(db)
    changed = {}
    for stage_type, status in ((StageType.WON, RevenueStatus.CONFIRMED), (StageType.OPEN, RevenueStatus.PROJECTED)):
        wrong = (
            Term.opportunity_id.in_(select(Opportunity.id).where(Opportunity.sub_stage_id.in_(cfg.stage_ids(stage_type)))),
            Term.status.not_in([status.value, RevenueStatus.RECOGNIZED.value]),
        )
        changed[status.value] = await db.scalar(select(func.count()).select_from(Term).where(*wrong))
        if apply and changed[status.value]:
            await db.execute(update(Term).where(*wrong).values(status=status.value).execution_options(synchronize_session=False))
    if apply and any(changed.values()):
        await record_audit(db, user_id=None, action="revenue.status_by_stage", entity_type="opportunity", entity_id=None,
                           details=changed)
    return changed


async def main(apply: bool) -> None:
    url = make_url(settings.database_url)
    print(f"Database: {url.host or ''}/{url.database}")
    backup = f"revenue_all_rows_{datetime.now():%Y%m%d_%H%M%S}.csv"
    async with AsyncSessionLocal() as db:
        r = await patch(db, apply=apply, backup=backup)
        statuses = await align_statuses(db, apply=apply)
        if apply:
            await db.commit()
    print(f"All-lines system rows found: {r['all_rows']}")
    print(f"{'Replaced' if apply else 'Would replace'} them on {r['opportunities']} opportunities with "
          f"{r['line_rows']} line rows (USD {r['amount_usd']:,.2f}, unchanged).")
    print(f"{'Set' if apply else 'Would set'} the status by stage: " + ", ".join(f"{n} rows to {s}" for s, n in statuses.items()))
    if r["no_line"]:
        print(f"{len(r['no_line'])} without an active line keep their row: {', '.join(r['no_line'])}")
    if r["user_all_rows"]:
        print(f"NOTE: {r['user_all_rows']} All-lines rows that are not system generated exist; they are not touched.")
    if apply and r["opportunities"]:
        print(f"Old rows saved to {backup}")
    if not apply:
        print("Dry run: nothing changed. Re-run with --apply.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    asyncio.run(main(parser.parse_args().apply))
