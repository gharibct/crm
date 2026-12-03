"""Moves a database's Vertical values onto the company's twelve (scripts/vertical_map.py). One transaction.

    python -m scripts.remap_verticals            # dry run: prints what would change
    python -m scripts.remap_verticals --apply    # applies it

For a database filled by the Salesforce import before 2026-11-23 (one Vertical per Industry text). It creates any
of the twelve that are missing, repoints accounts (vertical), leads and opportunities (Vertical classification) from
each old value to its vertical, clears it where the mapping says none, and deletes the old values. Idempotent:
a second run finds nothing to move. An old value whose name is not in the map stops the run (nothing is changed),
so a new name gets a deliberate mapping instead of a guess. A summary is audited as classification.vertical_remap.
"""

import argparse
import asyncio
from collections import Counter
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import Column, MetaData, Table, Uuid, delete, inspect, select, update

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.accounts import Account
from app.models.lead import LeadClassificationValue
from app.models.opportunity import OpportunityClassificationValue
from app.models.sales_structure import Classification, ClassificationValue
from app.models.users import Role, User
from scripts.vertical_map import INDUSTRY_TO_VERTICAL, NAME_OF, VERTICALS

# Pre-split table, no model any more (see below). A typed Table so UUIDs bind on SQLite and Postgres alike.
_ICV = Table("initiative_classification_values", MetaData(), Column("id", Uuid, primary_key=True), Column("value_id", Uuid))


async def main(apply: bool) -> None:
    async with AsyncSessionLocal() as db:
        cls = (await db.execute(select(Classification).where(Classification.code == "VERTICAL"))).scalar_one()
        values = list((await db.execute(select(ClassificationValue).where(ClassificationValue.classification_id == cls.id))).scalars())
        by_code = {v.code: v for v in values}

        unknown = [v.name for v in values if v.code not in NAME_OF and v.name.lower() not in INDUSTRY_TO_VERTICAL]
        if unknown:
            raise SystemExit(f"Not in scripts/vertical_map.py, add them first: {unknown}")

        # The twelve: keep an existing row with the same code (its id stays), else create it.
        canonical = {}
        for order, (code, name) in enumerate(VERTICALS, start=1):
            row = by_code.get(code)
            if row is None:
                row = ClassificationValue(id=uuid4(), classification_id=cls.id, code=code, name=name, description=None,
                                          sort_order=order, is_active=True)
                db.add(row)
            else:
                row.name, row.sort_order, row.is_active = name, order, True
            canonical[code] = row
        await db.flush()

        old = [v for v in values if v.code not in NAME_OF]
        # Before db/drop_sales_initiatives.sql runs, the pre-split initiative tables are the split's rollback and still
        # point at Vertical values: move them the same way so the old values can be deleted and the rollback stays valid.
        conn = await db.connection()
        legacy = await conn.run_sync(lambda c: inspect(c).has_table("initiative_classification_values"))
        moved: Counter[str] = Counter()
        accounts = initiatives = cleared_acc = cleared_si = 0
        for v in old:
            target = INDUSTRY_TO_VERTICAL[v.name.lower()]
            new_id = canonical[target].id if target else None
            a = (await db.execute(update(Account).where(Account.vertical_value_id == v.id).values(vertical_value_id=new_id))).rowcount
            if new_id:
                i = sum([(await db.execute(update(m).where(m.value_id == v.id).values(value_id=new_id))).rowcount
                         for m in (LeadClassificationValue, OpportunityClassificationValue)])
                accounts, initiatives = accounts + a, initiatives + i
            else:
                i = sum([(await db.execute(delete(m).where(m.value_id == v.id))).rowcount
                         for m in (LeadClassificationValue, OpportunityClassificationValue)])
                cleared_acc, cleared_si = cleared_acc + a, cleared_si + i
            moved[NAME_OF[target] if target else "(no vertical)"] += i
            if legacy:
                if new_id:
                    await db.execute(update(_ICV).where(_ICV.c.value_id == v.id).values(value_id=new_id))
                else:
                    await db.execute(delete(_ICV).where(_ICV.c.value_id == v.id))
            await db.delete(v)
        await db.flush()

        print(f"Old values removed: {len(old)}; twelve verticals: {len(canonical)}")
        print(f"Accounts repointed {accounts}, cleared {cleared_acc}; leads / opportunities repointed {initiatives}, cleared {cleared_si}")
        print("Leads / opportunities moved per vertical:")
        for name, n in sorted(moved.items(), key=lambda x: -x[1]):
            print(f"  {name:32} {n:>6}")

        if not apply:
            await db.rollback()
            print("\nDry run: rolled back, nothing written. Re-run with --apply.")
            return
        admin = (await db.execute(select(User.id).join(Role, Role.id == User.role_id)
                                  .where(Role.code == "ADMIN", User.is_active.is_(True)).limit(1))).scalar_one()
        await record_audit(db, user_id=admin, action="classification.vertical_remap", entity_type="classification",
                           entity_id=cls.id, details={"removed_values": len(old), "accounts_repointed": accounts,
                                                      "accounts_cleared": cleared_acc, "initiatives_repointed": initiatives,
                                                      "initiatives_cleared": cleared_si, "at": datetime.now(UTC).isoformat()})
        await db.commit()
        print("\nApplied.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    asyncio.run(main(parser.parse_args().apply))
