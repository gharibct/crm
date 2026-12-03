"""One-off for the local SQLite dev.db only: add the user access and data visibility schema (step 1 of
docs/user-access-data-visibility.md). The shared Postgres uses db/add_user_access_visibility.sql instead.

    python -m scripts.patch_devdb_access            # dry run: report only
    python -m scripts.patch_devdb_access --commit   # back up dev.db first

Adds roles.is_active and users.user_type / sales_org_id / reports_to_id / visibility_profile_id, creates the
Sales Organization, Data Visibility Profile, Corporate Team, role permission and access_* tables, seeds the
seeded roles' permissions, then builds the effective access. Existing users stay unclassified (decision 2026-11-28). Safe to re-run."""

import argparse
import asyncio
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.router import api_router  # noqa: F401  (registers every model)
from app.core.config import settings
from app.core.permissions import DEFAULT_ROLE_PERMISSIONS
from app.core.db import engine
from app.models import access as access_models
from app.services.access import rebuild_effective_access

_NEW_TABLES = [
    access_models.RolePermission, access_models.SalesOrganization, access_models.VisibilityProfile,
    access_models.VisibilityProfileValue, access_models.CorporateTeam, access_models.CorporateTeamMember,
    access_models.AccessVisibleOwner, access_models.AccessValueGrant, access_models.AccessAllData,
]  # fmt: skip
_COLUMNS = {
    "roles": [("is_active", "BOOLEAN NOT NULL DEFAULT 1")],
    "users": [
        ("user_type", "VARCHAR"),
        ("sales_org_id", "CHAR(32) REFERENCES sales_organizations(id)"),
        ("reports_to_id", "CHAR(32) REFERENCES users(id)"),
        ("visibility_profile_id", "CHAR(32) REFERENCES visibility_profiles(id)"),
    ],
}


async def patch(commit: bool) -> list[str]:
    if not settings.database_url.startswith("sqlite"):
        raise SystemExit("This one-off is for the local SQLite dev.db only (Postgres: db/add_user_access_visibility.sql).")
    report: list[str] = []
    async with engine.connect() as conn:
        trans = await conn.begin()
        existing = set(await conn.run_sync(lambda c: c.dialect.get_table_names(c)))
        tables = [m.__table__ for m in _NEW_TABLES if m.__tablename__ not in existing]
        await conn.run_sync(lambda c: access_models.Base.metadata.create_all(c, tables=tables))
        report += [f"created {t.name}" for t in tables]
        for table, columns in _COLUMNS.items():
            have = {r[1] for r in (await conn.execute(text(f"PRAGMA table_info({table})"))).all()}
            for name, ddl in columns:
                if name not in have:
                    await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
                    report.append(f"added {table}.{name}")
        # The seeded roles get today's functional access (as db/add_user_access_visibility.sql does).
        if not await conn.scalar(text("SELECT count(*) FROM role_permissions")):
            roles = dict((await conn.execute(text("SELECT code, id FROM roles"))).tuples().all())
            rows = [{"id": uuid4().hex, "role_id": roles[code], "permission_code": perm}
                    for code, perms in DEFAULT_ROLE_PERMISSIONS.items() if code in roles for perm in sorted(perms)]
            await conn.execute(text("INSERT INTO role_permissions (id, role_id, permission_code) "
                                    "VALUES (:id, :role_id, :permission_code)"), rows)
            report.append(f"seeded {len(rows)} role permissions")
        # Retired columns / tables (sales teams, Heads, role-list settings) are left in place on SQLite: nothing
        # reads them, they are nullable, and SQLite cannot drop foreign-key columns in place.
        async with AsyncSession(bind=conn, expire_on_commit=False) as db:
            await rebuild_effective_access(db)
        report.append("effective access rebuilt")
        if commit:
            await trans.commit()
        else:
            await trans.rollback()
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--commit", action="store_true", help="apply the changes (default: dry run)")
    args = parser.parse_args()
    for line in asyncio.run(patch(args.commit)):
        print(line)
    print("committed" if args.commit else "dry run: nothing written (use --commit)")


if __name__ == "__main__":
    main()
