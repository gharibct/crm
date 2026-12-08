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

**A new role.** Roles are configuration: create it in Role Management (no code change). **A new permission** (a new guarded screen or action): add it to `PERMISSION_GROUPS` in `backend/app/core/permissions.py`, guard the route with `require_permission(...)` (or `scope.can(...)` in code), grant it to the seeded roles in `DEFAULT_ROLE_PERMISSIONS`, and add the `INSERT` for existing databases (as in `db/add_user_access_visibility.sql`). **A new sales record type** follows lead / opportunity visibility: build its conditions with `deps._sales_visibility(scope, Model, carries_values)` so the hierarchy, profiles and Corporate Teams apply.

**Scope by team / account / region.** Extend `Scope` / `build_scope` (it already holds managed teams and headed geographies / regions) and the `*_scope_conditions` function. Keep the 404-on-out-of-scope behavior.

**A scheduled reminder.** Add a `scan_*` coroutine in `services/notification_scans.py` and call it from `run_all_scans()`. Give each notification a `dedupe_key` that includes whatever should re-arm it (see `scan_tasks_due`). Test it by calling the coroutine twice, as in `tests/test_notifications.py`.

**A lifecycle lock.** Put the "is this editable in state X?" check in one FastAPI dependency and return a structured `422 {code, message}`; the frontend reads `ApiError.code`.
- On screens, render each unavailable action with `GatedButton` (`components/forms/gated-button.tsx`), passing the reason. It stays visible but disabled, shows the reason on hover, and keyboard and screen-reader users get it too.
- Work out the reasons in one function per entity that mirrors the API rules, e.g. `components/opportunities/opportunity-actions.ts`. Never scatter `disabled={...}` checks.
- Menu items can't show a hover title, so a disabled `DropdownMenuItem` prints its reason under the label.

**Export to Excel on a grid.** Add `<ExportButton title columns rows />` (`components/forms/export-button.tsx`) with an `ExportColumn<T>[]` (plain values, not rendered cells; `money: true` for amounts). For a server-paged list add a `fetchAll<X>(filter)` beside the hook in `lib/api/<resource>.ts` using `fetchAll` (`lib/api/paging.ts`) with the same parameters as the list; for an in-memory list return the filtered array. No backend work: `POST /exports/xlsx` formats the rows. Write a dedicated `/export` endpoint only when the file needs columns the list API doesn't return (as Opportunities and Leads do).

**Changing the schema of a deployed database.** Write `db/add_<change>.sql` (idempotent: `IF NOT EXISTS`) *and* update the matching `tables/NN_*.sql`. Hand the script to whoever owns the database; do not run it yourself.

**Attachments on an entity.** Backend: in the entity's endpoint module, register its scoped by-id lookup once, `attachment_svc.register_target("<entity>", AttachmentTarget(load=_load_<entity>))` (optionally `write_roles=(...)` to limit uploads), and call `attachment_svc.delete_for_entity(db, "<entity>", obj.id)` in its delete endpoint (see `endpoints/opportunities.py`). No new table or route. Frontend: render `<AttachmentsPanel entityType="<entity>" entityId={id} />` for a saved record (see `components/orders/order-form-drawer.tsx`). In drawers use the default compact layout. On a redesigned detail-page tab use `variant="full"` with a one-line `description`: it adds a drop zone, a file-type filter worked out from the extension, file tiles and disabled remove buttons with the reason. Both layouts confirm before removing. The list returns `uploaded_by_name` for display. Visibility follows the entity's scope, so an out-of-scope record's files 404 too. Extensions and size are in `services/attachments.py` and `ATTACHMENT_MAX_MB`; keep `ATTACHMENT_ACCEPT` in `lib/api/attachments.ts` in step.

**Users and roles.** `components/users/` is the Admin screen (menu entry gated to `ADMIN` in `menu-config.ts`). Users are deactivated, never deleted. For a new role, follow *A new role* above; the screen picks it up from `/roles`. Per-user scope (team, account) belongs in the drawer as extra fields plus the join table from *Scope by team*.

**A new classification dimension.** No code: add it on Sales Structure -> Sales Classifications. It appears in lead and opportunity forms, every filter bar, targets and the classification report.

**Audit with previous / new values.** Compute `crud.audit.diff(obj, changes)` before applying a PATCH and pass `details={"changes": delta}` to `record_audit`; `/history/{type}/{id}` and `<HistoryPanel>` show it.

## Theme and look and feel

The UI follows the UX team's blue-glass redesign (see `docs/UI_REDESIGN.md`). The earlier ProjectGovernance / teal look is retired.

