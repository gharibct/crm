# Source map: what came from Project Governance

Reference for where every part of this framework came from, what was changed on the way, and what was left behind. Use it when a new product needs a feature the base does not have yet: find the feature in "Not copied" below, open the named source files, and copy it in with the procedure at the end.

- **Source repo:** `C:\dev\ProjectGovernance`, branch `left-menu-changes`, last commit `c66a507` ("entra id integration"), snapshot taken 2026-10-22.
- **Paths below** are relative to each repo root. The same relative path exists in both repos unless a "Source" column says otherwise.
- The source repo has moved on since the snapshot. Treat it as a quarry, not a dependency: copy, adapt, test, and do not link back to it.

## Legend

| Tag | Meaning |
|---|---|
| **Verbatim** | Byte-identical to the source. |
| **Scrubbed** | Same code; only comments and docstrings were reworded to remove domain language. |
| **Adapted** | Code changed. The "Change" column says what. |
| **New** | Written for the framework (no source file, or a different design). |

---

## 1. Backend

### Core (`backend/app/core/`)

| File | Tag | Change |
|---|---|---|
| `config.py` | Adapted | Added `app_name`, `attachment_max_mb`; `ONELOGIN_*` became `ENTRA_*`; domain settings removed. |
| `db.py` | Adapted | `NullPool` for SQLite so dev/test don't share connections. |
| `security.py` | Verbatim | API-key check, scrypt hash/verify. |
| `session.py` | Adapted | Cookie renamed `pg_session` to `app_session`. |
| `scheduler.py` | Scrubbed | APScheduler wiring for the daily scans. |
| `labels.py` | Adapted | Only the three framework roles. Source `ROLE_LABELS` has the full domain role set. |

### Models, schemas, CRUD

| File | Tag | Change |
|---|---|---|
| `models/mixins.py`, `models/types.py`, `models/audit.py` | Verbatim | `UUIDPrimaryKey`, `TimestampColumns`, `PortableJSON`, `UserActivityLog`. |
| `models/notification.py` | Scrubbed | |
| `models/users.py` | Adapted | `Role`, `User` (with `entra_oid`); source also carries geo/account scope relations. |
| `models/sequences.py` | Adapted | `IdSequence` for human-readable codes. |
| `models/item.py` | New | Reference entity. |
| `models/attachment.py` | New | Polymorphic attachments. Source equivalent is `models/report_attachments.py` (tied to two report tables). |
| `schemas/common.py`, `schemas/notification.py` | Verbatim | `Page[T]`, notification schemas. |
| `schemas/users.py` | Adapted | Dropped scope ids from the session user. |
| `schemas/enums.py` | Adapted | Only `RoleCode` and `ItemStatus`. Source file holds every domain enum. |
| `schemas/item.py`, `schemas/attachment.py` | New | |
| `crud/base.py`, `crud/notification.py`, `crud/users.py` | Verbatim | `CRUDBase` fills id and timestamps. |
| `crud/audit.py` | Adapted | Reduced to `record_audit()`. |
| `crud/item.py` | New | |

### API (`backend/app/api/`)

| File | Tag | Change |
|---|---|---|
| `deps.py` | Adapted | Kept: pagination, `get_current_user`, `get_role_code`, `require_role`. Domain scope helpers (`project_scope_conditions` etc.) replaced by `item_scope_conditions`; `OVERSIGHT_ROLES = (ADMIN, MANAGER)`. |
| `v1/factory.py` | Scrubbed | `build_crud_router` for simple resources. |
| `v1/router.py` | Adapted | Registers only framework routers. |
| `v1/endpoints/auth.py` | Adapted | Kept: login (`no_password`/`password`), change-password, Entra login/callback + `resolve_entra_user`, `/me`, logout. OneLogin renamed Entra. |
| `v1/endpoints/users.py` | Adapted | Kept roles/users list, create, update, password. **Added**: audit rows, self-lockout guard, duplicate-email 409, null-means-no-change. Source also has account/proxy delivery-manager endpoints and an unallocate-on-role-change side effect. |
| `v1/endpoints/notifications.py` | Verbatim | Inbox list, mark read. |
| `v1/endpoints/items.py` | New | Reference module. |
| `v1/endpoints/attachments.py` | New | Generic; see `services/attachments.py`. |
| `main.py` | Adapted | Title from `settings.app_name`; domain routers and global activity dependency removed. |

### Services

| File | Tag | Change |
|---|---|---|
| `notifications.py` | Adapted | The `notify()` write path and `dedupe_key`; domain notification types removed. |
| `notification_scans.py` | Adapted | Source has many domain scans; framework has `scan_items_due` + `run_all_scans()`. |
| `code_generator.py` | Adapted | `_PREFIXES` reduced to `ITEM` (ITM). |
| `attachments.py` | New | Registry + storage. |

