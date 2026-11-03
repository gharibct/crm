# Adding a feature

The `Lead` slice is the worked example (the framework's original `Item` module was removed when the CRM was built). Add an entity by copying its slice, in this order. Every step has a file to copy from.

| # | Step | Copy from | Notes |
|---|---|---|---|
| 1 | SQL | `db/tables/07_customers_leads.sql` | Next number (11_...); add an `\ir` line to `db/run_all.sql`. Index FKs and filter columns. |
| 2 | Model | `backend/app/models/customers.py` (`Lead`) | `Base, UUIDPrimaryKey, TimestampColumns`. Enums stored as text. |
| 3 | Enums + schemas | `schemas/enums.py`, `schemas/customers.py` | `Create` / `Update` (all optional) / `Read`. |
| 4 | CRUD | `crud/base.py` | `CRUDBase` fills id and timestamps (see `account_crud` in `endpoints/accounts.py`). |
| 5 | Code prefix | `services/code_generator.py` | One line in `_PREFIXES` if the entity has a human code. |
| 6 | Scope | `api/deps.py::lead_scope_conditions` (`Scope`) | Decide who sees which rows. Applied to the list query **and** every by-id lookup. |
| 7 | Endpoint | `api/v1/endpoints/leads.py` | Role guards in `dependencies=[...]`, audit row, `notify()` where someone must hear about it. Register in `api/v1/router.py`. |
| 8 | Tests | `tests/test_customers_leads.py` | Happy path, validation, **each role's access and scope**, audit. Use the `as_user` / `seller` / `manager` / `head` fixtures. |
| 9 | Frontend API | `lib/api/leads.ts` | Types mirror the schemas; one query-key prefix; invalidate on mutation. |
| 10 | Frontend screen | `components/leads/` | List view + right-drawer form; loading, empty and error states. |
| 11 | Route + menu | `app/(app)/leads/page.tsx`, `lib/menu-config.ts` | Page is metadata + one view. |
| 12 | Gates | | `pytest`, `npm run typecheck`, `npm run lint`, `npm run build` all clean. |

Rules that apply to every step are in [CLAUDE.md](../CLAUDE.md).

## Recipes

**A new role.** Add it to `RoleCode` (`schemas/enums.py`), `ROLE_LABELS` (`core/labels.py`), `RoleCode` and `ROLE_LABELS` in the frontend (`lib/api/auth.ts`, `lib/role-labels.ts`), and the roles seed. Decide its rule in each `*_scope_conditions` function; an unlisted role sees nothing. Existing databases need an `INSERT` into `roles`.

**Scope by team / account / region.** Add a join table (like `user_accounts`), expose the user's ids on `UserSessionRead`, and extend the `*_scope_conditions` function. Keep the 404-on-out-of-scope behavior.

**A scheduled reminder.** Add a `scan_*` coroutine in `services/notification_scans.py` and call it from `run_all_scans()`. Give each notification a `dedupe_key` that includes whatever should re-arm it (see `scan_tasks_due`). Test it by calling the coroutine twice, as in `tests/test_notifications.py`.

**A lifecycle lock.** Put the "is this editable in state X?" check in one FastAPI dependency and return a structured `422 {code, message}`; the frontend reads `ApiError.code`.

**Changing the schema of a deployed database.** Write `db/add_<change>.sql` (idempotent: `IF NOT EXISTS`) *and* update the matching `tables/NN_*.sql`. Hand the script to whoever owns the database; do not run it yourself.

**Attachments on an entity.** Backend: in the entity's endpoint module, register its scoped by-id lookup once, `attachment_svc.register_target("<entity>", AttachmentTarget(load=_load_<entity>))` (optionally `write_roles=(...)` to limit uploads), and call `attachment_svc.delete_for_entity(db, "<entity>", obj.id)` in its delete endpoint (see `endpoints/leads.py`). No new table or route. Frontend: render `<AttachmentsPanel entityType="<entity>" entityId={id} />` for a saved record (see `components/leads/lead-form-drawer.tsx`). Visibility follows the entity's scope, so an out-of-scope record's files 404 too. Extensions and size are in `services/attachments.py` and `ATTACHMENT_MAX_MB`; keep `ATTACHMENT_ACCEPT` in `lib/api/attachments.ts` in step.

**Users and roles.** `components/users/` is the Admin screen (menu entry gated to `ADMIN` in `menu-config.ts`). Users are deactivated, never deleted. For a new role, follow *A new role* above; the screen picks it up from `/roles`. Per-user scope (team, account) belongs in the drawer as extra fields plus the join table from *Scope by team*.
