"""Removes the Salesforce website-spam leads from a database that was imported before the spam screen existed.

    python -m scripts.remove_spam_leads --source DIR --ledger FILE --out spam_lead.csv            # dry run
    python -m scripts.remove_spam_leads --source DIR --ledger FILE --out spam_lead.csv --apply    # deletes

--source is the Salesforce export folder (Lead.csv); --ledger is the import_ledger.csv of the database being cleaned.
The spam rule is the import's own (scripts/import_salesforce.website_spam_reason) applied to the leads the import
loaded (2025/2026, active status), so this removes exactly what a fresh import would now leave out.

1. Writes spam_lead.csv first (every Salesforce column + SpamReason + CRM code), so the removed records are kept.
   It holds customer data: keep it next to the export, never in the repo.
2. Deletes those leads (children cascade). A lead that is no longer open (converted / disqualified) or was worked on
   (activities, tasks, attachments) is kept and listed.
3. Deletes the hidden lead-company accounts that are left with nothing (no lead, opportunity, contact, activity, task,
   order or child account), and recalculates the lifecycle of every other account that lost a lead.
One transaction; a summary is audited as lead.spam_lead_removal. Idempotent: a re-run finds nothing to delete.
"""

import argparse
import asyncio
import csv
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

from sqlalchemy import delete, exists, select

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.accounts import Account, Contact
from app.models.attachment import Attachment
from app.models.engagement import Activity, Task
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.notification import Notification
from app.models.order import CustomerOrder
from app.models.users import Role, User
from app.schemas.enums import LeadStatus, RoleCode
from app.services.accounts import recalc_lifecycle
from scripts.import_salesforce import (
    LEAD_ACTIVE_STATUS,
    LEAD_INACTIVE_STATUS,
    read_csv,
    s,
    website_spam_reason,
)

CHUNK = 500


def find_spam(source: Path) -> list[dict]:
    """Same filter order as extract-leads: only rows the import would have loaded can be spam in the database."""
    spam = []
    for row in read_csv(source / "Lead.csv"):
        if s(row, "CreatedDate")[:4] not in ("2025", "2026"):
            continue
        if s(row, "IsDeleted") == "1" or s(row, "MasterRecordId") or s(row, "IsConverted") == "1":
            continue
        status = s(row, "Status").lower()
        if status in LEAD_INACTIVE_STATUS or status not in LEAD_ACTIVE_STATUS:
            continue
        reason = website_spam_reason(row)
        if reason:
            spam.append({**row, "SpamReason": reason})
    return spam


def load_ledger(path: Path, *entities: str) -> dict[str, UUID]:
    with open(path, newline="", encoding="utf-8") as f:
        return {r["sf_id"]: UUID(r["crm_id"]) for r in csv.DictReader(f) if r["entity"] in entities}


def chunks(items: list, n: int = CHUNK):
    for i in range(0, len(items), n):
        yield items[i : i + n]


async def main(source: Path, ledger_path: Path, out: Path, apply: bool) -> None:
    spam = find_spam(source)
    ledger = load_ledger(ledger_path, "lead", "initiative")  # "initiative": rows from before the split
    companies = set(load_ledger(ledger_path, "company").values())
    print(f"Spam leads in the export: {len(spam)}  by reason: {dict(Counter(r['SpamReason'] for r in spam))}")

    async with AsyncSessionLocal() as db:
        ids = [ledger[r["Id"]] for r in spam if r["Id"] in ledger]
        found: dict[UUID, Lead] = {}
        for part in chunks(ids):
            for si in (await db.execute(select(Lead).where(Lead.id.in_(part)))).scalars():
                found[si.id] = si

        # Keep the archive before anything is deleted, with the CRM code so a removed lead can be traced.
        fields = [*spam[0].keys(), "CrmCode"] if spam else ["Id", "SpamReason", "CrmCode"]
        with open(out, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fields)
            w.writeheader()
            for r in spam:
                si = found.get(ledger.get(r["Id"]))
                w.writerow({**r, "CrmCode": si.code if si else ""})
        print(f"Archive written: {out} ({len(spam)} rows)")

        keep: Counter = Counter()
        doomed: list[UUID] = []
        for si in found.values():
            if si.status != LeadStatus.OPEN.value:
                keep["no longer an open lead"] += 1
                continue
            worked = await db.scalar(select(
                exists().where(Activity.lead_id == si.id)
                | exists().where(Task.lead_id == si.id)
                | exists().where(Attachment.entity_type == "lead", Attachment.entity_id == si.id)
            ))
            if worked:
                keep["has activities / tasks / orders / attachments"] += 1
                continue
            doomed.append(si.id)
        accounts = {found[i].account_id for i in doomed}
        print(f"Found in this database: {len(found)} of {len(spam)} (not in ledger / already removed: {len(spam) - len(found)})")
        print(f"To delete: {len(doomed)}  kept: {dict(keep) or 0}")

        for part in chunks(doomed):
            await db.execute(delete(Notification).where(Notification.entity_type == "lead", Notification.entity_id.in_(part)))
            await db.execute(delete(Lead).where(Lead.id.in_(part)))
        await db.flush()

        # A hidden lead company exists only to carry its leads; once empty it is noise in every lookup.
        empty: list[UUID] = []
        for acc_id in accounts & companies:
            used = await db.scalar(select(
                exists().where(Lead.account_id == acc_id)
                | exists().where(Opportunity.account_id == acc_id)
                | exists().where(Contact.account_id == acc_id)
                | exists().where(Activity.account_id == acc_id)
                | exists().where(Task.account_id == acc_id)
                | exists().where(CustomerOrder.account_id == acc_id)
                | exists().where(Account.parent_account_id == acc_id)
            ))
            if not used:
                empty.append(acc_id)
        for part in chunks(empty):
            await db.execute(delete(Account).where(Account.id.in_(part), Account.is_hidden.is_(True)))
        recalc = accounts - set(empty)
        for acc_id in recalc:
            await recalc_lifecycle(db, acc_id)
        await db.flush()
        print(f"Hidden lead-company accounts deleted (left empty): {len(empty)}; lifecycle recalculated: {len(recalc)}")

        if not apply:
            await db.rollback()
            print("\nDry run: rolled back, nothing deleted. Take a backup, then re-run with --apply.")
            return
        admin = (await db.execute(select(User.id).join(Role, Role.id == User.role_id)
                                  .where(Role.code == RoleCode.ADMIN.value, User.is_active.is_(True)).limit(1))).scalar_one()
        await record_audit(db, user_id=admin, action="lead.spam_lead_removal", entity_type="lead",
                           details={"deleted_leads": len(doomed), "kept": dict(keep), "deleted_accounts": len(empty),
                                    "archive": out.name, "at": datetime.now(UTC).isoformat()})
        await db.commit()
        print("\nApplied.")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--source", type=Path, required=True, help="Salesforce export folder (Lead.csv)")
    p.add_argument("--ledger", type=Path, required=True, help="import_ledger.csv of the target database")
    p.add_argument("--out", type=Path, required=True, help="archive CSV to write (spam_lead.csv)")
    p.add_argument("--apply", action="store_true", help="delete (default: dry run)")
    a = p.parse_args()
    asyncio.run(main(a.source, a.ledger, a.out, a.apply))
