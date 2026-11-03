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
  none. Membership changes never touch existing initiatives. Reassignment needs an assigning role and **a reason**
  (`owner_change_reason`, `422 REASON_REQUIRED`; *decision 2026-11-03, rule 9*). The reason is audited with the
  change, and both the new owner and the previous owner are notified.
- **Classifications** (SBU, Practice, Offering, Technology, Vertical and any added ones): one value each;
  inactive values kept on existing records but not newly selectable; a dependent classification (Offering →
  Practice) only accepts values linked to the chosen parent (unlinked values apply to all). Changes audited.
- **Closure**: Closed Won / Lost stamp the Actual Close Date (= effective date), set probability to the sub-stage
  default, cannot be reopened (`422 INITIATIVE_CLOSED`), and lock everything except description, remarks and
  contributors. Closed Lost needs a Loss Reason (`422 LOSS_REASON_REQUIRED`). **Closed Won creates one Draft
  customer order** and notifies the owner, the team's manager and every Sales Head.
  *Decision 2026-11-03 (redesign, HANDOFF rule 9):* **closed initiatives can't be edited at all.** Edit is disabled
  with "Closed initiatives can't be edited", and the API rejects every change with `422 INITIATIVE_CLOSED`. This
  replaces the earlier exception for description, remarks and contributors. Closure remarks are entered with the
  closing stage change.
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
- **List view** (`/initiatives`, *decision 2026-11-03, redesign*):
  - **Lifecycle cards** (All open, Prospects, Leads, Open opportunities, Closed won, Closed lost, All) replace the
    quick-filter chips.
    - Count and USD value per card come from `GET /initiatives/summary`, with the other filters applied but not the
      card's own state / Main Status filter.
    - A visit without filters opens on **All open**, and Reset returns there. A drill-down link without a state
      shows every state.
  - **Toolbar:** search, Everyone / My initiatives, sales team and expected close on the line. "More filters" holds
    sub-stage, funnel code, state, owner, geography, region, lead type, lead source, business category and each
    classification. Every active filter shows as a removable chip.
  - **Totals** of exactly the filtered list (count, value, weighted, all USD) come from the server.
  - **Table:** one stage column (status label, sub-stage, funnel code, a progress bar over every sub-stage in
    journey order, days in stage) and a Next step column ("No next step" flagged on open records, plus the
    follow-up date). Overdue expected close dates are shown in red.
  - Paging and sorting stay on the server.
  - **Need attention** (*decision 2026-11-03: the existing rule, one definition*) is a server-side filter
    (`attention=true`). It means open, not on hold, and the expected close date has passed or more than 30 days in
    the current stage (`STALE_STAGE_DAYS`). It's the same rule as the Pipeline dashboard, and the toggle shows the
    count.
- **Kanban view** (*decision 2026-11-03, redesign*):
  - **Columns:** by stage group (Prospect, Lead, Opportunity L3 / L2 / L1 by funnel code, Closed won incl. L0-X,
    Closed lost) or by every sub-stage. Only columns the filters can contain are shown; "All open", for
    example, hides Won and Lost.
  - **Column totals:** count, value, and weighted or booked value, computed on the server per sub-stage
    (`GET /initiatives/by-stage`) for every record in the filter. The cards are the 200 largest.
  - **Dropping a card** on another column opens the existing Change stage dialog, pre-set to that column's first
    stage. Nothing changes until the dialog is confirmed, so every transition rule and Stage history apply.
  - Cards that can't move are not draggable and show why. Each card also has a Change stage button, so keyboard
    users don't need to drag.
  - The attention note on a card uses the server's `needs_attention` (the list rule).