### Scripts and tests

| File | Tag | Change |
|---|---|---|
| `scripts/set_password.py`, `scripts/__init__.py` | Verbatim | |
| `scripts/bootstrap_sqlite.py` | Adapted | One-line change (imports the router so models register). |
| `scripts/seed_sqlite_dev.py` | Adapted | Seeds roles + `admin/manager/member@example.com` only. |
| `tests/conftest.py` | Adapted | Temp SQLite + temp `DOCUMENT_STORAGE_DIR`; `as_user` fixtures for the three roles + `member2`. |
| `tests/test_auth_entra.py` | Adapted | Source: `tests/test_auth_entra.py`. |
| `tests/test_notifications.py` | Adapted | Source: `tests/test_notifications.py`. |
| `tests/test_users.py` | Adapted | Source: `tests/test_users*`/`test_authorization.py` ideas; extended with lockout, audit, duplicate email. |
| `tests/test_auth.py` | New | Covers the same ground as source `test_auth_password.py` and `test_auth_change_password.py`, written fresh. |
| `tests/test_items.py`, `tests/test_attachments.py` | New | |
| `pytest.ini`, `requirements.txt` | Verbatim | |

## 2. Database (`db/`)

| File | Tag | Source |
|---|---|---|
| `tables/01_users_roles.sql` | New | Condensed from `tables/02_users_roles.sql` (+ `entra_oid`). |
| `tables/02_items.sql` | New | Also holds `id_sequences` (source: `23_id_sequences.sql`). |
| `tables/03_notifications_audit.sql` | New | Merges `51_notifications.sql` and `22_audit_activity_log.sql`. |
| `tables/04_attachments.sql` | New | Generic; source `56_report_attachments.sql` is report-specific. |
| `run_all.sql`, `seed_deployment.sql` | Adapted | Framework tables and three roles only. |

Rules carried over: hand-written SQL is the schema source of truth, no CHECK constraints, enums stored as text, ids and timestamps filled in code, FKs and filter columns indexed.

## 3. Frontend

### Config

| File | Tag | Change |
|---|---|---|
| `components.json`, `eslint.config.mjs`, `postcss.config.mjs`, `tsconfig.json`, `AGENTS.md`, `CLAUDE.md` | Verbatim | |
| `package.json` | Adapted | Dropped tiptap, xlsx, Playwright; renamed. |
| `next.config.ts` | Scrubbed | `/api/v1` rewrite to the backend. |
| `.env.example`, `.gitignore`, `next-env.d.ts` | Adapted | |

### App routes (`src/app/`)

| File | Tag | Change |
|---|---|---|
| `globals.css`, `global-error.tsx`, `page.tsx` | Verbatim | |
| `layout.tsx` | Adapted | App name from `app-config.ts`. |
| `(app)/layout.tsx` | Scrubbed | AuthGuard + shell. |
| `(app)/notifications/page.tsx` | Adapted | |
| `login/page.tsx`, `login/callback/page.tsx` | Adapted | Entra flow; `HOME_ROUTE` redirect. |
| `(app)/items/page.tsx`, `(app)/users/page.tsx` | New | |

### Libs, stores, hooks

| File | Tag | Change |
|---|---|---|
| `lib/utils.ts`, `lib/format-date.ts`, `hooks/use-debounced-value.ts` | Verbatim | |
| `lib/api/client.ts`, `lib/api/query-provider.tsx` | Scrubbed | Fetch wrapper with session cookie + `X-API-Key`, `ApiError.code`, `postForm`, `getBlob`. |
| `lib/api/auth.ts`, `lib/api/notifications.ts` | Adapted | |
| `lib/api/users.ts` | Adapted | Added `useUsers` (paged admin list). Source: same file plus project/account pickers. |
| `lib/api/items.ts`, `lib/api/attachments.ts` | New | Source equivalent of the latter: `lib/api/report-attachments.ts`. |
| `lib/menu-config.ts` | Adapted | Flat `MENU` + `menuForRole`. Source has the grouped, per-project/account menu. |
| `lib/role-labels.ts` | Adapted | Three roles. |
| `lib/app-config.ts` | New | `APP_NAME`, `APP_TAGLINE`, `HOME_ROUTE`, `SESSION_STORAGE_KEY`. |
| `stores/page-banner.ts` | Scrubbed | Toast + banner feedback. |
| `stores/session.ts` | Adapted | No "Work as" context. Source: `stores/session.ts` + `stores/entity-context.ts`. |

### Shell, auth, feedback

