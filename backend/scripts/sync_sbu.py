"""Make the SBU classification match the finance SBU list (SBU.xlsx: column A "AP Mapping", column B
"MIS Presentation").

Matching is by the SBU number: "101-SBU-INDIA" in the file is the same SBU as "101-IND" in the CRM. A CRM value
without a number matches when its name equals the file name without the number ("USA" = "129-USA"). A matched
value keeps its id (so opportunities, leads, targets and grants that point at it are untouched) and gets the new
code / name / description. Rules (agreed 2026-11-30):
  - name   = the file name without the "SBU" part: "101-SBU-INDIA" -> "101-INDIA", "128-SBU - MALAYSIA" -> "128-MALAYSIA"
  - code   = the name in the existing code style: "101_INDIA"
  - description = the MIS Presentation column
  - listed SBUs are active, in file order; every other SBU value is set inactive (never deleted)
  - a listed SBU with no value of the same number is created

Run from backend/ (targets DATABASE_URL from .env):
    python -m scripts.sync_sbu <path-to-SBU.xlsx> --dry-run    # print the plan only
    python -m scripts.sync_sbu <path-to-SBU.xlsx>
"""

import argparse
import asyncio
import re
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path

import openpyxl
from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.models.sales_structure import Classification, ClassificationValue

_NUMBER = re.compile(r"^\s*(\d+)")
_SBU_PART = re.compile(r"^\s*(\d+)\s*-\s*SBU\s*-\s*", re.IGNORECASE)


@dataclass
class Row:
    number: str
    name: str
    code: str
    description: str | None


def to_code(name: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "_", name.upper()).strip("_")[:36]


def read_rows(path: Path) -> list[Row]:
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows: list[Row] = []
    for i, (raw, mis, *_) in enumerate(ws.iter_rows(values_only=True)):
        if i == 0 or not raw:  # header row
            continue
        raw = re.sub(r"\s+", " ", str(raw)).strip()
        m = _NUMBER.match(raw)
        if not m:
            raise SystemExit(f"Row {i + 1}: '{raw}' has no SBU number.")
        name = _SBU_PART.sub(lambda mm: f"{mm.group(1)}-", raw)
        rows.append(Row(m.group(1), name, to_code(name), (str(mis).strip() or None) if mis else None))
    numbers = [r.number for r in rows]
    if dupes := sorted({n for n in numbers if numbers.count(n) > 1}):
        raise SystemExit(f"SBU numbers listed more than once: {', '.join(dupes)}")
    return rows


async def run(path: Path, dry_run: bool) -> int:
    rows = read_rows(path)
    async with AsyncSessionLocal() as db:
        cls = (await db.execute(select(Classification).where(Classification.code == "SBU"))).scalar_one_or_none()
        if cls is None:
            print("No SBU classification in this database.", file=sys.stderr)
            return 1
        values = list(
            (await db.execute(select(ClassificationValue).where(ClassificationValue.classification_id == cls.id))).scalars()
        )
        by_number: dict[str, list[ClassificationValue]] = {}
        for v in values:
            if m := _NUMBER.match(v.name) or _NUMBER.match(v.code):
                by_number.setdefault(m.group(1), []).append(v)
        ambiguous = {n: vs for n, vs in by_number.items() if len(vs) > 1 and n in {r.number for r in rows}}
        if ambiguous:
            for n, vs in ambiguous.items():
                print(f"SBU {n} matches several values: {', '.join(v.name for v in vs)}", file=sys.stderr)
            return 1

        # Fallback for older values without a number: same name once the number is dropped ("USA" = "129-USA").
        unnumbered = {v.name.strip().lower(): v for v in values if not (_NUMBER.match(v.name) or _NUMBER.match(v.code))}
        matched: set[uuid.UUID] = set()
        for order, r in enumerate(rows, start=1):
            v = (by_number.get(r.number) or [None])[0]
            if v is None:
                v = unnumbered.get(r.name.split("-", 1)[1].strip().lower())
                if v is not None and v.id in matched:
                    v = None
            clash = next((o for o in values if o.code == r.code and o is not v), None)
            if clash is not None:
                print(f"Code {r.code} is already used by '{clash.name}'.", file=sys.stderr)
                return 1
            if v is None:
                print(f"  create   {r.name:<28} [{r.code}]  {r.description or ''}")
                v = ClassificationValue(id=uuid.uuid4(), classification_id=cls.id, code=r.code, name=r.name,
                                        description=r.description, sort_order=order, is_active=True)
                db.add(v)
                values.append(v)
            else:
                change = "rename  " if (v.name, v.code) != (r.name, r.code) else "keep    "
                print(f"  {change} {v.name:<28} -> {r.name:<28} [{v.code} -> {r.code}]  {r.description or ''}"
                      f"{'' if v.is_active else '  (re-activated)'}")
                v.code, v.name, v.description, v.sort_order, v.is_active = r.code, r.name, r.description, order, True
            matched.add(v.id)
        next_order = len(rows)
        for v in sorted(values, key=lambda x: x.sort_order):
            if v.id in matched:
                continue
            next_order += 1
            v.sort_order = next_order
            if v.is_active:
                print(f"  inactive {v.name}")
                v.is_active = False

        if dry_run:
            await db.rollback()
            print("Dry run: nothing saved.")
        else:
            await db.commit()
            print(f"Saved: {len(rows)} SBUs active, {len(values) - len(rows)} inactive.")
        return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync the SBU classification with the finance SBU list.")
    parser.add_argument("xlsx", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    raise SystemExit(asyncio.run(run(args.xlsx, args.dry_run)))


if __name__ == "__main__":
    main()
