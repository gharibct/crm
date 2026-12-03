"""Schema creation for local SQLite dev: tables from the models, then the indexes from db/tables/*.sql.
Idempotent, so it also brings an existing dev.db up to date (missing tables and indexes only).

db/run_all.sql is Postgres-only psql DDL (partial indexes, JSONB/INET), so for
SQLite the dev schema is generated straight from the ORM models instead.
Postgres stays the source of truth: keep db/tables/*.sql in step with models.

Run from backend/: python -m scripts.bootstrap_sqlite
"""

import asyncio
import re
from pathlib import Path

from app.core.config import settings
from app.core.db import Base, engine

# Importing the router pulls in every endpoint -> crud -> model module, which is
# what populates Base.metadata (models/__init__.py is empty). A model with no
# endpoint yet must be imported explicitly here.
from app.api.v1.router import api_router  # noqa: F401

TABLES_DIR = Path(__file__).resolve().parents[2] / "db" / "tables"
INDEX_RE = re.compile(r"CREATE (?:UNIQUE )?INDEX IF NOT EXISTS[^;]+;", re.IGNORECASE)


async def main() -> None:
    if not settings.database_url.startswith("sqlite"):
        raise SystemExit(
            f"Refusing to run: DATABASE_URL is not sqlite ({settings.database_url!r}). "
            "This would create a parallel, out-of-sync schema on a real database. "
            "Point DATABASE_URL at sqlite+aiosqlite:///./dev.db first."
        )

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    print(f"Created {len(Base.metadata.tables)} tables in {settings.database_url}")

    # The models declare few indexes; the real ones live in db/tables/*.sql. Without them SQLite scans whole tables
    # in correlated subqueries (the Accounts list hung on ~17k opportunities x ~7k orders). Safe to re-run.
    created, skipped = 0, []
    async with engine.begin() as conn:
        for sql_file in sorted(TABLES_DIR.glob("*.sql")):
            for stmt in INDEX_RE.findall(sql_file.read_text(encoding="utf-8")):
                try:
                    async with conn.begin_nested():
                        await conn.exec_driver_sql(stmt)
                    created += 1
                except Exception as exc:  # e.g. a unique index the dev data violates, or Postgres-only syntax
                    skipped.append(f"{sql_file.name}: {' '.join(stmt.split())[:90]} ({type(exc).__name__})")
        await conn.exec_driver_sql("ANALYZE")  # planner statistics, so SQLite picks the indexes
    print(f"Indexes from db/tables applied: {created}")
    for line in skipped:
        print(f"  skipped {line}")


if __name__ == "__main__":
    asyncio.run(main())
