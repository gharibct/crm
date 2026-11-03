"""One-time schema creation for local SQLite dev.

db/run_all.sql is Postgres-only psql DDL (partial indexes, JSONB/INET), so for
SQLite the dev schema is generated straight from the ORM models instead.
Postgres stays the source of truth: keep db/tables/*.sql in step with models.

Run from backend/: python -m scripts.bootstrap_sqlite
"""

import asyncio

from app.core.config import settings
from app.core.db import Base, engine

# Importing the router pulls in every endpoint -> crud -> model module, which is
# what populates Base.metadata (models/__init__.py is empty). A model with no
# endpoint yet must be imported explicitly here.
from app.api.v1.router import api_router  # noqa: F401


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


if __name__ == "__main__":
    asyncio.run(main())
