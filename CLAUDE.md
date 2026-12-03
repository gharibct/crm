# App Framework: Agent Guide

Base for new apps on a proven stack: auth (password / Entra SSO), roles with row-level scope, a drawer-based UI kit, in-app notifications with scheduled scans, audit, and the CRMpulse V1 domain (finalized requirements in `docs/CRM_V1_Module_Functional_Requirements.docx`; implemented rules in docs/REQUIREMENTS.md). Read fully before writing code. Follow the rules literally; deviate only when the user says so.

`<entity>` / `<Entity>` = your domain object. **The Customer Order slice is the template**: backend `models/order.py`, `schemas/order.py`, `api/v1/endpoints/orders.py`, `tests/test_orders.py`, `db/tables/09_customer_orders.sql`; frontend `lib/api/orders.ts`, `components/orders/`, `app/(app)/orders/`. Richer patterns: Opportunities and Leads (`services/opportunities.py`, `services/leads.py`, shared rules in `services/sales_common.py`; structured lifecycle errors, stage history, Convert), analytics (`services/analytics.py`, `services/reports.py`). See docs/EXTENDING.md for the step-by-step.

## 1. Stack

| Layer | Choice |
|---|---|
| Backend | Python 3.12, FastAPI, async SQLAlchemy 2.0 (`Mapped[]` style), Pydantic v2 + pydantic-settings, asyncpg (Postgres) / aiosqlite (local dev + e2e), APScheduler, openpyxl, PyJWT |
| Frontend | Next.js (App Router, Turbopack), React 19, TypeScript strict, Tailwind v4, shadcn/ui + Radix, TanStack Query v5, Zustand, sonner (toasts), lucide-react |
| DB | PostgreSQL. **Hand-written SQL is the schema source of truth** (no Alembic) |
| Tests | pytest + pytest-asyncio (`asyncio_mode=auto`), httpx ASGITransport; Playwright e2e |
| Auth | Signed session cookie + shared `X-API-Key`; `AUTH_TYPE` = `no_password` \| `password` (scrypt) \| `entra` (Microsoft Entra ID OIDC) |

Next.js here has breaking changes vs. training data: read `node_modules/next/dist/docs/` before writing Next code. `frontend/AGENTS.md` carries that warning.

## 2. Repo layout

```
backend/
  app/
    main.py            # app, CORS, SessionMiddleware, router wiring, lifespan (scheduler)
    core/              # config.py (Settings), db.py (engine/Base/get_db), security.py, session.py, scheduler.py, labels.py
    api/deps.py        # get_current_user, require_role, pagination_params, Scope + per-entity *_scope_conditions
    api/v1/router.py   # includes every endpoint module (auth is mounted in main.py)
    api/v1/factory.py  # build_crud_router for simple resources
    api/v1/endpoints/  # auth, users, notifications, attachments, config, sales_structure, accounts, leads, opportunities, orders, engagement, targets, analytics, history
    models/            # SQLAlchemy models (+ mixins.py: UUIDPrimaryKey, TimestampColumns; types.py: PortableJSON)
    schemas/           # Pydantic: <X>Create / <X>Update / <X>Read; enums.py (StrEnums); common.py (Page[T])
    crud/              # CRUDBase generic + per-model modules; audit.py (record_audit)
    services/          # business logic: leads, opportunities, sales_common, accounts, orders, targets, analytics, reports, notifications, scans, attachments, excel, code_generator
  scripts/             # bootstrap_sqlite, seed_sqlite_dev, set_password
  tests/               # conftest.py (temp SQLite, seeded roles/users, as_user fixtures) + test_<feature>.py
  import_templates/    # (empty) hand-formatted Excel templates, once an import feature exists
db/
  run_all.sql          # runs tables/*.sql in dependency order
  tables/NN_<name>.sql # fresh-install schema (numbered)
  seed_deployment.sql  # roles a fresh deployment needs
frontend/
  src/app/(app)/<route>/page.tsx   # thin: metadata + one <XView/>; (app)/layout.tsx wraps AuthGuard + shell
  src/app/login/                   # login + Entra callback
  src/components/<feature>/        # feature views; ui/ (shadcn primitives); forms/ (shared form kit); shell/ (sidebar with Work as/bell/profile, phone bar); shared/
  src/lib/api/client.ts            # the only fetch wrapper; one <resource>.ts per backend resource
  src/lib/                         # app-config.ts (name, home route), menu-config.ts, role-labels.ts, format-date.ts, utils.ts (cn)
  src/stores/                      # zustand: session, page-banner
  src/hooks/  next.config.ts (API rewrite)
docs/                              # extension notes (EXTENDING.md)
```

