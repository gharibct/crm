"""Apply a newer Salesforce opportunity dump on top of an earlier import (decision 2026-12-02).

The importer only inserts (a Salesforce Id already in the ledger is skipped), so a fresh dump needs two things:
  1. new opportunities (and the new lines / revenue terms of the changed ones): the normal importer, restricted to
     the delta;
  2. opportunities changed in Salesforce: found by LastModifiedDate against the previous export, then updated here.

Rules for the update (the CRM is not overwritten blindly):
  * A CRM record edited after it was imported (updated_at later than created_at) is left alone unless --include-edited and listed in
    sync_skipped_edited_in_crm.csv, so nobody's work in the CRM is lost.
  * Name, next step, description, owner, expected close date are copied. Stage moves, Hold, Closed Lost and Closed Won
    follow the importer's rules (history row, loss / hold reason, actual close date, draft order for a won deal).
  * Closed deals do not move stage again. Amount and SBU differences are only listed (open deals take their value
    from their lines).

Usage (from backend/, DATABASE_URL pointing at the target):
  python -m scripts.sync_salesforce_opportunities --old-source <old csv dir> --new-source <new csv dir>
      --delta-dir <out dir> --work-dir <dir with import_ledger.csv> --as-user <admin email> [--commit]
Without --commit it is a dry run (rolls back). The ledger is saved only on --commit.
"""

import argparse
import asyncio
import csv
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from sqlalchemy import select

from app.models.opportunity import Opportunity, OpportunityHistory
from app.models.order import CustomerOrder
from app.models.users import User
from app.schemas.enums import LookupCategory, MainStatus, OrderStatus, OrderType, StageType
from scripts.import_salesforce import (
    BUSINESS_CATEGORY,
    HOLD_STAGE,
    OPP_STAGE,
    Importer,
    Options,
    Report,
    clip,
    parse_date,
    print_report,
    read_csv,
    reason_label,
    s,
    save_ledger,
    write_rejects,
    opp_outcome,
)

MODIFIED = "LastModifiedDate"


def stamp(value: str) -> str:
    return (value or "")[:19].replace("T", " ")


def extract_delta(old_dir: Path, new_dir: Path, out_dir: Path) -> tuple[Counter, set[str]]:
    """Write Opportunity.csv holding only the new and the modified rows; return counts and the modified Ids."""
    old = {s(r, "Id"): stamp(r.get(MODIFIED, "")) for r in read_csv(old_dir / "Opportunity.csv")}
    out_dir.mkdir(parents=True, exist_ok=True)
    counts: Counter = Counter()
    modified: set[str] = set()
    with open(new_dir / "Opportunity.csv", newline="", encoding="utf-8") as src, \
            open(out_dir / "Opportunity.csv", "w", newline="", encoding="utf-8") as dst:
        reader = csv.DictReader(src)
        writer = csv.DictWriter(dst, fieldnames=reader.fieldnames, quoting=csv.QUOTE_ALL)
        writer.writeheader()
        for row in reader:
            sf_id = row["Id"]
            if sf_id not in old:
                counts["new in the dump"] += 1
            elif stamp(row.get(MODIFIED, "")) != old[sf_id]:
                counts["changed in Salesforce"] += 1
                modified.add(sf_id)
            else:
                continue
            writer.writerow(row)
    return counts, modified


