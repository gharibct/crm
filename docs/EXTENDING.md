# Adding a feature

The Customer Order slice is the worked example (the pre-V1 `Lead` slice was removed by the V1 refactor). Add an entity by copying its slice, in this order. Every step has a file to copy from.

| # | Step | Copy from | Notes |
|---|---|---|---|
| 1 | SQL | `db/tables/09_customer_orders.sql` | Next number (12_...); add an `\ir` line to `db/run_all.sql`. Index FKs and filter columns. |
| 2 | Model | `backend/app/models/order.py` (`CustomerOrder`) | `Base, UUIDPrimaryKey, TimestampColumns`. Enums stored as text. |
| 3 | Enums + schemas | `schemas/enums.py`, `schemas/order.py` | `Create` / `Update` (all optional) / `Read`. |
| 4 | CRUD | `crud/base.py` | `CRUDBase` fills id and timestamps (or build the row in the endpoint, as `endpoints/orders.py` does). |
| 5 | Code prefix | `services/code_generator.py` | One line in `_PREFIXES` if the entity has a human code. |
| 6 | Scope | `api/deps.py::order_scope_conditions` (`Scope`) | Decide who sees which rows. Applied to the list query **and** every by-id lookup. |
| 7 | Endpoint | `api/v1/endpoints/orders.py` | Role guards in `dependencies=[...]`, audit row, `notify()` where someone must hear about it. Register in `api/v1/router.py`. |
| 8 | Tests | `tests/test_orders.py` | Happy path, validation, **each role's access and scope**, audit. Use the `as_user` / `seller` / `manager` / `head` fixtures. |
| 9 | Frontend API | `lib/api/orders.ts` | Types mirror the schemas; one query-key prefix; invalidate on mutation. |
| 10 | Frontend screen | `components/orders/` | List view + right-drawer form; loading, empty and error states. |
| 11 | Route + menu | `app/(app)/orders/page.tsx`, `lib/menu-config.ts` | Page is metadata + one view. |
| 12 | Gates | | `pytest`, `npm run typecheck`, `npm run lint`, `npm run build` all clean. |

Rules that apply to every step are in [CLAUDE.md](../CLAUDE.md).

## Recipes

**A new role.** Add it to `RoleCode` (`schemas/enums.py`), `ROLE_LABELS` (`core/labels.py`), `RoleCode` and `ROLE_LABELS` in the frontend (`lib/api/auth.ts`, `lib/role-labels.ts`), and the roles seed. Decide its rule in each `*_scope_conditions` function; an unlisted role sees nothing. Existing databases need an `INSERT` into `roles`.

**Scope by team / account / region.** Extend `Scope` / `build_scope` (it already holds managed teams and headed geographies / regions) and the `*_scope_conditions` function. Keep the 404-on-out-of-scope behavior.

**A scheduled reminder.** Add a `scan_*` coroutine in `services/notification_scans.py` and call it from `run_all_scans()`. Give each notification a `dedupe_key` that includes whatever should re-arm it (see `scan_tasks_due`). Test it by calling the coroutine twice, as in `tests/test_notifications.py`.

**A lifecycle lock.** Put the "is this editable in state X?" check in one FastAPI dependency and return a structured `422 {code, message}`; the frontend reads `ApiError.code`.

**Changing the schema of a deployed database.** Write `db/add_<change>.sql` (idempotent: `IF NOT EXISTS`) *and* update the matching `tables/NN_*.sql`. Hand the script to whoever owns the database; do not run it yourself.

**Attachments on an entity.** Backend: in the entity's endpoint module, register its scoped by-id lookup once, `attachment_svc.register_target("<entity>", AttachmentTarget(load=_load_<entity>))` (optionally `write_roles=(...)` to limit uploads), and call `attachment_svc.delete_for_entity(db, "<entity>", obj.id)` in its delete endpoint (see `endpoints/initiatives.py`). No new table or route. Frontend: render `<AttachmentsPanel entityType="<entity>" entityId={id} />` for a saved record (see `components/orders/order-form-drawer.tsx`). Visibility follows the entity's scope, so an out-of-scope record's files 404 too. Extensions and size are in `services/attachments.py` and `ATTACHMENT_MAX_MB`; keep `ATTACHMENT_ACCEPT` in `lib/api/attachments.ts` in step.

**Users and roles.** `components/users/` is the Admin screen (menu entry gated to `ADMIN` in `menu-config.ts`). Users are deactivated, never deleted. For a new role, follow *A new role* above; the screen picks it up from `/roles`. Per-user scope (team, account) belongs in the drawer as extra fields plus the join table from *Scope by team*.

**A new classification dimension.** No code: add it on Sales Structure -> Sales Classifications. It appears in initiative forms, every filter bar, targets and the classification report.

**Audit with previous / new values.** Compute `crud.audit.diff(obj, changes)` before applying a PATCH and pass `details={"changes": delta}` to `record_audit`; `/history/{type}/{id}` and `<HistoryPanel>` show it.

## Theme and look and feel

The UI follows the ProjectGovernance look (dark teal sidebar with section labels, single-line filter rows).

**Colours live in one file: `frontend/src/app/theme.css`.** Each `--color-<name>` there becomes a Tailwind
utility (`bg-<name>`, `text-<name>`, `border-<name>`, `ring-<name>/20`) and a CSS variable
(`var(--color-<name>)`) for inline styles and chart fills. To re-brand, change the values there; no component
changes are needed.

- Never write a hex colour in a component. ESLint (`eslint.config.mjs`) rejects `#rrggbb` in source. Add a token
  to `theme.css` and use its name.
- Token groups:
  - `brand`, `link`, `highlight`; page surfaces `page-bg`, `surface`, `line`
  - `nav-*` (sidebar)
  - `field-*` (inputs)
  - `table-*`
  - status tones `success` / `warning` / `danger` / `info` (each with `-soft`)
  - `chip-*`, `login-*`
  - dashboards: `forecast-*` (Pipeline & Forecast), `perf-*` (Sales Performance), `bar-*` (gross / weighted bars);
    dashboard cards are plain HTML/CSS bars in `components/dashboard/` (no chart library)
- The `slate-*`, `red-*`, `amber-*`, `emerald-*`, `blue-*`, `violet-*` and `orange-*` scales are also declared in
  `theme.css`, so those classes are retinted from there too.
- Sub-stage colours are configuration data (Administration), not theme colours.
- **Sidebar:** entries and groups come from `lib/menu-config.ts`. Each group renders as an uppercase section
  label (`nav-section`) followed by its links; the selected link is a solid `nav-active` pill with
  `nav-active-fg` text. Entries of the groups in `ICON_GROUPS` (Dashboards) show their icon, the others are
  indented links.
- **List filters:** use `FilterToolbar` / `SearchFilter` / `SelectFilter` from `components/forms/filter-toolbar.tsx`.
  - Search and combos sit on one line with fixed widths.
  - The empty option reads "<Field> [All]".
  - A Reset link appears while a filter is set.
  - Wrap a `ResourcePicker` in a `w-52` div and pass `className="h-9 text-sm"`.
  - Never lay filters out in an equal-cell grid.
