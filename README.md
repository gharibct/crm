# Nexus CRM

B2B enterprise sales CRM for an IT services company: **pipeline** (opportunities, stages, weighted forecast,
bookings) and **performance against sales targets**, with configurable business dimensions, a sales organization
tree, leads, sales interests, accounts, contacts, activities, tasks, reports and administration.

Built on the App Framework stack (**FastAPI + async SQLAlchemy + PostgreSQL** behind **Next.js + Tailwind +
shadcn/ui**), converted from the interactive prototype in `D:\BCT\projects\crm-proto`. Business rules and every
decision taken in the conversion: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

## What you get

| Area | Included |
|---|---|
| Home / Sales Pipeline | Target achievement (annual, quarter, booked, %, remaining, pipeline coverage), open / weighted / won KPIs, by stage, by close quarter, contribution by any dimension / salesperson / org unit, needs-attention and biggest deals. Every figure drills into the filtered opportunity list |
| Opportunities | Server-side list (search, filters on every dimension, sort, paging, CSV export) and Kanban board; drawer form with dynamic dimensions, contributors, probability override with justification, attachments; detail page with stage path, stage history, activities, tasks, files |
| Sales Business Planning | Annual + quarterly targets on any mix of org unit / salesperson / dimensions, allocation check, Draft / Published, achievement with drill-down, manager planning limits |
| Leads, Sales Interests | Qualification path and conversion (account + contact + pre-filled opportunity); interests linked to many opportunities with history |
| Accounts, Contacts | Shared customer master; account page with consolidated read-only activity timeline |
| Activities, Tasks | One primary context per activity, 7-day edit window; tasks for any department, overdue, in-app reminders |
| Reports | Salesperson performance, target attainment, bookings by quarter, win rate, loss analysis, pipeline aging, lead sources, activity summary |
| Sales Organization, Administration | Unit tree and user assignments; dimensions, stages, dropdown lists, financial years, currencies, settings |
| Framework | Password / Entra sign-in, roles + row-level scope (404 on out-of-scope), audit, notifications with daily scans, attachments on disk |
| Tests | 88 backend tests covering every rule above per role and scope |

## Run it locally

```bash
# backend (Python 3.12)
cd backend
python -m venv .venv && .venv/Scripts/activate      # source .venv/bin/activate on macOS/Linux
pip install -r requirements.txt
cp .env.example .env                                # then set DATABASE_URL=sqlite+aiosqlite:///./dev.db
python -m scripts.bootstrap_sqlite
python -m scripts.seed_sqlite_dev                   # baseline config + full demo dataset (users, org, ~42 deals, targets, ...)
uvicorn app.main:app --reload --port 8000

# frontend (separate terminal)
cd frontend
npm install
cp .env.example .env.local                          # NEXT_PUBLIC_API_KEY must equal the backend API_KEY
npm run dev
```

Sign in at http://localhost:3000 (no password in `no_password` mode) as, for example:

| User | Role | Sees |
|---|---|---|
| `meera` | Administrator | everything, plus Administration and Users |
| `arvind` | Sales Head | the whole pipeline; plans any target |
| `suresh` | Sales Manager (India) | his teams' deals; plans for India units |
| `khalid` | Sales Manager (Middle East) | his teams' deals |
| `rajesh` | Salesperson (sells across geographies) | his own deals |
| `ravi` | Presales | deals he contributes to, his tasks |

All demo users are `<name>@example.com`; the full list is in `backend/scripts/seed_sqlite_dev.py`.

Checks: `cd backend && pytest`, `cd frontend && npm run typecheck && npm run lint && npm run build`.

For PostgreSQL, apply `db/run_all.sql` then `db/seed_deployment.sql` (roles + baseline stages, lists, INR, settings; see the comments in those files), then add financial years, dimensions and the org tree in Administration / Sales Organization.

## Start a new product from this

1. Copy this folder, `git init`, and rename: `APP_NAME` in `backend/.env`, `frontend/src/lib/app-config.ts`, the cookie name in `backend/app/core/session.py`, `SESSION_STORAGE_KEY`, the DB name, and the package name in `frontend/package.json`.
2. Set real secrets (`API_KEY`, `SESSION_SECRET`) per environment; never commit `.env`. Point `DOCUMENT_STORAGE_DIR` (attachments) at a persistent, backed-up location.
3. Replace the roles in `schemas/enums.py`, `core/labels.py`, `lib/api/auth.ts`, `lib/role-labels.ts` and `db/seed_deployment.sql` with your own.
4. Add your first real entity by copying the `Item` slice ([docs/EXTENDING.md](docs/EXTENDING.md)), then delete `Item`.

[docs/SOURCE-MAP.md](docs/SOURCE-MAP.md) lists what was copied from the original app, how each file changed, and where to find the features left behind.

[CLAUDE.md](CLAUDE.md) is the rule book for humans and AI agents working in the repo.