| File | Tag | Change |
|---|---|---|
| `shell/global-mutation-overlay`, `notifications-bell`, `page-breadcrumb`, `profile-menu` | Verbatim | |
| `shell/page-banner`, `page-banner-navigation-listener`, `auth-guard` | Scrubbed | |
| `shell/app-header`, `app-footer`, `app-sidebar` | Adapted | Sidebar is a flat role-filtered list; header has no role switcher. |
| `auth/login-form.tsx` | Adapted | Removed the dead "Forgot password?" link and the non-functional "Remember this device" box. |
| `shared/query-error-state.tsx` | Adapted | Links to `HOME_ROUTE`. |
| `notifications/notifications-view.tsx` | Verbatim | |

### Shared UI kit

| File | Tag | Change |
|---|---|---|
| `ui/*` (button, checkbox, dialog, dropdown-menu, input, label, native-select, popover, sheet, textarea) | Verbatim | shadcn/Radix primitives; sheet width is the shared drawer width. |
| `forms/confirmation-dialog`, `sticky-action-bar` | Verbatim | |
| `forms/entry-form`, `empty-state`, `filtered-combo`, `multi-select-checklist`, `pagination-bar`, `register-table` | Scrubbed | |
| `forms/form-primitives` | Adapted | AI badge removed. |
| `forms/resource-picker` | Adapted | Imports from `@/lib/api/users`. Source also has `employee-picker`, `project-picker`. |
| `forms/status-badge` | Adapted | Added `done`, `active`, `inactive` tones. |

### Feature screens (all New)

| Path | What it demonstrates |
|---|---|
| `components/items/` | List view + right-drawer form, scope, role-gated actions, attachments in the drawer. |
| `components/users/` | Admin users screen. Source equivalent: `components/admin/user-form-drawer.tsx`, `create-user-panel.tsx`. |
| `components/attachments/attachments-panel.tsx` | Generic file list + uploader. Source: `components/reporting/report-attachments-section.tsx`. |

## 4. Deliberately changed on the way in

| Change | Why |
|---|---|
| Removed the "Work as" role switcher, geo/account scope tables and per-project menus | Domain-specific. Recipe for scope by team/account is in `docs/EXTENDING.md`. |
| Cookie `pg_session` to `app_session`; local-storage key to `app-session` | Avoid collisions with the source app on localhost. |
| `ONELOGIN_*` to `ENTRA_*` | The source app now signs in through Microsoft Entra ID. |
| Attachments made polymorphic instead of per-report | One upload path for every entity. |
| Uploads are immediate (record must exist) | Source queues files client-side until "Save Report". |
| Users are deactivated, never deleted | Keeps owners and audit history valid. |

## 5. Not copied: where to find it

