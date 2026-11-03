# CRM V1: Phase 1 discovery and gap analysis

Source of truth: `docs/CRM_V1_Module_Functional_Requirements.docx` (the "DOCX"). Baseline: this repo as of 2026-11-03
(88 backend tests green). Task brief: `CRM-V1-DEV.md`.

## 0. Detected baseline

| Layer | What is there |
|---|---|
| Backend | FastAPI, async SQLAlchemy 2, Pydantic v2, 12 routers (`auth, users, notifications, attachments, config, org, accounts, leads, opportunities, targets, engagement, analytics`), services for opportunities / targets / analytics / reports / notification scans, APScheduler |
| DB | Hand-written SQL `db/tables/01..10`, no Alembic; 26 tables. Local dev = SQLite `backend/dev.db` (seeded demo data, no business data) |
| Frontend | Next 16 App Router, 19 routes, shadcn kit, TanStack Query, zustand, recharts |
| Auth / security | Session cookie + API key, password / Entra, `RoleCode` (8 roles), row scope in `api/deps.py`, 404 on out-of-scope, audit `user_activity_log`, attachments on disk |
| Tests | pytest 88 tests; no Playwright yet |
| VCS | **The folder is not a git repository.** There is no rollback point for a refactor of this size. |

## 1. Existing vs finalized module comparison

