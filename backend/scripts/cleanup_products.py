"""Product classification cleanup (decision 2026-11-30): only the company's IP products stay active; every other
Product value is set inactive (third-party products too, revised the same day; THIRD_PARTY can list codes to keep).
Nothing is deleted or remapped: opportunity lines keep the value they have (inactive values stay on records but can no longer be chosen).

IP products: an existing value with the same name (ignoring case and spaces, so "GeoData FY" = "Geodatafy") is kept
and given the exact name below; a missing one is created. Variants such as "rt360 EWS" are not IP products and go
inactive (decision: products are not mapped onto each other).

Run from backend/ (targets DATABASE_URL from .env):
    python -m scripts.cleanup_products --dry-run
    python -m scripts.cleanup_products
"""

import argparse
import asyncio
import re
import sys
from uuid import uuid4

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.crud.audit import record_audit
from app.models.sales_structure import Classification, ClassificationValue
from app.models.users import User  # noqa: F401  (registers "users" for the audit row's foreign key)

IP_PRODUCTS = ["Dropthought", "dtWorks", "CueTrans", "FuelTrans", "procure360", "Predictive analytics & risk",
               "Geodatafy", "midas360", "Radar360", "retina360", "rt360", "ePay"]

# Third-party products: none kept (decision 2026-11-30, revised: only the IP products above stay active).
THIRD_PARTY: set[str] = set()


def _key(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


def _code(name: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "_", name.upper()).strip("_")[:36]


async def run(dry_run: bool) -> int:
    async with AsyncSessionLocal() as db:
        cls = (await db.execute(select(Classification).where(Classification.code == "PRODUCT"))).scalar_one()
        values = list(
            (await db.execute(select(ClassificationValue).where(ClassificationValue.classification_id == cls.id))).scalars()
        )
        by_key = {_key(v.name): v for v in values}
        codes = {v.code for v in values}
        missing = sorted(THIRD_PARTY - codes)
        if missing:
            print(f"Third-party codes not found (ignored): {missing}")

        keep: set = set()
        order = 0
        for name in IP_PRODUCTS:
            order += 1
            v = by_key.get(_key(name))
            if v is None:
                code = _code(name)
                if code in codes:
                    print(f"Code {code} for '{name}' is already used by another value.", file=sys.stderr)
                    return 1
                v = ClassificationValue(id=uuid4(), classification_id=cls.id, code=code, name=name, description="IP product",
                                        sort_order=order, is_active=True)
                db.add(v)
                values.append(v)
                codes.add(code)
                print(f"  IP       create  {name} [{code}]")
            else:
                print(f"  IP       keep    {v.name} -> {name} [{v.code}]")
                v.name, v.description, v.sort_order, v.is_active = name, "IP product", order, True
            keep.add(v.id)
        for v in sorted(values, key=lambda x: x.name.lower()):
            if v.code in THIRD_PARTY and v.id not in keep:
                order += 1
                v.sort_order, v.is_active = order, True
                keep.add(v.id)
                print(f"  3rd party keep   {v.name}")
        off = 0
        for v in sorted(values, key=lambda x: x.sort_order):
            if v.id in keep:
                continue
            order += 1
            v.sort_order = order
            if v.is_active:
                v.is_active = False
                off += 1
                print(f"  inactive         {v.name}")

        print(f"\nActive: {len(keep)} ({len(IP_PRODUCTS)} IP, {len(keep) - len(IP_PRODUCTS)} third-party); "
              f"set inactive: {off}")
        if dry_run:
            await db.rollback()
            print("Dry run: nothing saved.")
            return 0
        await record_audit(db, user_id=None, action="classification.product_cleanup", entity_type="classification",
                           entity_id=cls.id, details={"active": len(keep), "inactivated": off})
        await db.commit()
        print("Saved.")
        return 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="Keep the IP products active; inactivate the rest.")
    p.add_argument("--dry-run", action="store_true")
    raise SystemExit(asyncio.run(run(p.parse_args().dry_run)))


if __name__ == "__main__":
    main()
