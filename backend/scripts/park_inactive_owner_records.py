"""One-off clean-up (user decision 2026-11-27): open records whose owner is an inactive user are parked.

    python -m scripts.park_inactive_owner_records            # dry run: counts only, nothing written
    python -m scripts.park_inactive_owner_records --commit

- Open opportunities (not already on hold) are put **on hold** with the hold reason "Owner inactive" (added to the
  Hold Reason list if missing). On hold counts nowhere until resumed (decision 2026-11-27), and Resume brings them
  back once reassigned.
- Open leads are **disqualified** as "Unqualified" with the remark below (leads have no hold; disqualify is final).
- Each change gets an audit row on the record (its change log), as the first active Administrator; account lifecycle
  statuses are recalculated with services.accounts' rule. Run it after `migrate_split_leads_opportunities`, once the
  user list and active flags are final; a re-run finds nothing left to park.

Set-based (bulk updates and inserts, one lifecycle pass) because it touches tens of thousands of rows.
"""

import argparse
import asyncio
from datetime import UTC, date, datetime
from uuid import uuid4

from sqlalchemy import insert, select, update

from app.core.db import AsyncSessionLocal
from app.models.accounts import Account
from app.models.audit import UserActivityLog
from app.models.config import LookupValue, SubStage
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.users import Role, User
from app.schemas.enums import Disposition, LeadStatus, LifecycleStatus, LookupCategory, RoleCode, StageType
from app.services.accounts import open_lead_conditions, open_opportunity_conditions, won_conditions

REASON = "Owner inactive"
REMARK = "Owner inactive: parked in the inactive-owner clean-up of 2026-11-27."
CHUNK = 500


def chunks(items: list, n: int = CHUNK):
    for i in range(0, len(items), n):
        yield items[i : i + n]


async def main(commit: bool) -> None:
    now, today = datetime.now(UTC), date.today()
    async with AsyncSessionLocal() as db:
        admin = (await db.execute(
            select(User.id).join(Role, Role.id == User.role_id)
            .where(Role.code == RoleCode.ADMIN.value, User.is_active.is_(True)).limit(1)
        )).scalar_one()
        inactive = select(User.id).where(User.is_active.is_(False))
        open_stages = select(SubStage.id).where(SubStage.stage_type == StageType.OPEN.value)

        reason_id = (await db.execute(select(LookupValue.id).where(
            LookupValue.category == LookupCategory.HOLD_REASON.value, LookupValue.label == REASON))).scalar_one_or_none()
        if reason_id is None:
            last = (await db.execute(select(LookupValue.sort_order).where(
                LookupValue.category == LookupCategory.HOLD_REASON.value))).scalars().all()
            reason_id = uuid4()
            db.add(LookupValue(id=reason_id, category=LookupCategory.HOLD_REASON.value, label=REASON, description=None,
                               sort_order=max(last, default=0) + 1, is_interaction=False, is_key_role=False, is_active=True))
            await db.flush()
            print(f'Hold reason "{REASON}" added.')

        opps = (await db.execute(select(Opportunity.id, Opportunity.account_id).where(
            Opportunity.sub_stage_id.in_(open_stages), Opportunity.on_hold.is_(False), Opportunity.owner_id.in_(inactive),
        ))).all()
        leads = (await db.execute(select(Lead.id, Lead.account_id).where(
            Lead.status == LeadStatus.OPEN.value, Lead.owner_id.in_(inactive),
        ))).all()
        print(f"Open opportunities with an inactive owner: {len(opps):,} -> on hold")
        print(f"Open leads with an inactive owner: {len(leads):,} -> disqualified (Unqualified)")

        for part in chunks([o.id for o in opps]):
            await db.execute(update(Opportunity).where(Opportunity.id.in_(part)).values(
                on_hold=True, hold_reason_id=reason_id, hold_remarks=REMARK, hold_resume_date=None, updated_by=admin, updated_at=now))
        for part in chunks([x.id for x in leads]):
            await db.execute(update(Lead).where(Lead.id.in_(part)).values(
                status=LeadStatus.DISQUALIFIED.value, disposition=Disposition.UNQUALIFIED.value, disposition_remarks=REMARK,
                disposition_date=today, updated_by=admin, updated_at=now))
        audit = [
            *({"id": uuid4(), "user_id": admin, "action": "opportunity.hold", "entity_type": "opportunity", "entity_id": o.id,
               "details": {"changes": {"on_hold": [False, True]}, "reason": REASON, "remarks": REMARK}, "created_at": now}
              for o in opps),
            *({"id": uuid4(), "user_id": admin, "action": "lead.disqualify", "entity_type": "lead", "entity_id": x.id,
               "details": {"changes": {"status": [LeadStatus.OPEN.value, LeadStatus.DISQUALIFIED.value]},
                           "disposition": Disposition.UNQUALIFIED.value, "remarks": REMARK}, "created_at": now}
              for x in leads),
        ]
        for part in chunks(audit, 2000):
            await db.execute(insert(UserActivityLog), part)

        # Lifecycle (same precedence as services.accounts.recalc_lifecycle), for the accounts that lost records.
        accounts = list({o.account_id for o in opps} | {x.account_id for x in leads})
        changed = 0
        for part in chunks(accounts):
            won = set((await db.execute(select(Opportunity.account_id).where(Opportunity.account_id.in_(part), *won_conditions()))).scalars())
            opp = set((await db.execute(select(Opportunity.account_id).where(Opportunity.account_id.in_(part), *open_opportunity_conditions()))).scalars())
            lead = set((await db.execute(select(Lead.account_id).where(Lead.account_id.in_(part), *open_lead_conditions()))).scalars())
            for acc_id, verified, current in (await db.execute(
                select(Account.id, Account.verified_customer_since, Account.lifecycle_status).where(Account.id.in_(part))
            )).all():
                status = (LifecycleStatus.CUSTOMER if verified is not None or acc_id in won else LifecycleStatus.OPPORTUNITY
                          if acc_id in opp else LifecycleStatus.LEAD if acc_id in lead else LifecycleStatus.PROSPECT).value
                if status != current:
                    await db.execute(update(Account).where(Account.id == acc_id).values(lifecycle_status=status))
                    changed += 1
        print(f"Accounts checked: {len(accounts):,}; lifecycle status changed: {changed:,}")
        if commit:
            await db.commit()
            print("COMMITTED")
        else:
            await db.rollback()
            print("DRY RUN: nothing written (use --commit)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--commit", action="store_true", help="write the changes (default: dry run)")
    asyncio.run(main(parser.parse_args().commit))
