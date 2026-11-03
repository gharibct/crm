# CRMpulse redesign: handoff for implementation

These six files are design references, not production code. Each one is a self-contained HTML mockup with a small JavaScript `Component` class at the bottom that holds sample data and the interaction logic. Read the markup for layout, spacing and colours, and read the class for behaviour and rules. **Rebuild each screen in the app's own stack (Next.js, existing components and data layer). Don't copy the files in as-is.** They depend on a design-tool runtime (`support.js`, `<x-dc>`, `{{ }}` holes, `<sc-for>`, `<sc-if>`) that doesn't exist in the app.

## CLAUDE.md wins: how the designs map onto the project rules

`CLAUDE.md` is the authority. Where a design differs, follow this table. Ask the user before taking any item marked **needs approval**.

| Design shows | Project rule | What to do |
|---|---|---|
| Hex colours inline | All colours are tokens in `frontend/src/app/theme.css`; no hex in components (lint enforces) | Map every design colour to an existing token. Add the missing ones (e.g. status label colours, Next steps highlight) to `theme.css` only. |
| New / Edit initiative as a **full page** | Register add/edit forms open in a **right drawer**, max 2 controls per row | **Needs approval.** If the user confirms full pages for initiatives, record that decision in `docs/EXTENDING.md` (UX rules) before building. Otherwise keep the drawer, apply the same section order, summary and checklist, and put the summary content in a sticky header or footer of the drawer. |
| Filter bar with "More filters (n)" and removable chips | List filters use `components/forms/filter-toolbar.tsx` (one line, `[All]` placeholders, Reset) | Extend `filter-toolbar.tsx` with an optional "more filters" panel and active-filter chips, so every list gets it. Don't build a second toolbar. |
| Native `<select>` for Sales owner, Assignee, Contributors | People use `ResourcePicker` | Use `ResourcePicker`. |
| Native `<select>` for Account | Large lookups use `FilteredCombo` | Use `FilteredCombo`, wrapped for accounts. |
| Primary buttons in a side column or header | Primary actions in `StickyActionBar` | Keep Create / Save in `StickyActionBar`. The summary column can repeat the state, but not the only button. |
| Edit hidden on closed records | Disable (don't hide) unavailable actions and show why | Show Edit / Change stage disabled with the reason ("Closed initiatives can't be edited"). |
| Contact role, sentiment, buying-committee coverage | Not in the current schema | **Needs approval:** new columns via `db/add_*.sql` + `tables/NN_*.sql`, model, schemas, tests. If not approved, show the contacts chart without the sentiment dot and coverage row. |
| Funnel / Stage history conversion | Stage history already exists (`services/initiatives.py`) | Calculate it on the server in `services/analytics.py`. Never ship all records to the client to calculate. |
| Next steps per stage (`NEXT` object in `InitiativeDetail.dc.html`) | Domain rules live in docs | **Needs approval** of the wording. Then keep the list in one place (backend config or `lib/`) and record it in `docs/REQUIREMENTS.md`. |
| Required fields per status, target roll-up, edit locks | Rules are documented in `docs/REQUIREMENTS.md` | Check each rule against `REQUIREMENTS.md` and the functional requirements document first. Where the design adds a rule, get approval and update `REQUIREMENTS.md` in the same change. |

Also from `CLAUDE.md`:
- Read `node_modules/next/dist/docs/` before writing Next.js code.
- Every query needs loading, empty and error states.
- New endpoints need pytest coverage, including authorization by role and scope.
- Don't start the dev server; ask the user.
- Before declaring a screen done, run `pytest`, `npx tsc --noEmit`, `npm run lint` and `npm run build`.

## Files → routes

| Design file | App route | Notes |
|---|---|---|
| `Main.dc.html` | `/dashboards/pipeline` | Sales Pipeline & Forecast. Existing code: `src/app/(app)/dashboards/pipeline/page.tsx`, `src/components/dashboard/pipeline-dashboard-view.tsx` |
| `Performance.dc.html` | `/dashboards/performance` | Sales Performance |
| `Initiatives.dc.html` | `/initiatives` | List, Kanban and Funnel views |
| `InitiativeDetail.dc.html` | `/initiatives/[id]` | Detail page with all tabs |
| `NewInitiative.dc.html` | `/initiatives/new` | Full page. Replaces the current side-panel form. **This route currently errors.** |
| `EditInitiative.dc.html` | `/initiatives/[id]/edit` | Same form as New, in edit mode |

## Shared design rules (apply everywhere)

- **Font:** IBM Plex Sans (body) with tabular numbers for all figures; IBM Plex Mono for IDs like `SI-2026-0014`.
- **Colours:**

  | Token | Hex |
  |---|---|
  | Primary teal | `#0F766E` |
  | Primary dark | `#115E59` |
  | Light teal | `#14B8A6` |
  | Sidebar | `#0B3B3C` |
  | Text | `#0F172A` |
  | Secondary text | `#5B6472` |
  | Border | `#E2E8F0` |
  | Page background | `#F4F6F8` |
  | Success | `#166534` / `#DCFCE7` |
  | Warning | `#92400E` / `#FEF3C7` |
  | Danger | `#B42318` / `#FEE4E2` |
  | Lost / below target | `#E07B39` |

- **Main status colours:**

  | Status | Background | Text |
  |---|---|---|
  | Prospect | `#F1F5F9` | `#334155` |
  | Lead | `#E0F2FE` | `#075985` |
  | Opportunity | `#EDE9FE` | `#5B21B6` |

- **Cards:** white, 1px border, 12px radius.
- **"Next steps" highlight:** `#ECF8F6` background with a 2px `#0F766E` border.
- **Filter bar pattern** (all dashboards and lists): 3–4 primary filters always visible, the rest under a "More filters (n)" toggle, active filters shown as removable chips, and a Reset button. Do not show all 11–13 filters at once.
- **Sidebar:** remove the duplicate "Notifications" item, since the bell in the header covers it.
- **Accessibility:** real `<button>`, `<a>` and `<label>` elements; `aria-pressed` on toggles; text contrast at least 4.5:1.

## Business rules the designs depend on

1. **Funnel codes (real convention):**

   | Code | Stages |
   |---|---|
   | L3 | Opportunity Identification, Client Meeting / Scope Discussion, Solution Development |
   | L2 | Proposal Preparation, Proposal Submission |
   | L1 | Commercial Negotiation, Contract Finalization |
   | L0 | Closed Won |
   | L0-X | Closed Won – Extensions |
   | Lost | Closed Lost |

   ⚠️ `Main.dc.html` labels its funnel "L0 Prospect … L4 Negotiation". That is wrong. Implement it with the real L3 → L0 codes above.

2. **Stage probabilities (sub-stage defaults):**

   | Sub-stage | Probability |
   |---|---|
   | Identified | 5% |
   | Initial Contact | 5% |
   | Engaged | 10% |
   | Active Dialogue | 10% |
   | Qualification | 15% |
   | Qualified | 20% |
   | Opportunity Identification | 25% * |
   | Client Meeting / Scope Discussion | 30% * |
   | Solution Development | 35% |
   | Proposal Preparation | 50% |
   | Proposal Submission | 60% |
   | Commercial Negotiation | 75% |
   | Contract Finalization | 90% |
   | Closed Won | 100% |
   | Closed Lost | 0% |

   \* Not confirmed. Use the values stored in the database if they exist.

3. **Weighted value** = value × probability. Closed records are excluded from the weighted pipeline.

4. **Sales target roll-up (Performance dashboard):** when no target exists for the exact filter combination, sum the targets of the teams and salespeople underneath instead of showing **N/A**. Fixing this removes every N/A on that page.

5. **Pace / expected-by-today** = the sum of each quarter's target × the fraction of that quarter elapsed. FY runs April to March.

6. **Forecast categories (Pipeline dashboard):** Commit = L1, Best case = L2, Pipeline = L3, Lead and Prospect. Forecast = closed won + commit.

7. **Needs attention** (list and pipeline): an open record with no next step, more than 30 days in its current stage, more than 90 days open, a close date in the past, or a lead flagged "Unqualified".

8. **Required fields when creating** (proposed, confirm with the product owner):
   - Prospect: name, account, owner.
   - Lead: also estimated value and next step.
   - Opportunity: also offering, expected close date, and Need (the "needs a specific requirement" rule already exists).

9. **Edit rules:**
   - Stage can't be changed in the Edit form. It only changes through the Change stage action, which writes Stage history.
   - Account is locked for opportunities.
   - Value is read-only when line items exist, because it is their sum.
   - Changing the owner requires a reason and notifies the previous owner.
   - Closed records can't be edited.

10. **Default name** for a new initiative = account short name + " – " + offering, editable. Use the account's real short name, not just its first word (today "Al Noor" becomes "Al").

11. **Duplicate warning (New):** show the account's open initiatives, and warn harder when the same offering is already open.

12. **Defaults from the account (New):** geography, region, vertical and currency. Lead type and business category depend on whether the account has won deals before.

## Screen-by-screen changes

### Pipeline & Forecast (`Main.dc.html`)
- **Forecast card:** target, closed won, commit, best case, gap and coverage.
- **KPI tiles:** open pipeline, weighted value, average deal, open over 90 days. Clicking a tile filters the page.
- **Pipeline by stage:** clicking a bar filters the opportunity table.
- **Quarterly chart:** bookings vs target, stacked by forecast category, with a target marker.
- **By sales team:** clicking a team filters the page.
- **Needs attention:** list of flagged opportunities.
- **Opportunity table:** sortable, with overdue close dates in red.
- Every number must agree with every other number on the page.

### Sales Performance (`Performance.dc.html`)
- **Attainment card:** booked vs target, with an "expected by today" marker.
- **KPI tiles:** won, lost, win rate (by count and by value) and average deal.
- **Quarterly bars:** each with a target line; colour = met, missed or in progress.
- **Year-over-year:** grouped bars comparing last year and this year.
- **Leaderboard:** one table with Teams / Salespeople tabs, replacing the two broken charts.
- **Won vs lost:** split bars by count and by value.
- **Loss reasons:** reasons with deal count, share and value.
- **Closed opportunities table.**

### Sales Initiatives list (`Initiatives.dc.html`)
- **Lifecycle summary cards** (All open, Prospects, Leads, Open opportunities, Won, Lost, All) replace the quick-filter chips. Default is "All open".
- **Toolbar:** search, Everyone / My initiatives, team, close date, More filters (9), sort, and a List / Kanban / Funnel switch.
- **List view:**
  - One stage column: phase label, sub-stage, funnel code, a 13-step progress bar and days in stage.
  - A Next step column.
  - Totals row above the table.
  - A "Need attention" filter toggle.
- **Kanban:** columns by stage group (Prospect, Lead, L3, L2, L1, Won, Lost) or by every sub-stage.
  - Drag-and-drop should open the existing Change stage dialog, not change the stage silently.
- **Funnel:** number reached per stage, with conversion % between stages, totals, and a click-through list.
  - Use Stage history data for real conversion. The design estimates it from current stage.

### Initiative detail (`InitiativeDetail.dc.html`)
- **Header:** status label, account link, and buttons that depend on the stage. Create customer order appears only when won; Edit only when open. Hold, Split and Copy link go in the ⋯ menu.
- **Compact stage bar:** only the current main status's sub-stages, as small arrows.
- **Facts row:** value, probability, funnel code, close date, created date and cycle time on one line.
- **Tabs:** Overview, Line items, Contacts, Activities, Tasks, Stage history, Attachments. **Remove the Orders and Audit tabs.**
- **Right column:**
  - Next steps: highlighted, changes by stage, with a checklist and one primary action. The per-stage steps are in the `NEXT` object.
  - Account card.
  - Team card.
- **Tab designs:**
  - **Line items:** simple table with a total.
  - **Contacts:** buying-committee chart with role, sentiment and coverage gaps. Needs contact role and sentiment fields if they don't exist yet.
  - **Activities:** timeline (time column, dots, type icons, expandable cards, Upcoming and Past groups, type filters, Log activity split button).
  - **Tasks:** quick add, then Overdue / This week / Later / Completed groups.
  - **Stage history:** "road" visual with a Road / List switch.
  - **Attachments:** drop zone, category filters and a file list.

### New / Edit initiative
- **Layout:** a full page with numbered sections and a summary column that stays visible as you scroll.
- **New page:**
  - Status cards and sub-stage buttons.
  - Account card and duplicate warning.
  - Suggested name.
  - Value with currency and USD conversion; close date shows its forecast quarter; probability default with Reset.
  - Highlighted Next step section with quick picks.
  - BANT.
  - A collapsed "Classification, team & notes" section.
  - Required-fields checklist; the Create buttons stay disabled until it's complete.
- **Edit page:**
  - Read-only stage bar with a Change stage link, and locked fields.
  - Changed fields marked with a ● and their old value.
  - A "What you changed" before → after list.
  - A "Ready for next stage" checklist.
  - A sticky unsaved-changes bar with what's blocking Save.

## Sample data, do not hardcode

Everything comes from the database. These values were made up for the mockups:
- Targets, salespeople and loss reasons on Performance.
- Days in stage and next steps on the list.
- Contact names, activities, tasks, line-item split, intermediate stage dates and file names on the detail page.
- Account geography, region and vertical (except Gulf National Bank) and exchange rates on New.

Real values from the live app: record names, accounts, owners, teams, values, probabilities, close dates and statuses of the first 25 initiatives, plus the dashboard headline totals.

## Suggested order

1. Shared pieces: filter bar, status labels, compact stage bar, Next steps card, colour and font tokens.
2. Initiative detail page with tabs (removing Orders and Audit).
3. New and Edit initiative (also fixes `/initiatives/new`).
4. Initiatives list, then Kanban, then Funnel.
5. Sales Performance, including the target roll-up.
6. Pipeline & Forecast, using the real L-codes.

Work one screen per branch or PR, and compare each one against its design file before moving on.
