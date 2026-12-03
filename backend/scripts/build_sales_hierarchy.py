"""Build a Sales Organization's reporting hierarchy from the Salesforce user export ("ALL SF Users and Roles.xlsx":
Full Name, Email, Manager (a full name), Active).

Rules (agreed 2026-11-30):
  - every active CRM user becomes a Sales User of the organization, except the ones given with --skip
  - a user reports to their Salesforce manager when that manager is an active CRM user being placed too
  - otherwise (manager blank, inactive, not in the CRM, or the name is ambiguous) they report to the Sales Head,
    so their own team stays together; these are listed as "not mapped" for review
  - inactive users are never placed and never used as managers
  - users are matched by email; the manager name is matched on Full Name (among active CRM users only)
Every placement goes through services/access.place_in_org (same checks as the Sales Organization screen), is
audited, and effective access is rebuilt once at the end.

Run from backend/ (targets DATABASE_URL from .env):
    python -m scripts.build_sales_hierarchy <xlsx> --org "BCT SALES" --skip "CRM Administrator" ... --report out.csv --dry-run
"""

import argparse
import asyncio
import csv
import sys
from collections import defaultdict
from pathlib import Path
from uuid import UUID

import openpyxl
from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.access import SalesOrganization
from app.models.users import User
from app.services import access as svc


def read_sf(path: Path) -> dict[str, dict]:
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = ws.iter_rows(values_only=True)
    head = [str(h or "").strip() for h in next(rows)]
    col = {name: head.index(name) for name in ("Full Name", "Email", "Manager", "Active")}
    out: dict[str, dict] = {}
    for r in rows:
        email = str(r[col["Email"]] or "").strip().lower()
        if email:
            out[email] = {"name": str(r[col["Full Name"]] or "").strip(), "manager": str(r[col["Manager"]] or "").strip(),
                          "active": bool(r[col["Active"]])}
    return out


async def run(args: argparse.Namespace) -> int:
    sf = read_sf(args.xlsx)
    skip = {s.strip().lower() for s in args.skip}
    async with AsyncSessionLocal() as db:
        org = (await db.execute(select(SalesOrganization).where(SalesOrganization.code == args.org))).scalar_one_or_none()
        if org is None or org.head_user_id is None:
            print(f"Sales Organization {args.org} not found or has no Sales Head.", file=sys.stderr)
            return 1
        users = list((await db.execute(select(User).where(User.is_active.is_(True)))).scalars())
        head = next(u for u in users if u.id == org.head_user_id)
        placed = [u for u in users if u.id != head.id and u.email.lower() not in skip and u.full_name.lower() not in skip]
        skipped = [u for u in users if u.id != head.id and u not in placed]
        by_name: dict[str, list[User]] = defaultdict(list)
        for u in placed + [head]:
            by_name[u.full_name.strip().lower()].append(u)

        manager: dict[UUID, UUID] = {}
        report: list[dict] = []
        for u in placed:
            row = sf.get(u.email.lower())
            sf_mgr = row["manager"] if row else ""
            cands = by_name.get(sf_mgr.lower(), []) if sf_mgr else []
            if row is None:
                reason = "not in the Salesforce file"
            elif not sf_mgr:
                reason = "no manager in Salesforce"
            elif len(cands) > 1:
                reason = f"manager name '{sf_mgr}' matches several active users"
            elif not cands:
                reason = f"manager '{sf_mgr}' is inactive or not a CRM user"
            elif cands[0].id == u.id:
                reason = "is their own manager in Salesforce"
            else:
                manager[u.id] = cands[0].id
                reason = ""
            if reason:
                manager[u.id] = head.id
                report.append({"user": u.full_name, "email": u.email, "salesforce_manager": sf_mgr,
                               "placed_under": head.full_name, "reason": reason,
                               "inactive_in_salesforce": "yes" if row and not row["active"] else ""})
        for u in skipped:
            report.append({"user": u.full_name, "email": u.email, "salesforce_manager": (sf.get(u.email.lower()) or {}).get("manager", ""),
                           "placed_under": "", "reason": "skipped (not made a Sales User)", "inactive_in_salesforce": ""})

        # Place top-down so each manager is already in the organization when their reportees are checked.
        kids: dict[UUID, list[User]] = defaultdict(list)
        for u in placed:
            kids[manager[u.id]].append(u)
        order: list[User] = []
        queue = [head.id]
        while queue:
            for k in sorted(kids.pop(queue.pop(0), []), key=lambda x: x.full_name):
                order.append(k)
                queue.append(k.id)
        if kids:  # a reporting loop in Salesforce: nobody in it reaches the Sales Head
            for k in sorted({u for lst in kids.values() for u in lst}, key=lambda x: x.full_name):
                manager[k.id] = head.id
                order.append(k)
                report.append({"user": k.full_name, "email": k.email, "salesforce_manager": "", "placed_under": head.full_name,
                               "reason": "circular reporting line in Salesforce", "inactive_in_salesforce": ""})

        names = {u.id: u.full_name for u in users}
        changed = 0
        for u in order:
            delta = await svc.place_in_org(db, org, u, reports_to_id=manager[u.id],
                                           visibility_profile_id=u.visibility_profile_id if u.sales_org_id == org.id else None)
            await db.flush()
            if delta:
                changed += 1
                await record_audit(db, user_id=None, action="sales_org.member_add", entity_type="user", entity_id=u.id,
                                   details={"sales_org_id": str(org.id), "changes": delta, "source": "build_sales_hierarchy"})
        await svc.rebuild_effective_access(db)

        def show(uid: UUID, depth: int) -> None:
            print("  " * depth + names[uid])
            for k in sorted((u for u in order if manager[u.id] == uid), key=lambda x: x.full_name):
                show(k.id, depth + 1)

        show(head.id, 0)
        print(f"\n{len(order)} placed under {head.full_name} in {org.name} ({changed} changed); "
              f"{len(report)} not mapped / skipped.")
        if args.report:
            with open(args.report, "w", newline="", encoding="utf-8-sig") as f:
                w = csv.DictWriter(f, fieldnames=list(report[0]) if report else ["user"])
                w.writeheader()
                w.writerows(sorted(report, key=lambda r: (r["reason"], r["user"])))
            print(f"Report: {args.report}")
        if args.dry_run:
            await db.rollback()
            print("Dry run: nothing saved.")
        else:
            await db.commit()
            print("Saved.")
    return 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="Build a Sales Organization hierarchy from the Salesforce user export.")
    p.add_argument("xlsx", type=Path)
    p.add_argument("--org", required=True, help="Sales Organization code")
    p.add_argument("--skip", action="append", default=[], help="email or full name of an active user to leave out")
    p.add_argument("--report", type=Path, help="CSV of the users not mapped / skipped")
    p.add_argument("--dry-run", action="store_true")
    raise SystemExit(asyncio.run(run(p.parse_args())))


if __name__ == "__main__":
    main()