| Feature | Source locations | Bring-in notes |
|---|---|---|
| **Bulk Excel import / templates** | `backend/app/master_data/` (`registry`, `introspection`, `import_template`, `generate_template`, `business_keys`, `enum_columns`), `api/v1/endpoints/import_templates.py`, `scripts/import_master_data.py`, `scripts/generate_master_data_template.py`, `scripts/import_users.py` + `users_sample.csv`; frontend `components/forms/register-import-dialog.tsx`, `register-import-toolbar.tsx`, `lib/excel-io.ts`, `lib/register-import-match.ts`, `components/admin/bulk-project-import-panel.tsx`; tests `test_master_data_import.py`, `test_master_data_template.py`, `test_import_templates.py`; docs `Import-Excel-Template-Readme.md` | Re-add `xlsx` to `package.json`. Keep `import_templates/` and `import_template_dir` setting (already in `config.py`). Register entities in `registry.py`; keep the readme listing every grid. |
| **AI suggestions** | `api/v1/endpoints/ai_suggestions.py`, `ai_row_suggestions.py`; `models/`+`schemas/`+`crud/ai_row_suggestions.py`, `schemas/ai_suggestions.py`; `db/tables/30_ai_field_suggestions.sql`, `31_ai_row_suggestions.sql`; frontend `components/ai/`, `lib/api/ai-suggestions.ts`, `ai-row-suggestions.ts`; docs `AI-Implementation.md`; test `test_ai_suggestions.py` | Must stay gated behind an explicit Apply/Load button, shown only for that visit; human values remain authoritative and separate. |
| **Document processing (AI hub)** | `api/v1/endpoints/documents.py`, `db/tables/32_project_documents.sql`, `components/ai-hub/document-processing.tsx`, `lib/api/documents.ts`; test `test_documents.py` | Can reuse `services/attachments.py` for the storage half. |
| **Playwright e2e** | `frontend/e2e/` (`auth.setup.ts`, `utils/`, one spec per flow), `frontend/playwright.config.ts`, `docs/e2e-test-flow.csv` | Log in once per role in a setup project and reuse storageState. |
| **Pre-release check** | `scripts/pre-release-check.ps1` | Fresh SQLite backend, pytest, frontend build, lint. |
| **Scope by team / account / geo** | `db/tables/33_user_scope_assignments.sql`, scope helpers in `api/deps.py`, `models/users.py`, `schemas/users.py` (session scope ids) | Keep the 404-on-out-of-scope rule. Recipe in `docs/EXTENDING.md`. |
| **"Work as" role switcher / contexts** | `stores/entity-context.ts`, `project-context.ts`, `account-context.ts`, `components/project-context/`, `components/shell/app-header.tsx` | Only add if one user genuinely acts under several roles. |
| **Lifecycle locks and report locks** | `services/report_lock.py`, `services/activity_restriction.py`, `components/forms/activity-gate.tsx`, test `test_baseline_lock.py` | One FastAPI dependency returning structured `422 {code, message}`; frontend reads `ApiError.code`. |
| **Copy from latest report** | `services/copy_from_latest.py`, `components/forms/copy-from-latest-button.tsx` | |
| **Approval workflows** | `api/v1/endpoints/de_approval.py`, `pending_approvals.py`, `services/approval_readiness.py`, `services/amendment.py`, `db/tables/48_project_amendments.sql` | |
| **Dashboards and rollups** | `api/v1/endpoints/dashboard.py`, `services/dashboard.py`, `*_rollup.py`, `components/dashboard/` | Domain-heavy; take the query shapes, not the screens. |
| **Rich text / content builder** | `components/executive-content-builder/` | Needs tiptap in `package.json`. |
| **Forgot password / remember device** | Not implemented in the source either (the UI elements were dead) | Build for real or leave out. |
| **Domain screens** (projects, RAID logs, DE assessment, measurement, contractual, health, reporting) | Everything else under `backend/app/api/v1/endpoints/` and `frontend/src/components/` | Out of scope for a base. Use as examples of the patterns the framework documents. |
| **Deployment docs** | `deployment.md`, `EC2-deployment-steps.md`, `Authentication.md`, `technical-points.md` | Reuse once the new product has an environment. Check `Authentication.md` for the sign-in setup notes (it did not mention Entra when this map was written, so the Entra setup steps are in `backend/.env.example` and `README.md`). |

## 6. Procedure: copy a feature into the framework

1. **Locate** the feature in section 5 (or in the source repo) and read its backend, SQL, frontend and tests together.
2. **Copy** into the matching framework folders, keeping the layout in `CLAUDE.md` section 2.
3. **Strip domain**: product names, roles that don't exist here, project/account/geo references, domain enums, and comments that name the source app. A grep for the source product's name must come back empty.
4. **Wire in**: SQL file with the next number + `run_all.sql`; model; enum values; code prefix; router in `api/v1/router.py`; menu entry in `lib/menu-config.ts`; any new dependency in `requirements.txt` or `package.json`.
5. **Re-check authorization**: scope on the list query and every by-id lookup, role guards in `dependencies`, 404 for out-of-scope.
6. **Port or write tests** using the `as_user` fixtures: happy path, validation, each role's access, audit.
7. **Run the gates**: `pytest`; `npm run typecheck`, `npm run lint`, `npm run build`.
8. **Record it**: add the feature to the tables above (tag, change, source path), and to `README.md` and `docs/EXTENDING.md` if it adds a recipe.

## 7. CRM domain (added after the snapshot)

The CRM was converted from the prototype `D:\BCT\projects\crm-proto` (React + localStorage). Nothing was copied
verbatim: the prototype's data model (`src/types.ts`), rules (`src/lib/calc.ts`, page handlers) and seed
(`src/data/seed*.ts`) were re-implemented server-side. Rules and decisions: `docs/REQUIREMENTS.md`.

| Prototype | Framework |
|---|---|
| `types.ts`, `store.tsx` (localStorage) | `db/tables/05..10_*.sql`, `backend/app/models/{config,org,customers,opportunity,target,engagement}.py` |
| `lib/calc.ts` (filters, summaries, achievement, planning permission) | `services/opportunities.py`, `services/analytics.py`, `services/targets.py`, `services/reference.py` |
| `pages/Reports.tsx` | `services/reports.py` (generic `ReportResult`), `components/reports/` |
| `data/seed.ts`, `seedExtra.ts` | `scripts/seed_sqlite_dev.py` (demo), `scripts/baseline.py` + `db/seed_deployment.sql` (baseline) |
| `pages/*` | `components/{dashboard,opportunities,leads,interests,accounts,activities,tasks,planning,reports,org,admin}/` |
| Role switcher, demo reset, demo guide, command palette | Dropped (real sign-in; see REQUIREMENTS "Not carried over") |

The framework's `Item` reference module was removed; the Lead slice is now the template (EXTENDING.md).