## 3. Backend rules

**Layering:** endpoint (HTTP + auth) → crud (persistence) → services (business rules). Never put business logic in endpoints or SQL in services' callers' routes beyond simple queries.

**Config:** every setting lives in `core/config.py` (`Settings`, `.env`), mirrored in `.env.example`. No `os.environ` elsewhere. Never commit `.env`.

**DB session:** `get_db` yields a session, commits on success, rolls back on error. Don't call `commit()` in endpoints. Use `await db.flush()` when you need generated values mid-request.

**Models:** `class X(Base, UUIDPrimaryKey, TimestampColumns)`. UUID PKs and timestamps are filled **in code** (`CRUDBase.create`), not by DB defaults. `Mapped[T | None]` for nullable. Timestamps are timezone-aware UTC (`datetime.now(UTC)`).

**Schema discipline:** no DB CHECK constraints — enforce value sets with Pydantic `StrEnum`s in `schemas/enums.py`. Store enums as text. Human-readable codes (e.g. `ACT-0001`) come from `services/code_generator.py`.

**Schemas:** separate `Create` / `Update` (all-optional, `exclude_unset` on patch) / `Read` (`from_attributes=True`). List endpoints return `Page[Read]` (`items,total,skip,limit`) using `pagination_params` (default 50, max 200).

**Endpoints:**
- Simple resource → `build_crud_router(...)` with `write_dependencies=[Depends(require_permission(...))]`.
- Anything richer → hand-written router; register in `router.py`.
- Route-level guards go in `dependencies=[...]` so they 403 **before** body validation.
- All `/api/v1/*` (except `/auth/*`) require `verify_api_key` + `get_current_user`.
- Search/filter server-side (`search`, id filters); never ship large lists to the client to filter.

**Authorization (permissions + visibility):** roles are configuration (Role Management); a role grants functional permissions only (catalog in `core/permissions.py`, stored in `role_permissions`). Guard routes with `require_permission("<screen>.<action>")` and check actions in code with `Scope.can(...)`; never test role codes. Which records a user sees is the request `Scope` (`get_scope`), built from the system-generated access tables (`services/access.py`: reporting hierarchy, Data Visibility Profiles, Corporate Teams) with `lead_scope_conditions`, `opportunity_scope_conditions`, `order_scope_conditions`, ... and resource guards like `services/opportunities.get_scoped`. List endpoints must apply scope conditions. No role bypasses visibility; grant visibility (read-only) is never edit rights: edits need the permission and an owner in the caller's own branch (`Scope.can_manage_owner`). Every change to users, organizations, profiles or teams calls `access.rebuild_effective_access` in the same transaction (docs/REQUIREMENTS.md, Visibility). Out-of-scope by-id lookups return 404, not 403, so ids can't be probed. Never trust ids from the client without a scope check.

**Errors:** `HTTPException` with a string `detail`, or a structured `{code, message, ...}` for machine-handled cases (e.g. `OPPORTUNITY_CLOSED`, `LEAD_CONVERTED`, `ACTIVITY_LOCKED`, 422). Frontend reads `ApiError.code`.

**State locks (when you need them):** guard writes by lifecycle state in one dependency, not scattered `if`s.

**Audit:** add rows via `crud/audit.py::record_audit` for sensitive changes (same transaction as the change). For activity tracking on every write, add a global dependency in `main.py`.

**Notifications:** one write path `services/notifications.notify()`; idempotence via `dedupe_key` (unique per recipient); in-app inbox first. Scheduled scans run from an in-process APScheduler started in `lifespan`, off under pytest, switchable via `ENABLE_SCHEDULER` (only one instance may scan).

**Auth flow:** login sets httpOnly `app_session` JWT cookie (HS256, TTL from settings). The Entra redirect URI must be the **frontend** origin (Next proxies `/api/v1` to the backend) so the cookie is same-origin. Users are pre-provisioned (no auto-create on login); Entra binds the immutable `oid` on first sign-in. Passwords: stdlib scrypt, self-describing hash string.

**Labels:** user-facing role/term labels that may be renamed live in one place per tier (`core/labels.py`, `frontend/src/lib/role-labels.ts`). Never hardcode them; keep internal codes stable.

**Attachments (in the base):** never write a per-entity upload endpoint. Register the entity with `services/attachments.py` and use `<AttachmentsPanel>` (see docs/EXTENDING.md). Files live under `DOCUMENT_STORAGE_DIR`, never in the database, and the entity's delete endpoint must call `delete_for_entity`.