| Existing component | Current purpose | Final requirement (DOCX) | Action | Impact / dependencies |
|---|---|---|---|---|
| `leads` table, `/leads`, `components/leads`, conversion dialog | Person-centric lead with free-text company, New→Qualified→Converted, converts into account + contact | Lead is a **Main Status** of a Sales Initiative tied to an Approved Account | **Remove** | `opportunities.lead_id`, activity context `lead`, reports "lead sources", scans, menu, tests, seed |
| `sales_interests`, `sales_interest_history`, `/interests`, `components/interests` | Exploratory discussion, never pipeline, links to many opps | Replaced by Prospect Main Status | **Remove** | `opportunities.sales_interest_id`, activity context `interest`, account page panel |
| `opportunities` + dimension values, contributors, stage history | Single pipeline, stages, probability override, close lock | **Sales Initiative** (Prospect/Lead/Opportunity), sub-stages per main status, BANT, classifications, line items, team, hold, disposition, split, contacts with roles | **Modify → rename** to `sales_initiatives` (+ child tables) | Every service, report, analytics query, target achievement, activity/task context, frontend opportunity screens |
| `stages` (open/won/lost) | Pipeline stages with default probability, colour | **Sub-stages** per Main Status with sequence, active, default probability, funnel code, terminal type; config of fields mandatory from a sub-stage | **Modify** (add `main_status`, `funnel_code`) | Admin stage editor, settings `close_date_required_from_stage_id` |
| `org_units` tree + `org_unit_members` (MANAGER/MEMBER) | Unlimited-depth sales org; drives manager scope, targets | **Flat Sales Teams** (code, name, one Team Manager, status) + multi-membership | **Replace** with `sales_teams`, `sales_team_members` | Manager scope (`api/deps.py`), `opportunities.org_unit_id` → `sales_team_id`, targets, reports, `/org` screen |
| `dimensions` / `dimension_values` (Geography, Region, Vertical, Service Line, Pillar) | Admin-defined single-select dimensions on opps and targets | **Sales Classifications** (code, name, desc, status) + values (code, name, desc, status, display order) + **classification relationships** (Offering→Practice). Initial: SBU, Practice, Offering, Technology, Vertical. Geography/Region are **not** classifications | **Modify** (add codes, relationships, SBU mandatory); move Geography/Region out | Initiative form, filters, targets, reports |
| — | — | **Geography master** (code, name, Head, status) and **Region master** (code, name, Geography, Head, status) | **Add** | Accounts, initiatives, targets, reports |
| `accounts` (name, industry, geography text, owner, email, phone, city) | Shared customer master | Account Status (Fresh/Approved/Inactive), derived Lifecycle and Engagement status, Account Type, Parent, HQ, Geography/Region, Vertical, website, currency, billing address, strategic flag, derived dates and values, duplicate detection, deletion rule, Account 360° | **Modify** (largely re-built) | Every account lookup must filter Approved; 360° page |
| `contacts` (name, account, designation, email, phone) | Contact under one account | First/Last name, Contact ID, department, unique business email, mobile, office phone, Active/Inactive, duplicate detection; roles per initiative | **Modify** | Lookups exclude contacts of non-Approved accounts |
| — | — | **Initiative contacts with multiple roles** (configurable Contact Roles) | **Add** `initiative_contacts` | Initiative 360° |
| — | — | **Initiative line items** (category, description, qty, unit price, line value, revenue stream, ARR) | **Add** `initiative_line_items` | Estimated value calculation |
| — | — | **Customer Order Register** (Draft auto-created on Closed Won, Open/Completed/Cancelled, Current/Historical, PO ref, value, currency, cancellation reason) | **Add** `customer_orders`, `/orders`, screen | Customer Value, Engagement, Account 360°, report |
| `activities` (context opportunity/account/lead/interest) | Activity log, 7-day edit window | Context = Account **or** Sales Initiative; Activity Number; related Contacts (many); Follow-up Required; drives Last Interaction Date (Internal Meeting excluded) | **Modify** | Contact interaction history, Engagement status |
| `tasks` (assignee, department, priority, context) | Cross-functional tasks, overdue derived | Task Number, Related Account + Initiative, Source Activity, Parent Task, Assigned By, remarks, attachments, reassignment history | **Modify** | Priority / Department are not in the DOCX (see A6) |
| `targets` (annual + q1..q4, Draft/Published, org unit, salesperson, dims, allocation check) | Annual plan with quarterly split | **One record per FY + Quarter**; dimensions Geography, Region, Salesperson, Sales Team, any classifications (several); at least one dimension; Target Value + Currency; no status; annual = sum of quarters; overlaps never summed | **Replace** (table re-shaped) | Planning screen, achievement service, dashboards |
| Home `/dashboard` + `/pipeline` | Mixed target + pipeline dashboards | **Two** dashboards: Sales Pipeline & Forecast; Sales Performance, common filters, drill-down | **Replace** | `services/analytics.py` |
| `/reports` (8 reports, incl. lead sources) | Report viewer | **15 predefined reports**, Report Catalogue + Viewer, **Excel export** | **Replace** | `services/reports.py`; CSV export on opps → Excel |
| `/admin` | Dimensions, stages, lookups, FYs, currencies, settings | Sub-stages + probabilities + funnel map, activity types/purposes, loss reasons, contact roles, account types, lead types, lead sources, business categories, sales item categories, revenue streams, hold reasons, FY, currencies + exchange rates, inactivity threshold | **Modify** | `org_level_names`, `planning_roles` scoped to org tree go |
| Notifications + scans | Task due/overdue, opp past close, lead assignment/conversion, Closed Won | Task notifications + overdue indicators; in-app only | **Modify** (drop lead/interest notifications; keep task and past-close scans; add daily engagement recalculation) | `notification_scans.py` |
| Auth, users, roles, audit, attachments, notifications infra, form kit, shell | Framework | Retained per brief §9 | **Retain** | — |

## 2. Entity inventory (target)

| Entity / table | Status |
|---|---|
| `roles`, `users`, `id_sequences`, `notifications`, `user_activity_log`, `attachments`, `currencies`, `financial_years`, `app_settings`, `lookup_values` | Retain (settings/lookups extended) |
| `stages` → `sub_stages` | Modify |
| `dimensions` → `classifications`, `dimension_values` → `classification_values`, + `classification_value_links` | Modify / add |
| `geographies`, `regions` | Add |
| `sales_teams`, `sales_team_members` | Add (replace `org_units`, `org_unit_members`) |
| `accounts`, `contacts` | Modify |
| `sales_initiatives` (from `opportunities`), `initiative_classification_values`, `initiative_contributors`, `initiative_contacts`, `initiative_contact_roles`, `initiative_line_items`, `initiative_history` | Modify / add |
| `customer_orders` | Add |
| `activities`, `activity_contacts`, `tasks` | Modify / add |
| `targets`, `target_classification_values` | Replace |
| `leads`, `sales_interests`, `sales_interest_history`, `org_units`, `org_unit_members`, `opportunity_dimension_values`, `target_dimension_values` | **Drop** |