- **Funnel view** (*decision 2026-11-03, redesign*), calculated on the server in `services/analytics.initiative_funnel`
  (`GET /dashboards/initiative-funnel`):
  - **Bands:** Prospect, Lead, L3, L2, L1, Closed won.
  - **Reached** = initiatives whose **furthest stage in Stage history** is that band or later. Stages may be
    skipped, so a skipped band counts as passed and the funnel never widens.
  - **Conversion** = reached in the next band ÷ reached here.
  - **"Here now"** (count, value, average days in stage) covers open records, plus won records for the last band.
  - Lost and discontinued records count up to the band they reached and are never "here now".
  - The list's filters apply except stage / state / attention.
  - Totals: win rate by count, lost, open pipeline, weighted, average days in stage, need attention.
  - Selecting a band lists what is in it now (the list endpoint with the band's drill filters, paged).
- **New Sales Initiative page** (*decision 2026-11-03, redesign*), a full page at `/initiatives/new`:
  - **Sections:**
    - status cards and sub-stage choice;
    - account and owner;
    - offering and name;
    - value with currency, USD equivalent at the configured rate, and the close date's forecast quarter
      (configured financial years);
    - probability, defaulting to the sub-stage's, with Reset; an override needs a reason and a permitted role;
    - Next step and follow-up date;
    - BANT;
    - a collapsed "Classification, team & notes" section.
  - **Required fields: the existing rules only, no new ones.** These are:
    - name, an Approved account, the owner, and every mandatory classification (SBU);
    - for an Opportunity, Need and an estimated value;
    - the Administrator's "mandatory from" flags for the chosen sub-stage (close date, business category, line
      items; Decision A10).
    The checklist shows exactly these, and Create stays disabled until they're met. The API enforces the same
    rules with `422 QUALIFICATION_REQUIRED` and is the authority; they're tested, including creation directly at a
    later sub-stage.
  - **Suggested name** = the account's short name + " – " + the Offering, editable. The short name is the account
    name without legal or group suffixes (`short_name` on the account API, the same list as duplicate detection).
  - **Duplicate warning** (non-blocking): the account's open initiatives that the caller can see (server-side,
    scoped). It warns more strongly when one has the same Offering.
  - **No other account defaults:** geography, region, currency, lead type and business category aren't filled
    from the account. The vertical still defaults on the server.
  - **Next step quick picks** = the approved Next steps labels for the chosen sub-stage (`lib/next-steps.ts`).
- **Edit locks** (*decision 2026-11-03, HANDOFF rule 9*), enforced by the API in one place
  (`services/initiatives.check_edit_locks`) and shown on the Edit page:
  - **Stage** never changes through Edit. The update endpoint rejects unknown fields such as `main_status` /
    `sub_stage_id`; stage changes go through Change stage, which writes Stage history.
  - **Account** is fixed once the record is an Opportunity (`422 ACCOUNT_LOCKED`); use Split / duplicate to move
    the business. Earlier statuses may still change account (only to an Approved account, and not while contacts
    are linked).
  - **Value** is read-only while line items exist, because it is their sum (`422 VALUE_FROM_LINE_ITEMS`).
  - **Owner** changes need a reason (see Owner and team).
  - **Closed** records (`422 INITIATIVE_CLOSED`) and **discontinued** records (`422 INITIATIVE_DISPOSED`) can't be
    edited.
  - On an Inactive account only description, qualification remarks and contributors can change (unchanged).
- **Edit page** (`/initiatives/[id]/edit`, *decision 2026-11-03, redesign*): the same full-page form as New.
  - The stage is read-only, with a Change stage link; the link is disabled while there are unsaved changes.
  - Locked fields show the reason.
  - Changed fields are marked ● with their old value, and "What you changed" lists before → after with notes:
    owner reason, forecast quarter moves, the probability default.
  - "Ready for <next sub-stage>" shows what the next stage needs. These are the same rules Change stage checks:
    Need and value to enter Opportunity, plus the Administrator's mandatory-from flags.
  - A sticky unsaved-changes bar shows what is blocking Save. Discard asks for confirmation, and leaving the page
    with unsaved changes asks first.
  - Only the changed fields are sent.
