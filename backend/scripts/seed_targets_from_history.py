"""Proposes (and with --apply, creates) monthly Sales Targets for one financial year from Closed Won history.

    python -m scripts.seed_targets_from_history            # dry run: prints the plan, writes nothing
    python -m scripts.seed_targets_from_history --apply    # creates the targets (refuses if the FY has any)

Method (agreed 2026-11-23):
- Annual target per value = its Closed Won (USD) in the previous FY x GROWTH, rounded to $10K.
- Values: every salesperson and every SBU value with bookings in the previous FY. Geography / region targets are
  not created: no opportunity carries a geography or region yet, so their achievement would always read 0.
- Months: the annual figure spread by a blend of the company's seasonality over the last five FYs and an equal split
  (half each), whole dollars, the rounding remainder on the FY's last month.
Each target is USD, created by the first active Administrator, and audited as target.create.
"""

import argparse
import asyncio
from collections import defaultdict
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from sqlalchemy import select, text

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.target import Target
from app.models.users import Role, User
from app.schemas.enums import RoleCode, TargetDimension
from app.services.code_generator import generate_code
from app.services.reference import add_months, load_config

GROWTH = 1.10
SEASONALITY_YEARS = 5
SEASONAL_WEIGHT = 0.5  # share of the monthly split taken from history; the rest is equal twelfths
REMARK = "Set from FY{prev} Closed Won x {growth:.2f}, by monthly seasonality (seeded {today})."

WON = """
SELECT si.id, si.owner_id, si.actual_close_date, si.estimated_value * COALESCE(c.rate_to_usd, 1) AS usd
FROM opportunities si
JOIN sub_stages ss ON ss.id = si.sub_stage_id
LEFT JOIN currencies c ON c.code = si.currency
WHERE ss.stage_type = 'won' AND si.actual_close_date BETWEEN :start AND :end
"""


def fy_month(start: date, d: date) -> int:
    return (d.year - start.year) * 12 + d.month - start.month + 1


def spread(annual: int, weights: list[float]) -> list[int]:
    months = [int(annual * w) for w in weights[:11]]
    return [*months, annual - sum(months)]


async def main(apply: bool, fy_label: str | None) -> None:
    async with AsyncSessionLocal() as db:
        cfg = await load_config(db)
        fy = next((f for f in cfg.financial_years if f.label == fy_label), None) if fy_label else cfg.current_fy
        if fy is None:
            raise SystemExit(f"Unknown financial year {fy_label!r}.")
        prev = next((f for f in cfg.financial_years if f.end_date < fy.start_date and
                     (fy.start_date - f.end_date).days == 1), None)
        if prev is None:
            raise SystemExit(f"No financial year right before {fy.label}.")
        if (await db.execute(select(Target.id).where(Target.fy_id == fy.id).limit(1))).first():
            raise SystemExit(f"{fy.label} already has targets; this script only fills an empty year.")

        # Seasonality: share of Closed Won per FY month over the last SEASONALITY_YEARS full FYs (by FY start month).
        hist_start = add_months(fy.start_date, -12 * SEASONALITY_YEARS)
        by_month = [0.0] * 12
        for row in await db.execute(text(WON), {"start": hist_start, "end": prev.end_date}):
            by_month[(fy_month(hist_start, row.actual_close_date) - 1) % 12] += float(row.usd)
        total = sum(by_month) or 1
        weights = [SEASONAL_WEIGHT * m / total + (1 - SEASONAL_WEIGHT) / 12 for m in by_month]

        # Previous FY bookings per salesperson and per SBU value.
        won = list(await db.execute(text(WON), {"start": prev.start_date, "end": prev.end_date}))
        person: dict[UUID, float] = defaultdict(float)
        for row in won:
            person[row.owner_id] += float(row.usd)
        sbu = next((c for c in cfg.classifications if c.name == "SBU"), None)
        sbu_value: dict[UUID, float] = defaultdict(float)
        if sbu:
            usd = {row.id: float(row.usd) for row in won}
            links = await db.execute(text(
                "SELECT opportunity_id, value_id FROM opportunity_classification_values WHERE classification_id = :c"
            ), {"c": sbu.id})
            for si_id, value_id in links:
                if si_id in usd:
                    sbu_value[value_id] += usd[si_id]

        users = {u.id: u for u in (await db.execute(select(User).where(User.id.in_(list(person))))).scalars()}
        plan: list[tuple[TargetDimension, UUID, str, int]] = []
        for uid, booked in person.items():
            if uid in users and users[uid].is_active:
                plan.append((TargetDimension.SALESPERSON, uid, users[uid].full_name, round(booked * GROWTH, -4)))
        for vid, booked in sbu_value.items():
            if vid in cfg.values and cfg.values[vid].is_active:
                plan.append((TargetDimension.CLASSIFICATION, vid, cfg.values[vid].name, round(booked * GROWTH, -4)))
        plan = [p for p in plan if p[3] > 0]

        print(f"{fy.label}: targets from {prev.label} Closed Won x {GROWTH} ({len(won)} deals)")
        print("Monthly weights:", " ".join(f"{w:.1%}" for w in weights))
        for dim in (TargetDimension.SALESPERSON, TargetDimension.CLASSIFICATION):
            rows = sorted((p for p in plan if p[0] == dim), key=lambda p: -p[3])
            print(f"\n{dim.value}: {len(rows)} values, annual total ${sum(p[3] for p in rows):,.0f}")
            for _, _, name, annual in rows[:8]:
                print(f"  {name[:40]:40} ${annual:>14,.0f}")
            if len(rows) > 8:
                print(f"  ... and {len(rows) - 8} more")

        if not apply:
            print("\nDry run: nothing written. Re-run with --apply to create these targets.")
            return

        admin = (await db.execute(
            select(User.id).join(Role, Role.id == User.role_id)
            .where(Role.code == RoleCode.ADMIN.value, User.is_active.is_(True)).limit(1)
        )).scalar_one()
        now = datetime.now(UTC)
        remark = REMARK.format(prev=prev.label.removeprefix("FY"), growth=GROWTH, today=now.date().isoformat())
        created = 0
        for dim, value_id, _, annual in plan:
            for month, amount in enumerate(spread(int(annual), weights), start=1):
                t = Target(id=uuid4(), code=await generate_code(db, "TARGET"), fy_id=fy.id, month=month,
                           dimension=dim.value, classification_id=sbu.id if dim == TargetDimension.CLASSIFICATION else None,
                           target_value=amount, currency="USD", remarks=remark, created_by=admin, updated_by=admin,
                           created_at=now, updated_at=now)
                setattr(t, "salesperson_id" if dim == TargetDimension.SALESPERSON else "classification_value_id", value_id)
                db.add(t)
                await db.flush()
                await record_audit(db, user_id=admin, action="target.create", entity_type="target", entity_id=t.id,
                                   details={"code": t.code, "dimension": t.dimension, "target_value": amount,
                                            "currency": "USD", "source": "seed_targets_from_history"})
                created += 1
        await db.commit()
        print(f"\nCreated {created} monthly targets for {len(plan)} values in {fy.label}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--apply", action="store_true", help="create the targets (default: dry run)")
    parser.add_argument("--fy", help="financial year label, e.g. FY26-27 (default: the current FY)")
    args = parser.parse_args()
    asyncio.run(main(args.apply, args.fy))