## 3. Screens, routes and navigation

Removed routes: `/leads`, `/leads/[id]`, `/interests`, `/interests/[id]`, `/opportunities`, `/opportunities/[id]`,
`/pipeline`, `/planning`, `/org`, `/dashboard` (replaced). Removed folders: `components/leads`, `components/interests`,
`components/org`, `components/planning`, `components/opportunities` (rebuilt as `components/initiatives`),
`components/dashboard` (rebuilt). Old API routes `/leads*`, `/interests*`, `/opportunities*`, `/org*`,
`/analytics/pipeline` disappear (404) and get a regression test.

Target navigation:

| Group | Entry | Route | Roles |
|---|---|---|---|
| Dashboards | Pipeline & Forecast | `/dashboards/pipeline` | all |
| | Sales Performance | `/dashboards/performance` | all |
| Sales | Sales Initiatives (list / Kanban / funnel toggle) | `/initiatives`, `/initiatives/[id]` (detail + 360°) | all |
| | Activities | `/activities` | all |
| | Tasks | `/tasks` | all |
| Customers | Accounts (360°) | `/accounts`, `/accounts/[id]` | all |
| | Contacts | `/contacts`, `/contacts/[id]` | all |
| | Customer Orders | `/orders` | all (writes by role) |
| Plan & report | Sales Targets | `/targets` | read all, write planners |
| | Reports (catalogue + viewer) | `/reports`, `/reports/[id]` | all |
| | Notifications | `/notifications` | all |
| Setup | Sales Structure (Teams, Geographies, Regions, Classifications tabs) | `/sales-structure` | read all, write Admin |
| | Administration | `/admin` | Admin |
| | Users | `/users` | Admin |

## 4. Database migration impact

- No business data exists (brief). Strategy: **fresh schema** — rewrite `db/tables/*.sql` to the target, rewrite
  `db/run_all.sql`, `db/seed_deployment.sql`, `scripts/seed_sqlite_dev.py`; local `dev.db` is backed up and rebuilt.
- For any already-provisioned Postgres dev database: one `db/reset_v1.sql` that drops the obsolete tables listed in §2
  and recreates the rest, handed over, **not run by me** (CLAUDE.md §4.5).
- No views, functions, triggers or stored procedures exist in the schema today, so none to remove.
- Lookup cleanup: drop category `LEAD_SOURCE` values tied to old leads? No — Lead Source stays (DOCX initiative
  field). Drop `org_level_names`, `planning_roles`-on-org-units semantics. Add new categories (§1 Admin row).

## 5. Proposed implementation sequence

Each step ends with pytest green; frontend gates at the end of each frontend step.

1. **Safety**: `git init` + baseline commit; copy `dev.db` → `dev.db.pre-v1.bak`.
2. **Schema + models**: new SQL files, models, enums, seeds (Phase 3 groundwork). Old models removed in the same step
   so nothing compiles against them.
3. **Sales Structure + Admin config** backend: geographies, regions, teams, classifications (+relationships),
   sub-stages, lookups, settings. Manager scope rebuilt on teams.
4. **Accounts + Contacts** backend: status, derived lifecycle / engagement / values, duplicate check, 360° data.
5. **Sales Initiative** backend: CRUD, transitions (forward/back with justification), qualification rules,
   probability, funnel code, line items, contacts + roles, contributors, team attribution, hold, disposition,
   close won/lost, split/duplicate, history.