**Colours live in one file: `frontend/src/app/theme.css`.** Each `--color-<name>` there becomes a Tailwind
utility (`bg-<name>`, `text-<name>`, `border-<name>`, `ring-<name>/20`) and a CSS variable
(`var(--color-<name>)`) for inline styles and chart fills. To re-brand, change the values there; no component
changes are needed.

- **Table headers are styled once, in `frontend/src/app/globals.css`** (`thead tr` / `thead th`), from the
  `table-header-bg / -fg / -border` tokens: a darker blue-grey band, 11px / 600 uppercase text, a 2px rule under
  it and a white separator between columns (both inset shadows, so they stay attached to the sticky cell). A
  hovered row that opts in with a `hover:bg-*` class gets a brand bar on its first cell, because the hover tint
  is too close to the header band.
  **A grid paginates or scrolls, never both.** A paginated grid has no vertical scrollbar: its page size is the
  number of rows that fit the window, from `useFitPageSize(rowHeight)` (`hooks/use-fit-page-size.ts`: window
  height minus 260px, which keeps the card title, the header row **and the pagination bar** in one view once the
  page is scrolled to the grid, with a row or two to spare; pass the grid's typical row height in px, measured
  in the app). A grid without pagination and with many rows (the report viewer) adds `grid-scroll` to its
  `overflow-x-auto` wrapper: it scrolls inside `calc(100vh - 10rem)` and its sticky header stays in view.
  A new table: `<div className="overflow-x-auto"><table><thead>…`; the header style needs nothing more.
- Never write a hex colour in a component. ESLint (`eslint.config.mjs`) rejects `#rrggbb` in source. Add a token
  to `theme.css` and use its name.
- Token groups:
  - `brand`, `link`, `highlight`; page surfaces `page-bg`, `surface`, `line`
  - `nav-*` (sidebar)
  - `field-*` (inputs)
  - `table-*`
  - brand shades `brand-dark`, `brand-light`, `brand-soft`, `brand-wash`, `brand-border(-soft)`, `brand-disabled`;
    surfaces `surface-subtle`, `line-soft`, `lane-bg`; text `ink`, `ink-body`, `ink-muted`
  - status tones `success` / `warning` / `danger` / `info` (each with `-soft`; plus `-strong` / `-wash` companions),
    `attention-*` (days-in-stage highlight), `upcoming-*`
  - leads / opportunities: `status-{lead,opportunity,won,lost}-{bg,fg}` (status labels), `lost*`, `group-*`
    (summary cards, Kanban columns), `funnel-*` (Funnel bands), `stage-*` (stage arrows and progress), `next-*`
    (Next steps card), `road*` (stage history)
  - `activity-*` (activity types), `file-*` (attachment types), `sentiment-neutral`
  - `chip-*`, `login-*`
  - dashboards: `forecast-*` (Pipeline & Forecast), `perf-*` (Sales Performance), `bar-*` (gross / weighted bars);
    dashboard cards are plain HTML/CSS bars in `components/dashboard/` (no chart library)
- **Redesign 2026-11 palette:** the header comment of `theme.css` maps every hex in
  `design-ideas/redesign-2026-11/*.dc.html` to its token. Look a mockup colour up there; never paste it.
- The `slate-*`, `red-*`, `amber-*`, `emerald-*`, `blue-*`, `violet-*` and `orange-*` scales are also declared in
  `theme.css`, so those classes are retinted from there too.
- Sub-stage colours are configuration data (Administration), not theme colours.
- **Sidebar:** entries and groups come from `lib/menu-config.ts`. Each group renders as an uppercase section
  label (`nav-section`) followed by its links; the selected link is a solid `nav-active` pill with
  `nav-active-fg` text. Entries of the groups in `ICON_GROUPS` (Dashboards) show their icon, the others are
  indented links.
  - There is no Notifications menu entry: the header bell is the way in (its "view all" opens `/notifications`).
- **List filters:** use `FilterToolbar` / `SearchFilter` / `SelectFilter` from `components/forms/filter-toolbar.tsx`.
  - Search and combos sit on one line with fixed widths.
  - The empty option reads "<Field> [All]".
  - A Reset link appears while a filter is set.
  - Wrap a `ResourcePicker` in a `w-52` div and pass `className="h-9 text-sm"`.
  - Never lay filters out in an equal-cell grid.
  - *Redesign 2026-11:* keep **3-4 primary filters** on the line; put the rest in the `more` prop (each in a
    `MoreFilterField`), which adds a "More filters (n)" toggle (`moreCount` = filters in the panel) and a panel
    under the line. Pass `chips` (`{key, label: "Field: value", onRemove}`) for **every** active filter, visible or
    in the panel, so each can be removed in one click. Don't build a second toolbar.
  - Worked example: the Opportunity list. `opportunity-list-controls.tsx` holds the toolbar and lifecycle
    cards; `opportunity-list-model.ts` holds the chip labels, the default card and the URL → API filter mapping.
    Summary counts come from the server (`/opportunities/summary`), never from the loaded page.
