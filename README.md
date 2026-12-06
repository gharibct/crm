# CRMpulse V1

B2B enterprise sales CRM for an IT services company, implementing the finalized CRM V1 scope
(`docs/CRM_V1_Module_Functional_Requirements.docx`): one **Sales Initiative** covering Prospect, Lead and
Opportunity; accounts with derived lifecycle / engagement and Customer Value; contacts; activities; tasks; a basic
customer order register; sales structure (teams, geographies, regions, classifications); quarterly targets;
pipeline & forecast and performance dashboards; 15 predefined reports with Excel export.

Built on the App Framework stack (**FastAPI + async SQLAlchemy + PostgreSQL** behind **Next.js + Tailwind +
shadcn/ui**). Business rules and every decision: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md); the V1 refactor
assessment and cleanup report: [docs/V1-GAP-ANALYSIS.md](docs/V1-GAP-ANALYSIS.md).

## What you get

| Area | Included |
|---|---|
| Dashboards | Sales Pipeline & Forecast (open / weighted pipeline, quarterly forecast, funnel L3-L0, by team, ageing, top opportunities) and Sales Performance (bookings vs target, win rate, deal size, by salesperson / team, won vs lost, loss reasons). Common filters; every figure drills into the Sales Initiative list |
| Sales Initiatives | One record from Prospect to Opportunity: configurable sub-stages, BANT, classifications, line items, contacts with roles, probability override with justification, team attribution, forward / backward transitions with history, Closed Won / Lost, hold, disposition, split / duplicate, follow-on. List, Kanban, funnel, 360 detail, Excel export |
| Accounts, Contacts | Fresh / Approved / Inactive, derived lifecycle and Active / Dormant engagement, Customer Value (USD), duplicate detection, ownership transfer, Account 360 with consolidated timeline |
| Activities, Tasks | Account or initiative context, optional contacts, 7-day edit window, follow-up tasks; cross-functional tasks with reassignment, overdue and in-app reminders |
| Customer Orders | Draft on Closed Won, confirm with PO, multiple orders per opportunity, historical orders |
| Targets | Quarterly targets on any dimension combination, derived annual view, independent target vs achievement |
| Reports | 15 predefined reports, viewer with drill-down, Excel export |
| Sales Structure, Administration | Teams, geographies, regions, classifications with relationships; sub-stages, probabilities, funnel codes, lists, financial years, currencies (USD reporting), settings |
| Framework | Password / Entra sign-in, roles + row-level scope (404 on out-of-scope), audit with previous / new values, notifications with daily scans, attachments on disk |
| Tests | 140 backend tests covering the rules per role and scope |

## Run it locally

```bash
# backend (Python 3.12)
cd backend
python -m venv .venv && .venv/Scripts/activate      # source .venv/bin/activate on macOS/Linux
pip install -r requirements.txt
cp .env.example .env                                # then set DATABASE_URL=sqlite+aiosqlite:///./dev.db
python -m scripts.bootstrap_sqlite
python -m scripts.seed_sqlite_dev                   # baseline config + V1 demo dataset (users, teams, ~43 initiatives, orders, targets, ...)
python -m scripts.run --reload                    # port from PORT in .env (default 8100)

# frontend (separate terminal)
cd frontend
npm install
cp .env.example .env.local                          # NEXT_PUBLIC_API_KEY must equal the backend API_KEY
npm run dev
```

Sign in at http://localhost:3100 (no password in `no_password` mode) as, for example:

| User | Role | Sees |
|---|---|---|
| `meera` | Administrator | everything, plus Administration and Users |
| `arvind` | Sales Head | the whole pipeline; plans any target |
| `suresh` | Sales Manager, India Geography Head | their teams' initiatives and all of India |
| `khalid` | Sales Manager, Middle East Geography Head | their teams' initiatives and all of the Middle East |
| `rajesh` | Salesperson in two teams | their own initiatives |
| `ravi` | Presales | initiatives they contribute to, their tasks |
| `neha` | Finance | all customer orders |

All demo users are `<name>@example.com`; the full list is in `backend/scripts/seed_sqlite_dev.py`.

Checks: `cd backend && pytest`, `cd frontend && npm run typecheck && npm run lint && npm run build`.

For PostgreSQL, apply `db/run_all.sql` then `db/seed_deployment.sql` (roles + baseline sub-stages, lists, classifications, USD, settings), then add financial years in Administration and geographies, regions, teams and classification values in Sales Structure. A development database built from the pre-V1 schema is reset with `db/reset_v1.sql` (destructive; read its header first).

## Start a new product from this

1. Copy this folder, `git init`, and rename: `APP_NAME` in `backend/.env`, `frontend/src/lib/app-config.ts`, the cookie name in `backend/app/core/session.py`, `SESSION_STORAGE_KEY`, the DB name, and the package name in `frontend/package.json`.
2. Set real secrets (`API_KEY`, `SESSION_SECRET`) per environment; never commit `.env`. Point `DOCUMENT_STORAGE_DIR` (attachments) at a persistent, backed-up location.
3. Replace the roles in `schemas/enums.py`, `core/labels.py`, `lib/api/auth.ts`, `lib/role-labels.ts` and `db/seed_deployment.sql` with your own.
4. Add your first real entity by copying the Customer Order slice ([docs/EXTENDING.md](docs/EXTENDING.md)).

[docs/SOURCE-MAP.md](docs/SOURCE-MAP.md) lists what was copied from the original app, how each file changed, and where to find the features left behind.

[CLAUDE.md](CLAUDE.md) is the rule book for humans and AI agents working in the repo.
