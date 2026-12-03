"""Set each CRM user's Job Title from the Salesforce Role in "ALL SF Users and Roles.xlsx" (decision 2026-12-02).

The export is a grouped report: the Role cell is filled on the first user of a role and left empty (None) for the
users below it, and an empty string (the SBU group header row) means "no role". So the role is carried forward from
the row above and reset to blank at an SBU header. Users are matched by email. A user without a Salesforce role keeps
whatever job title they have (a blank stays blank). Dry run unless --apply.

    python -m scripts.sync_job_titles "<xlsx>" [--apply] [--report out.csv]
"""

import argparse
import asyncio
import csv
from pathlib import Path

import openpyxl
from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.models.users import User


def read_roles(path: Path) -> dict[str, str]:
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = ws.iter_rows(values_only=True)
    head = [str(h or "").strip() for h in next(rows)]
    i_sbu = next(i for i, h in enumerate(head) if h.startswith("User's SBU"))
    i_role = next(i for i, h in enumerate(head) if h.startswith("Role"))
    i_email = head.index("Email")
    role, out = "", {}
    for r in rows:
        if r[i_sbu] not in (None, ""):
            role = ""  # a new SBU group starts without a role
        if r[i_role] is not None:  # '' = no role, text = new role, None = same as the row above
            role = str(r[i_role]).strip()
        email = str(r[i_email] or "").strip().lower()
        if email and role:
            out[email] = role
    return out


async def run(a: argparse.Namespace) -> None:
    roles = read_roles(a.xlsx)
    rows: list[tuple[str, str, str, str]] = []
    async with AsyncSessionLocal() as db:
        users = list((await db.execute(select(User))).scalars())
        for u in users:
            role = roles.get(u.email.lower())
            if role and (u.job_title or "") != role:
                rows.append((u.email, u.full_name, u.job_title or "", role))
                if a.apply:
                    u.job_title = role
        matched = sum(1 for u in users if u.email.lower() in roles)
        if a.apply:
            await db.commit()
        else:
            await db.rollback()
    print(f"{len(users)} CRM users, {matched} with a Salesforce role, {len(rows)} job titles "
          + ("updated" if a.apply else "would change (dry run)"))
    print(f"  of which {sum(1 for r in rows if r[2])} replace an existing title, {sum(1 for r in rows if not r[2])} fill a blank one")
    if a.report:
        with open(a.report, "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["email", "name", "old_job_title", "new_job_title"])
            w.writerows(rows)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("xlsx", type=Path)
    p.add_argument("--apply", action="store_true")
    p.add_argument("--report", type=Path)
    asyncio.run(run(p.parse_args()))


if __name__ == "__main__":
    main()