6. **Orders** backend: auto Draft on Closed Won, lifecycle, historical orders, Customer Value (USD).
7. **Activities + Tasks** backend changes.
8. **Targets** backend: quarterly records, achievement, non-additive consolidation.
9. **Dashboards + Reports** backend: shared calculation service, 15 reports, Excel export.
10. **Frontend**: API modules, then screens in the order Setup → Accounts/Contacts → Initiatives → Orders →
    Activities/Tasks → Targets → Dashboards → Reports; delete obsolete routes/components; menu.
11. **Cleanup + verification**: grep for `lead`, `interest`, `opportunit`, `org_unit`, `dimension` leftovers; old-URL
    404 tests; docs (`REQUIREMENTS.md` rewritten for V1, `README.md`, `EXTENDING.md` template slice →
    initiatives); all gates.

## 6. Ambiguities and the default I will apply

Items marked **(decided)** were confirmed by the product owner on 2026-11-03; the rest are the defaults implemented.

| # | Topic | DOCX says | Proposed default |
|---|---|---|---|
| A1 | Reporting currency **(decided: USD)** | Customer Value in USD; dashboards "display the reporting currency" | One reporting/base currency **USD** for all figures (Customer Value, pipeline, targets, bookings); static rate-to-USD per currency kept in Admin (existing mechanism) |
| A2 | Manager / Head visibility **(decided: team + heads)** | Silent; "visibility follows permissions" | Admin + Sales Head: all. Sales Manager: initiatives owned by members of teams they manage + initiatives attributed to those teams + own. **Geography / Region Heads** (any role) additionally see every initiative in the geographies / regions they head. Others: own + contributed |
| A3 | Funnel code `L0-X` **(decided: separate won sub-stage)** | "Closed Won – Extension", derived from sub-stage | Seed a second won-type terminal sub-stage "Closed Won – Extension" mapped to L0-X (both create Draft Orders, both count as bookings) |
| A4 | Hold / disposition scope | Hold is operational; Unqualified / Not Interested are early-stage outcomes | Hold allowed on any open initiative (reason lookup, optional resume date, remarks); resume clears it. Disposition (Unqualified, Not Interested) only from Prospect/Lead, terminal like closure, read-only afterwards |
| A5 | Account-level contact role | "At account level, Contact Roles most powerful role" | Optional manual "Account-level role" on the Contact (same Contact Role list); initiative roles independent |
| A6 | Task Priority / Department | Not in the DOCX field list | **Remove** both columns (do not keep fields the spec dropped) |
| A7 | Who changes Account Status; who maintains Orders | "authorized users" | Account Status + Strategic + ownership transfer: Admin, Sales Head, Sales Manager. Orders confirm/complete/cancel: initiative owner, Sales Manager, Sales Head, Admin, Finance. Historical orders: Admin, Sales Head, Finance |
| A8 | Active contracts | From an integrated system "or a basic reference mechanism" | Open Customer Orders are the only signal in V1 (no contract entity) |
| A9 | Qualifying interactions | Visits, calls, meetings, emails; not internal meetings | Flag "counts as customer interaction" on each Activity Type (seed: all except Internal Meeting). Activity Date sets Last Interaction Date |
| A10 | Mandatory fields at later sub-stages | "Additional mandatory fields can be configured" | Per sub-stage: "required from here" for Expected Close Date, Business Category, at least one line item (admin toggles) |
| A11 | Probability override | "Sales users can override with justification" | Roles list in Settings, default now includes Salesperson; justification mandatory; audited |
| A12 | Sales Team on initiative | One accountable team | Auto-filled when owner has one active team; required to choose when several; may stay empty only if the owner has no team |
| A13 | Split / duplicate history | Preserve shared pre-split history, independent afterwards | New initiative stores `split_from_id` + split timestamp; its history view shows the parent's rows up to the split, then its own (no copied rows) |
| A14 | Backward transitions | Authorized users, mandatory justification | Anyone who may edit the initiative; justification mandatory; recorded in history |
| A15 | Initiative on Inactive Account | Stays visible, cannot progress | Stage changes, line-item and value edits refused with `422 ACCOUNT_INACTIVE` |
| A16 | Target "Currency" | Per-target currency | Entered in any active currency, compared in USD |
| A17 | Order creation without Closed Won | Not allowed except historical | Current orders only from a Closed Won initiative (auto or "add order"); Historical type for everything else |

