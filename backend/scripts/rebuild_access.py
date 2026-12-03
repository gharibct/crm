"""Rebuild the effective data visibility (access_* tables) from the access configuration.

The application rebuilds it on every access-relevant change; run this once right after
db/add_user_access_visibility.sql (or after editing users / teams / profiles directly in SQL).

    python -m scripts.rebuild_access
"""

import asyncio

from app.api.v1.router import api_router  # noqa: F401  (registers every model)
from app.core.db import AsyncSessionLocal
from app.services.access import rebuild_effective_access


async def main() -> None:
    async with AsyncSessionLocal() as db:
        await rebuild_effective_access(db)
        await db.commit()
    print("Effective access rebuilt.")


if __name__ == "__main__":
    asyncio.run(main())