- **Drawer or full page** (*UX rule, 2026-11-04*): add/edit forms use the right-hand drawer, except Sales
  Opportunity New/Edit, which is a full page. Use a full page only when a form has more than about 20 fields,
  needs a summary or checklist beside it, and is reviewed before saving.
- **Full-page form exception** (*decision 2026-11-03, redesign*): **New and Edit Opportunity** are full pages
  (`/opportunities/new`, `/opportunities/[id]/edit`), not a drawer. Both render `OpportunityPageForm`
  (`components/opportunities/opportunity-page-form.tsx`): `new-opportunity-view.tsx` / `edit-opportunity-view.tsx` load
  the data, `opportunity-form-tracking.ts` holds Edit's change tracking and PATCH builder, and
  `opportunity-form-rail.tsx` the summary column.
  - Layout: numbered sections, plus a summary column that stays in view with a preview and the required-fields
    checklist.
  - Create stays in the `StickyActionBar`, disabled with the reason until the checklist is complete.
  - Every other register keeps the right drawer. The drawers' shared `Section` block is in
    `components/forms/form-section.tsx`.
  - `opportunity-form-model.ts` holds the draft, the required-field rules and the payload. Change a rule there and
    in the API together; the Edit locks mirror `services/opportunities.check_edit_locks`.
  - On Edit, show a locked field disabled with its reason (the form's `Tracker.lock`), never hidden.
  - Links that start a new initiative go to `/opportunities/new?account=&account_name=&follow_on=&name=`. Old
    `/initiatives?create=1…` links are forwarded.
- **Initiative stage pieces** (`components/shared/`, redesign 2026-11), reuse them on every screen:
  - `stage-badges.tsx`: `MainStatusBadge` (reads Won / Lost once closed), `SubStageBadge`, `FunnelCodeBadge`.
  - `stage-arrow-bar.tsx`: `StageArrowBar` shows only the current Main Status's sub-stages as chevrons;
    `stageArrowsFor(cfg, subStage)` builds them from configuration. Display only: stages change through the
    Change stage action.
  - `next-steps-card.tsx`: `NextStepsCard`, the highlighted card with a checklist, an optional footer and one
    primary action. The caller passes the steps and their done state (derived from the record, not stored).
    A step whose `done` is undefined is guidance only and shows a bullet, not a box. The initiative wording is in
    `lib/next-steps.ts`.
- **Activity timeline** (`components/activities/activity-timeline-cards.tsx`, redesign 2026-11):
  `ActivityTimelineCards` takes any activity filter (initiative, account, contact). Type filters run on the server,
  with chip counts from `GET /activities/type-counts` (same filters and scope as the list, built by
  `services/engagement.py::activity_filter_conditions`).
  - Icons and tile colours per type come from `activity-type-style.ts`. Types are Administrator-maintained, so it
    matches on the label wording; extend its rules when a new type needs its own icon.
  - The older list-style `ActivityTimeline` remains on screens not yet redesigned.
- **Log activity and Task drawers** (decision 2026-11-04): never build another activity or task form. Render
  `ActivityFormDrawer` (`components/activities/activity-form-drawer.tsx`) or `TaskFormDrawer`
  (`components/tasks/task-form-drawer.tsx`) and pass a `preset` for the page's context:
  - initiative: `{ context_type: "initiative", initiative_id, initiative_label }`;
  - account: `{ context_type: "account", account_id, account_name }`;
  - contact: the account preset plus `contact_ids: [contactId]` (see `contact-detail-view.tsx`);
  - optionally `type_id` to pre-select the type (the Log activity split button).
  The task preset takes `account_*`, `initiative_*` or `source_activity_id` / `source_label`.
  - Templates, the usual-assignee hint and due presets are in `components/tasks/task-form-parts.tsx`; both
    drawers use them.
  - The automatic subject's wording per type is `subjectPhrase` in `activity-type-style.ts`, matched on the
    type label like the icons.
  - Chip / tile pickers use `ChoiceChips` (`components/forms/choice-chips.tsx`): single or `multiple`, pill or
    `size="tile"`. Use it for short fixed lists instead of a dropdown.
- **Detail-page tabs:** `Tabs` from `components/shared/page-shell.tsx` with `variant="pill"`, the redesign tab bar.
  The default underline variant stays for screens not yet redesigned.