Implementation note on A13: the column is `origin_initiative_id` with `origin_type` Split / Follow-on and `origin_at`.

---

## 7. Cleanup report (implementation, 2026-11-03)

### Entities removed or merged

| Pre-V1 | V1 |
|---|---|
| `Lead`, `SalesInterest`, `SalesInterestHistory`, `Opportunity` (+ dimension values, contributors, stage history) | **`SalesInitiative`** with `main_status` Prospect / Lead / Opportunity, plus `initiative_classification_values`, `initiative_contributors`, `initiative_contacts` + `initiative_contact_roles`, `initiative_line_items`, `initiative_history`. Lead conversion and interest linking are gone: an initiative moves Prospect → Lead → Opportunity |
| `Stage` (open / won / lost) | `SubStage` per Main Status with funnel code and mandatory-from flags |
| `OrgUnit` tree + `OrgUnitMember` | Flat `SalesTeam` + `SalesTeamMember`; new `Geography` and `Region` masters with Heads |
| `Dimension` / `DimensionValue` (+ `opportunity_dimension_values`, `target_dimension_values`) | `Classification` / `ClassificationValue` + `ClassificationValueLink`; geography / region moved to their own masters |
| `Target` (annual + q1..q4, Draft / Published, org unit) | `Target` per FY + quarter on any dimension combination + `target_classification_values` |
| — | New `CustomerOrder`, `ActivityContact` |
| Account `industry` / `geography` text, `email`, `city`; Contact `name`; Task `priority`, `department`, `context_type/context_id`; Activity `context_id`, `remarks` | Removed / replaced by the DOCX fields (`db/tables/07`, `11`) |
| Settings `base_currency`, `close_date_required_from_stage_id`, `org_level_names`; currency `rate_to_base` | Removed; `rate_to_usd` and `engagement_inactivity_months` added |
| Lookup categories | Added LEAD_TYPE, BUSINESS_CATEGORY, CONTACT_ROLE, ACCOUNT_TYPE, HOLD_REASON, SALES_ITEM_CATEGORY, REVENUE_STREAM; `is_interaction` flag |

### Database objects

- Fresh-install schema rewritten: `db/tables/05`–`11`, `db/run_all.sql`, `db/seed_deployment.sql` (generated from
  `backend/scripts/baseline.py`). No views, functions, triggers or procedures existed.
- Local SQLite `backend/dev.db` was **rebuilt and re-seeded** (approved). The pre-V1 file is kept as
  `backend/dev.db.pre-v1.bak` (git-ignored); the pre-V1 code is commit `78887e8`.
- **Pending, not executed:** `db/reset_v1.sql` drops every pre-V1 business table (`tasks`, `activities`,
  `targets`, `target_dimension_values`, `opportunities` and its three child tables, `sales_interests`,
  `sales_interest_history`, `leads`, `contacts`, `accounts`, `org_units`, `org_unit_members`, `dimensions`,
  `dimension_values`, `lookup_values`, `app_settings`, `stages`, `financial_years`, `currencies`) on a pre-V1
  **Postgres** development database and recreates the V1 schema. Take a `pg_dump` and confirm the target first;
  then run `seed_deployment.sql`.

### Screens and routes

- Removed: `/dashboard`, `/pipeline`, `/opportunities`, `/opportunities/[id]`, `/leads`, `/leads/[id]`,
  `/interests`, `/interests/[id]`, `/planning`, `/org`. No redirects or hidden pages remain.
- Added: `/dashboards/pipeline` (home), `/dashboards/performance`, `/initiatives`, `/initiatives/[id]`, `/orders`,
  `/targets`, `/reports/[id]`, `/sales-structure`. Rebuilt: `/accounts`, `/accounts/[id]`, `/contacts`,
  `/contacts/[id]`, `/activities`, `/tasks`, `/reports`, `/admin`. Kept: `/notifications`, `/users`, `/login`.
