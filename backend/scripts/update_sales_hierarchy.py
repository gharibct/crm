"""Apply an HR reporting-line update to a Sales Organization: (re)activate users, move users to new managers,
then deactivate leavers.

Input CSV columns: employee_email, manager_email (the HR file's EMPLOYEE EMAIL / MANAGER EMAIL).

Rules (agreed 2026-12-01):
  - a row is applied only when the manager is an active user (after --activate) of the same organization;
    otherwise the employee keeps their current manager and the row is reported for review
  - the Sales Head keeps no manager (their row is reported, not applied)
  - a reactivated user whose current manager is inactive (or is being deactivated) is placed under the Sales Head
  - deactivated users keep their place in the hierarchy (history still rolls up), like deactivation in User
    Management; a user who would still have active reportees is not deactivated and is reported instead
Every placement goes through services/access.place_in_org (same checks as the Sales Organization screen), every
change is audited, and effective access is rebuilt once at the end.

Run from backend/ (targets DATABASE_URL from .env):
    python -m scripts.update_sales_hierarchy lines.csv --org "BCT SALES" --activate a@x.com --deactivate b@x.com --dry-run
"""

import argparse
import asyncio
import csv
import sys
from pathlib import Path

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.access import SalesOrganization
from app.models.users import User
from app.services import access as svc

SOURCE = "update_sales_hierarchy"


def read_lines(path: Path) -> list[tuple[str, str]]:
    with open(path, newline="", encoding="utf-8-sig") as f:
        return [(r["employee_email"].strip().lower(), r["manager_email"].strip().lower()) for r in csv.DictReader(f)]


async def run(args: argparse.Namespace) -> int:
    lines = read_lines(args.csv)
    activate = {e.strip().lower() for e in args.activate}
    deactivate = {e.strip().lower() for e in args.deactivate}
    async with AsyncSessionLocal() as db:
        org = (await db.execute(select(SalesOrganization).where(SalesOrganization.code == args.org))).scalar_one_or_none()
        if org is None or org.head_user_id is None:
            print(f"Sales Organization {args.org} not found or has no Sales Head.", file=sys.stderr)
            return 1
        users = {u.email.lower(): u for u in (await db.execute(select(User))).scalars()}
        missing = sorted(e for e in activate | deactivate if e not in users)
        if missing:
            print(f"Not CRM users: {', '.join(missing)}", file=sys.stderr)
            return 1
        head = await db.get(User, org.head_user_id)
        by_id = {u.id: u for u in users.values()}
        report: list[str] = []
        moved = 0

        async def place(u: User, manager: User) -> None:
            nonlocal moved
            delta = await svc.place_in_org(db, org, u, reports_to_id=manager.id,
                                           visibility_profile_id=u.visibility_profile_id if u.sales_org_id == org.id else None)
            await db.flush()
            if delta:
                moved += 1
                print(f"  move   {u.full_name} -> {manager.full_name}")
                await record_audit(db, user_id=None, action="sales_org.member_add", entity_type="user", entity_id=u.id,
                                   details={"sales_org_id": str(org.id), "changes": delta, "source": SOURCE})

        async def set_active(u: User, value: bool) -> None:
            if u.is_active != value:
                u.is_active = value
                print(f"  {'activate' if value else 'deactivate'} {u.full_name}")
                await record_audit(db, user_id=None, action="user.update", entity_type="user", entity_id=u.id,
                                   details={"changes": {"is_active": [not value, value]}, "source": SOURCE})

        print("Changes:")
        for email in sorted(activate):
            u = users[email]
            await set_active(u, True)
            mgr = by_id.get(u.reports_to_id)
            if u.id != head.id and (mgr is None or not mgr.is_active or mgr.email.lower() in deactivate):
                await place(u, head)

        for emp_email, mgr_email in lines:
            u, mgr = users.get(emp_email), users.get(mgr_email)
            current = by_id.get(u.reports_to_id).full_name if u and u.reports_to_id else "-"
            if u is None:
                report.append(f"{emp_email}: not a CRM user")
            elif not u.is_active or emp_email in deactivate:
                report.append(f"{u.full_name}: inactive / being deactivated, not moved")
            elif u.id == head.id:
                report.append(f"{u.full_name}: Sales Head, keeps no manager (file says {mgr_email})")
            elif mgr is None:
                report.append(f"{u.full_name}: manager {mgr_email} is not a CRM user; keeps {current}")
            elif not mgr.is_active or mgr_email in deactivate:
                report.append(f"{u.full_name}: manager {mgr.full_name} is inactive; keeps {current}")
            elif mgr.sales_org_id != org.id:
                report.append(f"{u.full_name}: manager {mgr.full_name} is not in {org.name}; keeps {current}")
            else:
                await place(u, mgr)

        for email in sorted(deactivate):
            u = users[email]
            left = [r.full_name for r in by_id.values() if r.reports_to_id == u.id and r.is_active]
            if u.id == head.id or left:
                report.append(f"{u.full_name}: NOT deactivated, still has active reportees: {', '.join(left) or 'Sales Head'}")
                continue
            await set_active(u, False)

        await svc.rebuild_effective_access(db)
        print(f"\n{moved} moved. Not applied / for review ({len(report)}):")
        for line in report:
            print(f"  {line}")
        if args.dry_run:
            await db.rollback()
            print("Dry run: nothing saved.")
        else:
            await db.commit()
            print("Saved.")
    return 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="Apply an HR reporting-line update to a Sales Organization.")
    p.add_argument("csv", type=Path, help="CSV with employee_email, manager_email")
    p.add_argument("--org", required=True, help="Sales Organization code")
    p.add_argument("--activate", action="append", default=[], help="email of a user to (re)activate")
    p.add_argument("--deactivate", action="append", default=[], help="email of a user to deactivate")
    p.add_argument("--dry-run", action="store_true")
    raise SystemExit(asyncio.run(run(p.parse_args())))


if __name__ == "__main__":
    main()