class Syncer:
    def __init__(self, imp: Importer, report: Report, work_dir: Path, include_edited: bool = False):
        self.imp, self.r, self.work_dir, self.include_edited = imp, report, work_dir, include_edited
        self.by_id = {x.id: x for x in imp.stages.values()}
        self.skipped: list[tuple[str, str]] = []

    def _history(self, opp: Opportunity, from_stage: UUID | None, effective, remarks: str, backward: bool) -> None:
        self.imp.db.add(OpportunityHistory(
            id=uuid4(), opportunity_id=opp.id, from_sub_stage_id=from_stage, to_sub_stage_id=opp.sub_stage_id,
            effective_date=effective, probability=opp.probability, is_backward=backward, remarks=remarks,
            changed_by=self.imp.admin_id, recorded_at=datetime.now(UTC),
        ))

    def _move(self, opp: Opportunity, target, effective, remarks: str) -> None:
        if target.id == opp.sub_stage_id:
            return
        current = self.by_id[opp.sub_stage_id]
        before = opp.sub_stage_id
        opp.sub_stage_id, opp.probability, opp.probability_overridden = target.id, target.probability, False
        opp.probability_justification = None
        opp.stage_effective_date = effective
        self._history(opp, before, effective, remarks, target.sort_order < current.sort_order)
        self.r.created["stage moves"] += 1

    async def update(self, rows: list[dict]) -> None:
        imp, db = self.imp, self.imp.db
        crm_ids = {s(r, "Id"): imp.known("opportunity", s(r, "Id")) for r in rows}
        opps = {o.id: o for o in (await db.execute(select(Opportunity).where(Opportunity.id.in_([i for i in crm_ids.values() if i])))).scalars()}
        self.inactive = set((await db.execute(select(User.id).where(User.is_active.is_(False)))).scalars())
        ordered = set((await db.execute(select(CustomerOrder.opportunity_id).where(CustomerOrder.opportunity_id.in_(list(opps))))).scalars())
        for row in rows:
            sf_id = s(row, "Id")
            opp = opps.get(crm_ids.get(sf_id) or UUID(int=0))
            if opp is None:
                continue
            if not self.include_edited and (opp.updated_at - opp.created_at).total_seconds() > 60:
                self.r.notes["skipped: edited in the CRM after the import"] += 1
                self.skipped.append((sf_id, opp.code))
                continue
            if s(row, "IsDeleted") == "1":
                self.r.notes["skipped: deleted in Salesforce (not removed from the CRM)"] += 1
                continue
            await self._apply(row, opp, opp.id in ordered)

    async def _apply(self, row: dict, opp: Opportunity, has_order: bool) -> None:
        imp = self.imp
        changed = False

        def setv(attr: str, value) -> None:
            nonlocal changed
            if getattr(opp, attr) != value:
                setattr(opp, attr, value)
                changed = True

        setv("name", clip(s(row, "Name"), 255) or opp.name)
        setv("next_step", clip(s(row, "NextStep"), 255))
        desc = s(row, "Description")
        setv("description", clip(desc, 4000))
        owner = imp.users.get(s(row, "OwnerId"))
        if owner and owner != opp.owner_id:
            setv("owner_id", owner)
            self.r.created["owner changes"] += 1
        category = BUSINESS_CATEGORY.get(s(row, "Type").lower())
        if category:
            setv("business_category_id", imp.lookup(LookupCategory.BUSINESS_CATEGORY, category))
        close = parse_date(s(row, "CloseDate"))
        today = imp.today
        outcome = opp_outcome(row)
        stage_name = s(row, "StageName")
        current = self.by_id[opp.sub_stage_id]
        was_closed = current.stage_type != StageType.OPEN.value

        if was_closed:
            if outcome not in ("won", "lost") or (outcome == "won") != (current.stage_type == StageType.WON.value):
                self.r.notes["closed in the CRM, stage differs in Salesforce: stage left as is"] += 1
        elif outcome == "open":
            target = imp.stages[(MainStatus.OPPORTUNITY.value, OPP_STAGE[stage_name])]
            stage_change = parse_date(s(row, "LastStageChangeDate")) or today
            if opp.on_hold and opp.owner_id in self.inactive:
                # Parked because its owner is inactive (decision 2026-11-27): Salesforce cannot lift that hold.
                self.r.notes["kept on hold: owner is inactive in the CRM"] += 1
            elif opp.on_hold:
                opp.on_hold, opp.hold_reason_id, opp.hold_remarks, opp.hold_resume_date = False, None, None, None
                self.r.created["resumed from hold"] += 1
            self._move(opp, target, min(stage_change, today), "Updated from Salesforce")
            setv("expected_close_date", close)
        elif outcome == "hold":
            stage_change = min(parse_date(s(row, "LastStageChangeDate")) or today, today)
            target = imp._open_stage(stage_name if stage_name != HOLD_STAGE else s(row, "Last_StageName__c"))
            self._move(opp, target, stage_change, "Updated from Salesforce (on hold)")
            if not opp.on_hold:
                opp.on_hold = True
                self.r.created["put on hold"] += 1
            opp.hold_reason_id = imp.lookup(LookupCategory.HOLD_REASON, reason_label(s(row, "Hold_Reason__c"), s(row, "Hold_Lost_Reason__c")))
            opp.hold_remarks = clip(s(row, "Hold_Description__c") or s(row, "Hold_Lost_Description__c"), 4000) or "Updated from Salesforce (Hold)"
            setv("expected_close_date", close)
        else:  # won or lost: closes the deal
            last = parse_date(s(row, "LastStageChangeDate")) or parse_date(s(row, "LastModifiedDate")) or today
            actual = close if close and close <= today else min(last, today)
            actual = max(actual, opp.stage_effective_date)  # history never goes back in time
            if opp.on_hold:
                opp.on_hold, opp.hold_reason_id, opp.hold_remarks, opp.hold_resume_date = False, None, None, None
            if outcome == "lost":
                target = imp.stages[(MainStatus.OPPORTUNITY.value, "Closed Lost")]
                opp.loss_reason_id = imp.lookup(LookupCategory.LOSS_REASON, reason_label(s(row, "Lost_Reason__c"), s(row, "Hold_Lost_Reason__c")))
                competitor = imp.sf_account_names.get(s(row, "LOST_TO_COMPETITOR__c"))
                opp.closure_remarks = clip("\n".join(p for p in (
                    s(row, "Lost_Description__c") or s(row, "Hold_Lost_Description__c"),
                    f"Lost to competitor: {competitor}" if competitor else "",
                ) if p) or "Updated from Salesforce (Closed Lost)", 4000)
                self.r.created["closed lost"] += 1
            else:
                target = imp.stages[(MainStatus.OPPORTUNITY.value, OPP_STAGE[stage_name])]
                opp.closure_remarks = "Updated from Salesforce (Closed Won)"
                imp.won_accounts.add(opp.account_id)
                self.r.created["closed won"] += 1
            self._move(opp, target, actual, "Updated from Salesforce")
            opp.actual_close_date = actual
            opp.expected_close_date = close or opp.expected_close_date or actual
            if outcome == "won" and not has_order:
                await imp.sync()
                imp.db.add(CustomerOrder(
                    id=uuid4(), code=imp.order_codes.next(), account_id=opp.account_id, opportunity_id=opp.id,
                    customer_reference=clip(s(row, "CONTRACT_PO_NUMBER__c"), 255), order_date=None,
                    order_value=opp.estimated_value, currency=opp.currency, exchange_rate=opp.exchange_rate,
                    order_value_usd=opp.estimated_value_usd, status=OrderStatus.DRAFT.value,
                    order_type=OrderType.CURRENT.value, expected_completion_date=None, actual_completion_date=None,
                    salesperson_id=opp.owner_id, cancellation_reason=None, variance_reason=None,
                    remarks=f"Created from the Salesforce update of {opp.code}; replace the value with the PO value.",
                    created_by=imp.admin_id, created_at=imp.now, updated_at=imp.now,
                ))
                self.r.created["draft orders"] += 1
            changed = True
        if outcome == "open" and not was_closed:
            imp.open_opp_accounts.add(opp.account_id)
        if abs((opp.estimated_value or 0) - float(s(row, "Amount") or 0)) > 0.5:
            self.r.notes["Amount differs from the CRM value (not changed: check the deal)"] += 1
        opp.updated_at, opp.updated_by = imp.now, imp.admin_id
        self.r.created["opportunities updated"] += 1