- Navigation (`lib/menu-config.ts`): Dashboards · Sales · Customers · Plan & report · Setup.

### APIs

- Removed (404, covered by `tests/test_removed_modules.py`): `/leads*`, `/interests*`, `/opportunities*`,
  `/org*`, `/analytics/pipeline`, `/config/stages*`, `/config/dimensions*`; attachment types `lead`, `interest`,
  `opportunity`.
- Added: `/initiatives*` (list, export, history, line-items, contacts, transition, hold, resume, disposition,
  split), `/orders*`, `/sales-structure*`, `/dashboards/pipeline`, `/dashboards/performance`,
  `/reports/{id}/export`, `/history/{type}/{id}`, `/accounts/duplicates`, `/accounts/{id}/status`,
  `/contacts/duplicates`, `/config/sub-stages*`, `/targets/annual`.
- Modified: `/config` bundle, `/config/settings`, `/config/currencies`, `/config/lookups`, `/accounts`,
  `/contacts`, `/activities`, `/tasks`, `/targets`, `/reports`.

### Files deleted

Backend: `endpoints/leads.py`, `endpoints/opportunities.py`, `endpoints/org.py`, `models/customers.py`,
`models/opportunity.py`, `models/org.py`, `schemas/customers.py`, `schemas/opportunity.py`, `schemas/org.py`,
`services/opportunities.py`, and the old `test_config_org`, `test_customers_leads`, `test_engagement_analytics`,
`test_opportunities`, `test_targets`. DB: old `tables/05`–`10`. Frontend: the routes above; `components/leads`,
`components/interests`, `components/opportunities`, `components/org`, `components/planning`, old dashboard views,
`forms/context-picker.tsx`, `hooks/use-opp-filter.ts`, `lib/api/leads.ts`, `lib/api/opportunities.ts`,
`lib/api/org.ts`.

### Reusable components retained

Auth (password / Entra), users and roles, session, API key, scope pattern (404 on out-of-scope), audit table,
notifications + scheduler, attachments, code generator, CRUD base; frontend shell, page shell, form kit
(`FilteredCombo`, `ResourcePicker`, `MultiSelectChecklist`, `PaginationBar`, `ConfirmationDialog`, `StatusBadge`,
`Field`, `Segmented`), sheet / dialog primitives, attachments panel, notifications, users screen, `EditableList`.

### Tests completed

- Backend: **140 passed**, covering initiatives (creation, qualification, forward / backward transitions,
  history, probability, line items, contacts, team attribution, closure, Draft order, hold, disposition, split,
  follow-on, scope per role incl. Geography Head and contributors, inactive account), accounts and contacts
  (status, lifecycle priority, verified customer, engagement and interaction date, duplicates, ownership history,
  deletion rules, 360 figures, unique email, selectability), orders (confirmation, Customer Value in USD,
  statuses, historical, independence from booking value, visibility), activities and tasks (context, contacts,
  7-day window, follow-ups, lifecycle, reassignment audit, visibility), targets (dimensions, achievement, overlap,
  N/A, annual, planner limits, revision audit and history), dashboards and reports (eligibility, KPIs, N/A,
  applicable targets, scope, all 15 reports + Excel), configuration and structure (admin-only, sub-stage rules,
  value links, history), removed APIs.
- Frontend: `npx tsc --noEmit`, `npm run lint`, `npm run build` clean (22 routes).
- Smoke run of both dashboards and all 15 reports against the re-seeded dev database.

### Outstanding issues

1. **The UI has not been exercised in a browser** (per CLAUDE.md the dev server is started by the user).
2. The Postgres DDL (`db/tables`, `reset_v1.sql`, `seed_deployment.sql`) was not executed against Postgres;
   tests and dev use SQLite built from the ORM models.
3. No Playwright e2e suite yet (CLAUDE.md §7).
4. Out of V1 scope by the DOCX and not built: salesperson transfer / exit, quotations, campaigns, commissions,
   ERP sync, contract lifecycle, approval workflows, scheduled report distribution.