- **Detail page** (*decision 2026-11-03, redesign*):
  - Tabs: Overview, Line items, Contacts, Activities, Tasks, Stage history, Attachments.
  - **No Orders tab:** a won initiative's Overview links to its orders in the Customer Order register.
  - **No Audit tab:** initiative audit rows stay in `user_activity_log` and `/history/initiative/{id}`, but this
    page doesn't show them.
  - Unavailable actions are shown disabled with the reason. Create customer order needs Closed Won; Follow-on needs
    a closed record; Discontinue needs Prospect or Lead; stage changes need an open record that isn't on hold, with
    an active account.
  - **Line items tab:** a table with a total, plus the USD equivalent when the currency isn't USD. Editing needs an
    open, editable record on an active account.
  - **Tasks tab:** the tasks the caller may see, grouped Overdue / Due this week (today to Sunday) / Later /
    Completed / Cancelled. A quick-add row (title, due date, assignee, defaulting to the caller) creates a task
    linked to the initiative; "More options" opens the full task form.
    - Ticking a task completes it. The assignee or whoever may manage the task can do this, and a completed task
      can't be reopened.
  - **Contacts tab:** a buying-committee chart of the linked contacts, built from their existing initiative roles.
    - Contacts with a decision-maker role sit on top; the others are connected beneath.
    - Each card shows designation, role pills, last interaction and the number of this initiative's activities
      naming the contact, email and call links, and Log activity with the contact pre-selected.
    - Adding and removing contacts and roles uses the existing editor ("Edit contacts & roles"). Like line items,
      it isn't available on closed or discontinued records.
    - **Contact sentiment and buying-committee coverage aren't approved** (no decision recorded), so the chart
      has no sentiment dot or coverage row and the schema is unchanged. Adding them later needs a decision and a
      migration (`initiative_contacts`).
  - **Activities tab:** a timeline of the initiative's activities (the caller's activity scope), newest first,
    split into **Upcoming** (dated after now) and **Past**.
    - Type filters are applied on the server; each chip's count comes from `GET /activities/type-counts`.
    - Each card expands to show date and time, owner and contacts, notes, purpose and follow-ups, plus Open and
      Delete. Delete is disabled with the reason outside the 7-day window.
    - **Log activity** is a split button: the main part opens the activity drawer, the menu opens it with a type
      chosen. Logging needs an Approved account.
  - **Stage history tab:** summary tiles, plus a **Road** view (one numbered stop per history row on a winding
    road, with the days between stops) and a **List** view (stage, entered, days in stage, probability, changed
    by, remarks). Moved-back and pre-split rows are marked.
    - Everything is calculated on the server from the history rows: `days_in_stage` per row on
      `/initiatives/{id}/history`, and the totals on `/initiatives/{id}/history/summary`.
    - **Days in stage** = the next row's effective date minus this row's. The last row runs to today while the
      initiative is open (marked current), or to the disposition date once discontinued. The Closed Won / Lost row
      itself has no duration.
    - **Totals:**
      - total journey = first effective date to the close or disposition date, or to today while open;
      - days and stage count per Main Status;
      - the longest stage (the first one on a tie);
      - the status it was created in;
      - Main Statuses skipped before the furthest one reached.
  - **Attachments tab:** drop zone, file list (type, size, uploader, date) and a file-type filter (Documents,
    Spreadsheets, Presentations, Images). Attachments have no category, so the type comes from the file extension.
    - Only the uploader or an oversight role can remove a file. Removing asks for confirmation.
- **Next steps** (*decision 2026-11-03, redesign; wording approved as designed*):
  - The detail page shows three steps for the current sub-stage, plus one primary action:
    - open: "Move to <next sub-stage>", or "Mark as won" before Closed Won;
    - Closed Won: "Create customer order";
    - Closed Lost: none.
  - The steps live in `frontend/src/lib/next-steps.ts`, matched by sub-stage name. A renamed or new sub-stage shows
    none; "Closed Won – Extension" uses the Closed Won steps.
  - Nothing is stored. A step marked † below is ticked when the record's data shows it; the others are guidance only.

  | Sub-stage | Steps |
  |---|---|
  | Identified | Research the account · Make first contact · Set a follow-up date † (follow-up date set) |
  | Initial Contact | Book a discovery call · Add client contacts † (≥ 1 linked contact) · Set a follow-up date † |
  | Engaged | Capture the client's need † (BANT Need) · Identify the decision maker · Convert to lead |
  | Active Dialogue | Confirm the requirement † (BANT Need) · Book a qualification meeting · Log the latest activity |
  | Qualification | Complete BANT † (all four) · Estimate the value † (value > 0) · Set the expected close date † |
  | Qualified | Convert to opportunity · Add line items † · Assign contributors † |
  | Opportunity Identification | Define the scope · Schedule the client meeting · Add contributors † |
  | Client Meeting / Scope Discussion | Document requirements · Agree the solution approach · Book the next meeting |
  | Solution Development | Build the solution and estimate · Hold an internal review · Confirm the pricing approach |
  | Proposal Preparation | Prepare proposal and commercials · Get internal approval · Set the submission date |
  | Proposal Submission | Submit the proposal · Schedule a walkthrough · Answer clarifications |
  | Commercial Negotiation | Agree final price and terms · Get discount approvals · Confirm the decision date |
  | Contract Finalization | Complete legal review · Get the contract signed · Prepare the delivery handover |
  | Closed Won | Create the customer order † (≥ 1 order) · Record why we won † (closure remarks) · Plan a follow-on initiative |
  | Closed Lost | Record the loss reason † · Note the competitor and price · Set a nurture follow-up |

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
  - **Needs attention** = expected close date passed, or more than 30 days in the current stage. The Sales
    Initiative list's "Need attention" filter uses the same rule (open records, not on hold).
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
  *Decision 2026-11-03:* with **no filter at all**, Administrator and Sales Head see the **company target = the sum
  of the geography targets** (geographies don't overlap; region, salesperson and classification targets are never
  added in). Other roles' unfiltered view covers only their own scope, so it stays N/A for them.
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