**Not in the base yet.** Add when needed, following these rules:
- *Bulk import:* Excel import/export through a `master_data/` layer (registry, introspection, template generation, import); each import grid gets a hand-formatted template in `import_templates/`; keep an `Import-Excel-Template-Readme.md` listing every grid and file name.
- *AI suggestions:* never shown automatically; only after the user clicks an explicit "load/apply" button, and only for that visit. Store suggestions in their own tables; human-entered values stay separate and authoritative.

**Style:** type hints everywhere, `async def` for I/O, ruff-style formatting (line ≤ ~120), docstrings/comments explain *why* (business rule, trap), not *what*.

## 4. Database workflow

1. New table → `db/tables/NN_name.sql` (next number) **and** add `\ir` line to `db/run_all.sql` in dependency order.
2. Change to existing schema → `db/add_<change>.sql`, idempotent (`IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), plus update the matching `tables/NN_*.sql` so fresh installs match.
3. Match the model in `app/models/`. Index FKs and query filters; partial unique indexes for optional keys (e.g. `dedupe_key`).
4. Local: `DATABASE_URL=sqlite+aiosqlite:///./dev.db` → `python -m scripts.bootstrap_sqlite` then `scripts.seed_sqlite_dev`. SQLite FK enforcement is enabled in `core/db.py`; keep SQL portable (avoid Postgres-only features in code paths tests hit).
5. Never apply migrations to a shared DB yourself; hand the user the script and say so.

## 5. Frontend rules

**Routing:** each screen = `src/app/(app)/<route>/page.tsx` that only sets `metadata` and renders a feature view from `components/<feature>/`. Pages that need request-time data are dynamic (`export const dynamic = "force-dynamic"` in root layout).

**API access:** only through `lib/api/client.ts` (`api.get/post/put/patch/delete/postForm/getBlob`). It adds `credentials:"include"`, `X-API-Key`, relative `/api/v1` base (proxied by `next.config.ts` rewrite → `API_PROXY_TARGET`), throws `ApiError{status,detail,code}`, and signs out + redirects to `/login` on 401. One `lib/api/<resource>.ts` per backend resource exporting types, label maps, and `useQuery`/`useMutation` hooks. Types mirror backend schemas; enum label maps live beside the types.

**Data:** TanStack Query for all server state (stable query keys, invalidate on mutation). Zustand only for client state (session, page banner, remembered selections). No fetch in components, no duplicated server state in stores.

**Auth/nav:** `AuthGuard` in `(app)/layout.tsx`; role-based menu in `lib/menu-config.ts` (single source for sidebar entries; `lib/app-config.ts` holds the app name and home route). Add a per-user context store (last selected entity) only when the domain has one.

**UI kit (reuse before inventing):** shadcn primitives in `components/ui`; shared form kit in `components/forms` — `FilteredCombo` (large lookups, server-side filter; wrap it per entity), `ResourcePicker` (async user search; never a native `<select>` for people), `EntryFields`/`Field` (declarative forms), `RegisterTable`, `PaginationBar`, `StickyActionBar`, `ConfirmationDialog`, `EmptyState`, `StatusBadge`, `MultiSelectChecklist`, `PagedGrid` (read-only in-memory grid, fits the window, never scrolls), `FormDrawer` + `useDrawerSave` (right add/edit drawer); `shared/list-detail.tsx` (`ListDetail`, list + detail setup screens). Add new generic parts there, feature-specific parts in the feature folder.

**UX patterns (follow consistently):**
- **Look = the UX team's blue-glass redesign** (docs/UI_REDESIGN.md; reference prototype in `design-ideas/bct-crm-redesign-2026-11/`). Match its look and behaviour with our stack (Tailwind + shadcn); never copy the prototype's HTML/CSS/JS. Where a screen has no UX design yet, design it from the same tokens and kit and log it in the "Designed by dev" register in docs/UI_REDESIGN.md; replace it when UX delivers.
- Add/edit forms follow the UX design for that screen: **right drawer** (`ui/sheet.tsx`, shared width) if the design shows a drawer, **full screen** if it shows a full page. With no design, simple registers use a drawer. Max 2 controls per row unless the design differs; inline field errors.
- Feedback = toast (sonner) + inline message via the `page-banner` store. Toast style is the redesign's top-centre glass toast (ok / warn / info icons); `prominentCenterToast` in `lib/app-config.ts` (default `true`) switches it off.
- Primary actions in a sticky action bar. Destructive/irreversible actions use a confirmation dialog. Edit/new forms warn before leaving with unsaved input (`useLeaveGuard`: Discard / Keep editing / Save).
- Disable (don't hide) actions that are unavailable (permission, lifecycle lock) and show why; gate read-only states with one wrapper component (write it when the first lifecycle lock appears). Exception: Save/Create are never disabled for missing required fields; pressing them shows the warn toast, marks each missing field and scrolls to the first.
- Loading, empty, and error states are mandatory for every query (`QueryErrorState`, `EmptyState`).
- Dates formatted via `lib/format-date.ts` (`18 Nov 2026`, or `18 Nov`); class merging via `cn()`. **All design tokens (colour, type scale, radius, shadow, glass, gradient) are defined only in `frontend/src/app/theme.css`**; never a hex value, px font size or raw radius in a component (lint enforces hex). A native `<select>` is allowed for non-people lookups only when it can be styled to match the design. List filters use `components/forms/filter-toolbar.tsx` (sticky, `[All]` placeholders, Reset). See docs/EXTENDING.md "Theme and look and feel".
- Every list that can be large is paginated and filtered server-side.

**Code style:** `"use client"` only where needed; named exports for components; files kebab-case; no `any`; keep components focused (split view / form / table); comments explain *why*.

## 6. Environments & config

- `backend/.env` (from `.env.example`): `APP_NAME, DATABASE_URL, API_KEY, CORS_ORIGINS, DOCUMENT_STORAGE_DIR, AUTH_TYPE, SESSION_SECRET, SESSION_TTL_MINUTES, SESSION_COOKIE_SECURE, FRONTEND_BASE_URL, ENABLE_SCHEDULER, NOTIFICATION_SCAN_HOUR, ENTRA_*`.
- `frontend/.env.local`: `NEXT_PUBLIC_API_KEY` (= backend `API_KEY`), optional `API_PROXY_TARGET`.
- Defaults are dev-only placeholders (`change-me-*`); real secrets per environment, never in git. `SESSION_COOKIE_SECURE=true` once on HTTPS (mandatory for Entra outside localhost).
- Git-ignore: `.venv, node_modules, .next, *.db, storage/, .env, .env.local, test-results, playwright-report`.
- Deployment: backend `uvicorn app.main:app`, frontend `next build && next start`, Postgres; document steps in `deployment.md`.

## 7. Testing & quality gates

- Every endpoint gets a pytest in `tests/test_<feature>.py` using the `client` fixture (ASGITransport). Cover: happy path, validation error, **authorization per role and scope**, locked/invalid-state cases.
- Business-rule services get direct unit tests.
- Add Playwright specs per major flow in `frontend/e2e/` once the first real flow exists (log in once per role via a setup project and reuse storageState). Not set up in the base.
- Add a pre-release script (fresh SQLite backend, pytest, frontend build, lint) once there is something to release.
- Before declaring done: `pytest`, `npx tsc --noEmit`, `npm run lint`, `npm run build` all clean. Report failures honestly.

## 8. Documentation to maintain

Keep specs next to the code and update them in the same change as the rule they describe: `docs/` (requirements, UX rules, EXTENDING.md), `deployment.md` once deployed, an `Import-Excel-Template-Readme.md` once imports exist. When a business rule or workflow changes, update the relevant doc.

## 9. Build a new feature — checklist

1. Read the relevant spec/rule docs; confirm the roles and states involved.
2. SQL: `db/tables/NN_*.sql` + `run_all.sql` (+ `add_*.sql` if deployed DBs exist).
3. Model → schemas (Create/Update/Read, enums) → crud → service (rules) → endpoint (guards) → register in `router.py`.
4. Tests (incl. authorization) green.
5. `lib/api/<resource>.ts` types + hooks → feature component(s) → thin `page.tsx` → `menu-config.ts` entry per role.
6. Use shared form kit and drawer pattern; handle loading/empty/error; toast + banner feedback.
7. Add notifications / audit / import template if the feature needs them.
8. Update docs; run all gates in §7.

## 10. Agent conduct

- Match surrounding code style; extend existing helpers instead of duplicating.
- Don't start/stop the dev server yourself — ask the user to run it; verify with tsc/eslint/build/pytest.
- Don't apply DB migrations to shared databases, push, or deploy without being asked.
- Confirm before destructive or outward-facing actions (delete data, force push, send messages).
- No speculative features, abstractions, or "while I'm here" refactors. Do what was asked, minimally and completely.
- Persist durable user decisions (domain rules, UX choices) in the project's docs, not just in chat.
