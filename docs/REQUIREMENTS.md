# CRMpulse V1: requirements and business rules

Source of truth: `docs/CRM_V1_Module_Functional_Requirements.docx` (the DOCX). This file records every rule the
code enforces and every decision taken where the DOCX was silent (marked *Decision*; the full list with the
product owner's answers is in [V1-GAP-ANALYSIS.md](V1-GAP-ANALYSIS.md) §6). Update it in the same change as the rule.

V1 answers: **What is our sales pipeline?**, **What are we doing with customers?** and **How are we performing
against our quarterly targets?**

## Roles

| Code | Label | Can do |
|---|---|---|
| `ADMIN` | Administrator | Everything; the only role that changes configuration, sales structure and users; deletes records |
| `SALES_HEAD` | Sales Head | Sees every record; plans any target; assigns records to anyone; historical orders |
| `SALES_MANAGER` | Sales Manager | Sees their teams' initiatives; plans for their teams / members; assigns; Account Status |
| `SALESPERSON` | Salesperson | Owns accounts and Sales Initiatives |
| `PRESALES`, `DELIVERY`, `LEGAL` | (same) | Contribute to initiatives; work on assigned tasks; log activities |
| `FINANCE` | Finance | As above, plus maintains customer orders and registers historical orders |

"Selling roles" (create accounts, contacts, initiatives) = Administrator, Sales Head, Sales Manager, Salesperson.
"Assigning roles" (reassign owners, change Account Status, Strategic / verified-customer flags) = Administrator,
Sales Head, Sales Manager. Labels live in `backend/app/core/labels.py` and `frontend/src/lib/role-labels.ts`.

## Visibility (row-level scope)

*Decision A2 (confirmed):*

- **Administrator, Sales Head**: everything.
- **Everyone**: Sales Initiatives they own or contribute to (contributors read-only), plus every initiative in a
  **geography or region they head** (read-only unless they may edit it for another reason).
- **Sales Manager**: also initiatives owned by members of the teams they manage and initiatives attributed to
  those teams; they may edit those.
- **Accounts, contacts, sales structure, targets, configuration**: shared reference data, readable by everyone.
- **Activities**: account-level activities are visible to everyone; initiative activities follow the initiative;
  plus anything the caller logged. **Tasks**: assignee, assigner, creator (and a manager's team).
  **Orders**: Administrator, Sales Head, Finance see all; others see orders of initiatives they can see or where
  they (or their team) are the salesperson.
- Out-of-scope ids return **404**, never 403.
- Dashboards and reports are computed over the caller's scope. **Target achievement** is computed over all
  initiatives (a target is a management figure everyone reads the same way).

## Currency

*Decision A1 (confirmed):* every dashboard, report, target comparison and Customer Value figure is in **USD**.
Transactions (initiatives, orders, targets) keep their own currency; each currency has a static **rate to USD**
maintained by an Administrator. USD itself is fixed at rate 1 and cannot be deactivated.

## Account Management

- Fields per the DOCX: name, owner, Account Type (list), parent account (no cycles), HQ, geography, region (must
  belong to the geography), vertical (VERTICAL classification value), phone, website, account currency, billing
  address, description, Strategic flag, attachments. Codes `ACC-<year>-NNNN`.
- **Account Status** (manual): new accounts are **Fresh**; only assigning roles change it (Fresh / Approved /
  Inactive), audited with remarks. Only **Approved** accounts are selectable in Sales Initiatives, Activities and
  other transactions (`422 ACCOUNT_NOT_APPROVED`). Inactive accounts stay readable; their initiatives cannot
  progress (`422 ACCOUNT_INACTIVE`) and no new contacts can be added.
- **Lifecycle Status** (derived, stored, never written by the API): Customer if any Closed Won initiative or a
  verified historical customer date; else Opportunity if any open Opportunity (on hold counts as open); else Lead
  if any open, non-discontinued Lead; else Prospect. Recalculated on initiative create, transition, disposition,
  account change, deletion and when the verified date changes. Customer is permanent (closed initiatives cannot
  reopen or move).
- **Engagement Status** (derived): Active if there is an **Open** order, or the Last Interaction Date (else the
  creation date) is within the inactivity threshold (Settings, default 6 months); Dormant otherwise. Inactive
  accounts are always Dormant. Recalculated on qualifying activity changes, order changes, Account Status changes
  and by the daily scheduler job. *Decision A8:* open customer orders are the only "open order / active contract"
  signal in V1.
- **Last Interaction Date**: latest actual activity date among activity types flagged *counts as interaction*
  (all seeded types except Internal Meeting; Administration can change the flag). *Decision A9.*
- **Derived figures (USD)**: Customer Value (Open + Completed orders of any type), open order value, first / last
  order date, customer since (verified date, else first confirmed order date), last won date, open and weighted
  pipeline (dashboard pipeline rules), order value by financial year.
- **Duplicate detection** before creation: similar normalized name (legal suffixes ignored), same website domain
  or same phone; the API returns `409 POSSIBLE_DUPLICATE` with the candidates and the user saves again with
  `ignore_duplicates` after reviewing.
- **Ownership transfer** needs an assigning role; previous owners stay in the audit history.
- **Deletion** (Administrator) is refused while initiatives, activities, orders, contacts, tasks or subsidiaries
  exist (`409 ACCOUNT_IN_USE`).
- **Account 360°**: details, derived figures and key dates, initiatives, contacts, consolidated activity timeline
  (account and its initiatives), tasks, orders, audit, attachments.

## Contact Management

- Exactly one account, fixed for life (a person who moves gets a new contact). Fields per the DOCX; code
  `CON-<year>-NNNN`. Business email unique when provided (`409 EMAIL_TAKEN`); same name in the account or same
  mobile triggers `409 POSSIBLE_DUPLICATE` until confirmed.
- **Contact Status** Active / Inactive, audited; reactivation allowed. Selectable in new transactions only when
  Active **and** the account is Approved.
- *Decision A5:* an optional **account-level role** (Contact Role list); initiative roles are separate.
- Interaction history = activities that reference the contact; references survive later contact changes.
- Deletion (Administrator) refused once referenced by an initiative or activity.

## Sales Management: the Sales Initiative

- One entity; **Main Status** Prospect / Lead / Opportunity (fixed, ordered). Code `SI-<year>-NNNN`.
- **Sub-Stages** are configurable per Main Status (name, sequence, default probability, funnel code, colour,
  active). Closed Won, *Closed Won – Extension* and Closed Lost are terminal Opportunity sub-stages.
  *Decision A3 (confirmed):* L0-X is the funnel code of the seeded "Closed Won – Extension" sub-stage, which
  behaves exactly like Closed Won.
- **Create** directly in any Main Status, open sub-stage only, on an Approved account. Vertical defaults to the
  account's. SBU (mandatory classification) is required.
- **Opportunity qualification**: entering Opportunity (by creation or transition) needs a specific business
  requirement (BANT *Need*) and a preliminary estimated value (`422 QUALIFICATION_REQUIRED` with `missing`).
  BANT is otherwise optional. *Decision A10:* Administrators mark, per Opportunity sub-stage, Expected Close Date,
  Business Category and/or line items as mandatory **from that sub-stage onwards** (seed: Expected Close Date from
  Proposal Preparation). Closed Lost never requires them.
- **Transitions** (one endpoint, always history: from / to status and sub-stage, effective date, system timestamp,
  probability, remarks, user, backward flag): stages may be skipped, no minimum duration. Effective dates may be
  back-dated but not in the future and not before the previous change. **Backward** to an earlier Main Status
  needs a justification (`422 JUSTIFICATION_REQUIRED`); *Decision A14:* anyone who may edit the initiative may do
  it. No transitions while on hold (`422 INITIATIVE_ON_HOLD`).
- **Probability**: each transition resets it to the target sub-stage default; an override needs a role in
  Settings (*Decision A11:* default includes Salesperson) and a justification; 0–100; audited.
  Weighted value = estimated value × probability / 100.
- **Funnel code** is derived from the sub-stage only (L3 / L2 / L1 for open Opportunity sub-stages, L0, L0-X,
  Lost); Administrators maintain the mapping.
- **Line items**: category (list), description, quantity × unit price or a direct line value, revenue stream
  (list), ARR, remarks; numbered 1..n; one currency (the initiative's). Estimated Value = sum of line items when
  any exist, else the provisional value. Optional before Opportunity.
- **Contacts**: only contacts of the initiative's account; new links must be Active; several optional roles each
  (Contact Role list); changes audited.
- **Owner and team**: one Sales Owner; contributors with a contribution role (no booking credit). One accountable
  Sales Team stored on the initiative. *Decision A12:* auto-assigned when the owner is in exactly one active team;
  must be chosen among the owner's teams when in several (`422 TEAM_REQUIRED`); may stay empty when the owner has
  none. Membership changes never touch existing initiatives. Reassignment needs an assigning role and notifies
  the new owner.
- **Classifications** (SBU, Practice, Offering, Technology, Vertical and any added ones): one value each;
  inactive values kept on existing records but not newly selectable; a dependent classification (Offering →
  Practice) only accepts values linked to the chosen parent (unlinked values apply to all). Changes audited.
- **Closure**: Closed Won / Lost stamp the Actual Close Date (= effective date), set probability to the sub-stage
  default, cannot be reopened (`422 INITIATIVE_CLOSED`), and lock everything except description, remarks and
  contributors. Closed Lost needs a Loss Reason (`422 LOSS_REASON_REQUIRED`). **Closed Won creates one Draft
  customer order** and notifies the owner, the team's manager and every Sales Head.
- **Hold** (*Decision A4*): any open initiative; reason (list), remarks and optional resumption date; excluded from
  the active pipeline and forecast until resumed (resume needs remarks).
- **Disposition** (*Decision A4*): Unqualified / Not Interested, only for Prospect or Lead, with remarks; terminal
  and read-only (`422 INITIATIVE_DISPOSED`), history kept.
- **Split / duplicate** (*Decision A13*): copies the header, classifications, contributors and contacts into a new
  initiative, moving any selected line items; the new record stores `origin_initiative_id` / split time and its
  history shows the origin's rows recorded up to the split, then its own. **Follow-on**: a revived or additional
  business after a closed initiative is a new initiative linked to it (own history).
- Admin delete only for open records with no orders, activities, tasks or splits.
- Views: list (server-side search and filters on every attribute, sort, paging, Excel export), Kanban by Main
  Status and Sub-Stage, Sales Funnel, detail / 360°.

## Sales Activities

- Exactly one primary context: Account, or Sales Initiative (account derived). Approved accounts only.
  Code `ACT-<year>-NNNN`. Type and Purpose from configurable lists (inactive values kept on history). Related
  contacts optional, of the activity's account, Active when added. Notes, attachments, Follow-up Required.
- The creator may edit or delete an activity for **7 days** after logging it; Administrators always
  (`422 ACTIVITY_LOCKED`). An activity with follow-up tasks cannot be deleted.
- Follow-up tasks keep the source activity; completing them never changes the activity.

## Tasks

- Code `TSK-<year>-NNNN`; title, description, related account / initiative (initiative implies account), source
  activity, parent task, assignee (any active user, any function), assigner, due date, remarks, attachments.
- Lifecycle Not Started → In Progress → Completed (completion date stamped); Completed and Cancelled are final.
  The assignee progresses the task; the assigner, the creator, the assignee's manager or leadership edit, reassign
  and cancel. Status changes and reassignments (previous → new owner) are audited.
- **Overdue** = due date passed and not Completed / Cancelled; derived, highlighted, filterable.
- *Decision A6:* Priority and Department (pre-V1 fields not in the DOCX) were removed.
- Administrators may delete a task created by mistake; otherwise cancel it.

## Customer Order Register

- Code `ORD-<year>-NNNN`. Draft (auto on Closed Won, populated from the initiative: account, initiative,
  salesperson, currency, estimated value) → Open (confirm: needs Order Date and Customer PO / Contract Reference)
  → Completed (actual completion date). Draft or Open may be cancelled; cancelling an Open order needs a reason.
- *Decision A17:* **Current** orders are created only against a Closed Won initiative (several per initiative).
  **Historical** orders (account required, initiative optional, any non-cancelled status) are registered by
  Administrators, Sales Heads and Finance (*Decision A7*).
- Order value is independent of the initiative's (booking) value; editing an order never changes the initiative.
- Who maintains orders (*Decision A7*): the responsible salesperson, their manager, Sales Head, Administrator,
  Finance. Every change is audited.

## Sales Structure

- **Sales Teams**: code, name, one Team Manager, members (a person may be in several teams; a manager may also be a
  member), active; flat. Inactive teams cannot be newly chosen.
- **Geographies** (code, name, Head) and **Regions** (code, name, geography, Head). Head changes audited.
- **Sales Classifications**: code, name, description, mandatory-on-initiatives flag, optional parent
  classification (relationship), active; values with code (unique per classification), name, display order,
  active, optional links to parent values. Values / classifications referenced by records cannot be deleted.
- Team membership, Head assignments and target allocations never restrict where anyone may sell.

## Sales Targets & Allocation

- *Decision 2026-11-03 (replaces "any combination of dimensions"):* one record per Financial Year + Quarter (code
  `TGT-<year>-NNNN`) for **exactly one value of one dimension**: a geography, a region, a salesperson or one
  classification value (SBU, Practice, ...). Dimensions are **independent**: targets are never combined, and there
  are **no sales team targets**. **One target per value per quarter** (`422 TARGET_EXISTS`). Annual = the four
  quarters of the same value (no annual entry).
- **Achievement** = Closed Won value (USD) whose Actual Close Date is in the quarter and whose owner / geography /
  region / classification value equals the target's value. Achievement % = N/A when the target is 0; variance =
  achievement − target. A booking counts towards every dimension's target it matches; targets are never summed.
- **Screen**: one tab per dimension, a read-only grid of that dimension's values (active master values plus any with
  a target) showing Q1–Q4 targets with achievement under each and annual totals. **Edit** opens the right drawer for
  that value: the four quarters' target values and remarks plus the currency for new targets, saved together (all or
  nothing; an emptied value deletes that quarter's target after confirmation). The drawer in view mode shows
  remarks and each target's revision history.
- Planners: roles in Settings (default Administrator, Sales Head, Sales Manager); a Sales Manager only for
  salesperson targets of their team members. Revisions need no approval; previous / new values audited; everyone reads targets and
  their history.

## Pipeline, forecast and performance (dashboards and reports)

- **Pipeline** = Main Status Opportunity, open, not discontinued, not on hold. Value = current estimated value;
  weighted = value × current probability. Each initiative counted once.
- **Forecast** = pipeline records with an Expected Close Date, by its fiscal quarter; records without one stay in
  the pipeline and are shown separately as excluded.
- **Ageing** = days since the current stage's effective date: 0–30, 31–60, 61–90, over 90.
- **Pipeline & Forecast dashboard** (*decision 2026-11-03, design v3*):
  - *Forecast category* derives from the funnel code: **Commit** = L1, **Best case** = L2, **Pipeline** = L3.
  - The headline quarter (selected, else current) shows **forecast = Closed Won in the quarter + Commit expected to
    close in it** against the applicable target, the gap, and **coverage** = open value expected in the quarter ÷
    (target − won). The spec's weighted Quarterly Forecast is shown beside it. N/A without an applicable target.
  - The *close quarter* filter keeps only records expected to close in that quarter (KPIs, stages, teams, ageing,
    attention, list); the per-quarter chart always shows the whole FY. The team breakdown ignores the team filter so
    users can switch teams.
  - **Needs attention** = expected close date passed, or more than 30 days in the current stage.
  - Selecting a stage, ageing bucket or "needs attention" narrows the opportunity list on the dashboard (paged and
    sorted server-side by value, close date or days in stage); the list links to the Sales Initiative list.
- **Sales Performance dashboard** (*decision 2026-11-03, redesign*): the target stays the **applicable target
  only** (exact filter combination; N/A otherwise, never rolled up).
  - *Pace*: expected by today = applicable target × share of the period elapsed (linear); "needed" = target − booked.
  - *Quarter status*: past quarters met / below target; the current quarter "so far"; future quarters not started.
  - *Same period last year* = Closed Won in the previous FY over the same number of days from the same quarter (or FY)
    start. *Win rate by value* = won value ÷ (won + lost value).
  - Attainment by team / salesperson lists every team or salesperson with a closure in the period or an own target;
    a row is on pace when attainment ≥ share of the period elapsed. Selecting a row filters the page.
  - The closed-opportunity list (won and lost, newest first, paged server-side) narrows by outcome and loss reason.
  - With single-dimension targets, a target applies only when exactly one of salesperson / geography / region /
    one classification is filtered; team filters and the Teams tab show target N/A (no team targets).
- **Bookings** = Closed Won by Actual Close Date; Customer Order values are never added.
- **Performance KPIs**: booking achievement, applicable target, achievement %, variance, won, lost, win rate
  (N/A without closures), average deal size (N/A without wins). The **applicable target** is the target(s) defined
  for exactly the selected filter combination (e.g. filter by salesperson → that salesperson's own targets);
  without a matching definition the target is N/A. Per-salesperson / per-team rows use that dimension's own targets.
- Both dashboards share the filters (FY, quarter, salesperson, team, geography, region, any classification) and
  every figure drills into the filtered Sales Initiative list. 15 predefined reports (catalogue + viewer) reuse
  the same calculations and export to Excel; report rows link to the record.

## Administration

Administrator-only: Sub-Stages (name, order, default probability, funnel code, mandatory-from flags, active);
lists (loss reasons, activity types with the interaction flag, activity purposes, lead sources, lead types,
business categories, contribution roles, contact roles, account types, hold reasons, sales item categories,
revenue streams); financial years and the current one; currencies and rates to USD; settings (company name,
inactivity threshold, probability-override roles, planning roles). Users and roles on **Users**; teams,
geographies, regions and classifications on **Sales Structure**.

## Audit & History

`user_activity_log` rows with `{changes: {field: [previous, new]}}` for every sensitive change (initiatives incl.
stages, values, probability, ownership, team, classifications, contacts; accounts; contacts; activities; tasks;
orders; targets; master data). `/history/{type}/{id}` follows the record's own visibility; master-data history
is Administrator-only. Initiative stage history additionally lives in `initiative_history`.

## Notifications (in-app only)

Initiative assignment, Closed Won, task assignment / reassignment; daily scans for tasks due tomorrow or overdue
and open Opportunities past their expected close date (deduplicated); the same job recalculates engagement.

## Out of scope (DOCX)

Salesperson transfer & exit (bulk reassignment), quotations, marketing / campaigns, commissions and split credit,
ERP / finance synchronisation (orders are mapped to initiatives manually), contract lifecycle, approval workflows,
automated report distribution.