async def run(a: argparse.Namespace) -> None:
    from app.core.db import AsyncSessionLocal

    counts, modified = extract_delta(a.old_source, a.new_source, a.delta_dir)
    print("Delta written to", a.delta_dir / "Opportunity.csv")
    for k, v in counts.items():
        print(f"  {v:>6,}  {k}")
    report = Report()
    async with AsyncSessionLocal() as db:
        # Options.source is the folder read by each importer step: the delta for opportunities, the full new dump for lines.
        opts = Options(a.delta_dir, a.delta_dir, a.delta_dir / "users.csv", a.work_dir, a.as_user, None, a.commit)
        imp = Importer(db, opts, report)
        await imp.load_reference()
        for (entity, sf_id), crm_id in imp.ledger.items():
            if entity == "user":
                imp.users.setdefault(sf_id, crm_id)
            elif entity == "account":
                imp.accounts[sf_id] = crm_id
        imp.sf_account_names = {s(r, "Id"): s(r, "Name") for r in read_csv(a.old_source / "Account.csv")}
        imp.unassigned_offering = imp.class_value("OFFERING", "Unassigned")
        await imp.import_opportunities()  # inserts the new ones, skips every known Id
        only = {r["sf_id"] for r in csv.DictReader(open(a.only, newline="", encoding="utf-8"))} if a.only else None
        rows = [r for r in read_csv(a.delta_dir / "Opportunity.csv") if s(r, "Id") in modified and (only is None or s(r, "Id") in only)]
        syncer = Syncer(imp, report, a.work_dir, include_edited=a.include_edited)
        await syncer.update(rows)
        await db.flush()
        imp.opts = Options(a.new_source, a.delta_dir, a.delta_dir / "users.csv", a.work_dir, a.as_user, None, a.commit)
        await imp.import_line_items()
        await imp.derive_account_state()
        if a.commit:
            await db.commit()
            save_ledger(a.work_dir / "import_ledger.csv", imp.ledger)
        else:
            await db.rollback()
        write_rejects(a.work_dir, report)
        with open(a.delta_dir / "sync_skipped_edited_in_crm.csv", "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["sf_id", "crm_code"])
            w.writerows(syncer.skipped)
    print_report(report, a.commit)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--old-source", type=Path, required=True, help="folder with the previous export's CSVs")
    p.add_argument("--new-source", type=Path, required=True, help="folder with the new export's CSVs")
    p.add_argument("--delta-dir", type=Path, required=True, help="where the extracted delta Opportunity.csv goes")
    p.add_argument("--work-dir", type=Path, required=True, help="folder holding import_ledger.csv")
    p.add_argument("--as-user", required=True, help="email of the CRM admin the sync runs as")
    p.add_argument("--include-edited", action="store_true", help="also overwrite CRM records edited after their import")
    p.add_argument("--only", type=Path, help="csv with an sf_id column: update only those opportunities (e.g. the skipped list)")
    p.add_argument("--commit", action="store_true", help="save the changes (default is a dry run)")
    asyncio.run(run(p.parse_args()))


if __name__ == "__main__":
    main()
