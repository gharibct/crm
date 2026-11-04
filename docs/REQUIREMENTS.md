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
  - *Decision 2026-11-04 (review D6):* only activities dated **today or earlier** count, so a planned (future)
    activity never sets a future date. The daily job picks it up once its date has passed. Internal meetings
    still don't count (A9), and the screen says so next to the date.
  - *Calculated from activities (review item 5, Activities):* the date is always re-derived from the activities
    themselves: on every activity create / edit / delete, by the daily job (planned activities whose date has
    passed), and, *decision 2026-11-04*, at once for every account when Administration changes an activity type's
    *counts as interaction* flag, so it never waits for the next daily scan.
- **Derived figures (USD)**: Customer Value (Open + Completed orders of any type), open order value, first / last
  order date, customer since (verified date, else first confirmed order date), last won date, open and weighted
  pipeline (dashboard pipeline rules), order value by financial year, open order count, and won this financial
  year (Closed Won initiatives whose close date falls in the current financial year: Settings, else by date).
  - *Decision 2026-11-04 (review A3):* order value by year is **always by financial year**. For an order date
    outside every configured financial year, the label is worked out from the April–March year ("FY23-24" for
    1 Jun 2023), never a calendar year ("CY2023"). Rows run oldest year first (by the year's start date, not
    its label).
- **Need attention** (*decision 2026-11-04, review A1*): a server-side filter (`attention=true`) and a count. An
  account needs attention when **any** of these holds:
  - it is **Fresh** (waiting for approval);
  - it has a **Closed Won** initiative whose current orders are all still **Draft** (no Open or Completed order);
  - it is **Approved** and has had **no qualifying interaction** (else its creation date) for more than **N days**.
    N is a new Setting, "Account stale after (days)", default **60**.

  The same N drives the "67 days ago" highlight on the list and the detail page's Log activity nudge. It is
  separate from the 6-month Dormant threshold, which drives Engagement Status. Inactive accounts never need
  attention. Each account in the API carries its `attention_reasons` and `days_since_interaction`.
- **List summary** (*decision 2026-11-04, review A2*): group cards All, Customers, Prospects, Strategic and Need
  attention (counts from the server, with the other filters applied), plus a totals row of open pipeline and
  Customer Value (USD) for exactly the filtered list.
  - *List rows (review items 1-6):* one Lifecycle pill; under it the Account Status only when it isn't Approved
    ("Fresh · not approved", "Inactive"), else the Engagement Status. One flag per attention reason ("Waiting for
    approval", "Won deal with a draft order · confirm the PO", "No interaction for N days"). Last interaction shows
    "N days ago" with the date below ("Never" when nothing is logged), highlighted when stale. A blank vertical
    reads "Vertical not set". Quick actions per row: Log activity (the shared activity drawer, account context)
    and New initiative; both are disabled with the reason for accounts that aren't Approved.
  - *Filters:* search, Owner and Geography on the row; Account Status, Lifecycle, Engagement and Region under
    "More filters"; every active filter (including the cards' Strategic / Need attention) shows as a removable chip.
- **Who sets Strategic / Customer since and approves accounts** (*review A5, confirmed unchanged*): the
  assigning roles (Sales Manager, Sales Head, Administrator). Screens word it from the role labels.
- **Region defaults** (*review A4*): **not approved**. Regions get no default currency or dialling code; the
  account form doesn't fill them in, and phone numbers aren't checked against the region.
- **Duplicate detection** before creation: similar normalized name (legal suffixes ignored), same website domain
  or same phone; the API returns `409 POSSIBLE_DUPLICATE` with the candidates and the user saves again with
  `ignore_duplicates` after reviewing.
  - *While typing (decision 2026-11-04, review item 13):* the add / edit drawer searches `GET /accounts/duplicates`
    on the debounced name (3+ characters; on edit only once the name changes) and lists similar accounts with
    lifecycle · owner · HQ, linking to them. The 409 check on save still applies (it also matches website / phone).
- **Add / edit drawer** (*decision 2026-11-04, review items 14-17, `design-ideas/customers/AccountForm.dc.html`*):
  sections Organisation (name, account type as segmented buttons, vertical, parent), Location (geography, region
  filtered by geography and disabled until one is chosen, HQ, currency), Contact details, Ownership, and "Set by
  <assigning roles>" (Strategic, Customer since), read-only for other roles (A5; wording from the role labels).
  The subtitle explains the approval path: new accounts start Fresh and an assigning role approves them. Currency
  and phone are entered by hand (A4 stays not approved).
- **Ownership transfer** needs an assigning role; previous owners stay in the audit history.
- **Deletion** (Administrator) is refused while initiatives, activities, orders, contacts, tasks or subsidiaries
  exist (`409 ACCOUNT_IN_USE`).
- **Account 360°**: details, derived figures and key dates, initiatives, contacts, consolidated activity timeline
  (account and its initiatives), tasks, orders, audit, attachments.
  - *Detail page (decision 2026-11-04, review items 7-11, `design-ideas/customers/AccountDetail.dc.html`):*
    - Header: one Lifecycle pill, a "Status · Engagement" pill, Strategic. Actions: Edit; a Log activity split
      button (configured activity types, plus Task); **New initiative** as the primary action; a ⋯ menu with
      Change status, Change history (the audit trail, in a drawer; no Audit tab), Copy link and Delete
      (Administrator, behind a confirmation). Unavailable actions stay visible, disabled, with the reason.
    - Nudge banner (Approved accounts) when the interaction is stale (the list's Need attention rule) or a deal
      was won after the last interaction, naming the won initiative, with a Log activity button.
    - KPI tiles: Customer value, Open pipeline (open count, weighted), Open orders, Won in the current FY.
    - Tabs: Overview, Initiatives, Contacts, Activities, Tasks, Orders, Attachments. Overview = people (active
      contacts with their account-level role) and key-role coverage (each key Contact Role covered by an Active
      contact, else a "+ role" shortcut to Add contact), the latest initiatives and orders with "View all".
    - Right column: a highlighted "Record something now" card (one button per activity type and Add task; logging
      needs an Approved account, tasks don't), account details with the last interaction, and order value by
      financial year (bars; the current FY highlighted; first / last order date).

## Contact Management

- Exactly one account, fixed for life (a person who moves gets a new contact). Fields per the DOCX; code
  `CON-<year>-NNNN`. Business email unique when provided (`409 EMAIL_TAKEN`); same name in the account or same
  mobile triggers `409 POSSIBLE_DUPLICATE` until confirmed.
- **Contact Status** Active / Inactive, audited; reactivation allowed. Selectable in new transactions only when
  Active **and** the account is Approved.
- *Decision A5:* an optional **account-level role** (Contact Role list); initiative roles are separate.
  Several contacts may hold the same role.
- **Key roles and coverage** (*decision 2026-11-04, review A6*): Contact Roles get a **key role** flag
  (Administration; seeded on Decision Maker). An Approved account has a **coverage gap** when no **Active**
  contact holds a key role. It's a server-side filter (`coverage_gap=true` on accounts and contacts; the count
  from `GET /contacts/coverage`), used by the Contacts banner ("Show only these") and the account's
  `has_key_contact`. With no key role configured, no account has a gap.
- **Department** (*decision 2026-11-04, review C1*): a fixed Administrator list (`DEPARTMENT`; seeded IT,
  Business, Finance, Procurement, Operations, Other) instead of free text. Existing text is mapped to the
  matching value; anything else becomes Other, with the original kept in the contact's remarks.
  *(Decision 2026-11-04, review item 22, supersedes "no warning":)* the drawer and the preview panel show a
  non-blocking warning when the title points at another department (e.g. CFO or Chief Risk Officer under IT →
  Finance; Procurement titles → Procurement; CIO / CTO / CISO / Security → IT). The rules live in
  `components/accounts/contact-hints.ts` and match the department's label.
- **Email domain** (*decision 2026-11-04, review C2*): a non-blocking warning when the business email's domain
  differs from the account website's domain. Uniqueness (`409 EMAIL_TAKEN`) is unchanged.
- **Contacts register** (*decision 2026-11-04, review items 18-20, `design-ideas/customers/Contacts.dc.html`*):
  - Filters: search (name, code, email, designation **and account name**), Role (account-level), Status; the
    "no active decision maker" banner (key-role gap, count from `GET /contacts/coverage`) with "Show only these".
  - **By account / List** switch (`?view=list`; By account is the default). By account sends
    `group_by_account=true` so the page is ordered by account name, and each account header shows its **role
    coverage**: every key role is a ✓ chip when an Active contact holds it, else a dashed "Needs a …" chip.
    `ContactRead` carries `account_covered_roles` (labels held by Active contacts) and `account_has_key_contact`.
    A page boundary can split one account's people across two pages.
  - **Preview panel** for the selected row (first row by default): Email (mailto), Log call, Log meeting (the
    shared activity drawer, account context with the contact ticked; disabled with the reason for Inactive
    contacts or accounts that aren't Approved), details, advisory warnings (title / department, email domain,
    inactive key-role holder), the account's latest initiatives, the person's last three interactions, Edit and
    "Open full profile".
- **Add / edit drawer** (*review items 23-28, `design-ideas/customers/ContactForm.dc.html`*): Account first
  (pre-filled and locked when opened from an account, initiative or activity) with the people already there;
  Person (department chips + title warning); How to reach them (email checked for uniqueness as you type and
  against the account website's domain; blocks saving only when another contact owns the address); **role cards**
  with the role's description, a "Key" tag and "Already: …" for Active holders at that account; **Save & add
  another** (create only; keeps the account, clears the rest) beside "Add contact"; an **Active** checkbox in edit
  mode ("untick when they leave; history stays"). Dialling code: because region defaults stay not approved (A4),
  the code shown before Mobile / Office phone is read from the **account's own phone number** (`+966 …`); an
  account without an international number shows no prefix and asks for the country code.
- **Initiatives on the contact page** (*decision 2026-11-04, review C3*): the initiatives the contact is linked to,
  limited to those the viewer may see (initiative scope).
- **Contact sentiment** (*review C4*): not approved (see Detail page > Contacts tab).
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
  - **Need attention** (*decision 2026-11-04, one definition*) is a server-side filter (`attention=true`): open,
    not on hold, and no next step, expected close date passed, more than 30 days in the current stage
    (`STALE_STAGE_DAYS`) or open more than 90 days (`LONG_OPEN_DAYS`). It's the same rule as the Pipeline
    dashboard (see Needs attention there), and the toggle shows the count. `long_open=true` filters the list to
    records open more than 90 days (the dashboard's tile drill).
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
- **Date against the initiative** (*decision 2026-11-04, review D1*): an initiative activity can't be dated before
  the initiative began (`422 ACTIVITY_BEFORE_INITIATIVE`). "Began" is the **earlier** of its creation date and
  its first Stage history effective date, because stages may be back-dated. A split keeps its origin's history,
  so the origin's start applies. Activities after closure, and future (planned) activities, stay allowed.
  Account-level activities have no such check.
- **Internal meeting with a customer contact** (*decision 2026-11-04, review D3*): a non-blocking warning in the
  drawer when the chosen type doesn't count as an interaction (A9 flag off, e.g. Internal Meeting) and customer
  contacts are ticked. It is never refused.
- **Activities page** (*decision 2026-11-04, review A6-A9, design `sales-activities-tasks/Main`*; supersedes the
  earlier "not approved" on review D5):
  - **Mine / My teams / Everyone** (`who=mine|team|all`) narrows *within* the caller's visibility, never widens
    it. Mine = activities the caller owns. My teams = the caller plus the members and managers of every active
    team they manage **or belong to** (so a salesperson sees team-mates' work; a Sales Head in no team sees
    only their own). Default by role: Administrator / Sales Head → Everyone, Sales Manager → My teams, others →
    Mine. The owner filter stays (under More filters).
  - **Quick composer** at the top: type, Account or Sales Initiative, "what happened" → **Log** opens the one Log
    activity drawer with those filled in; nothing is saved from the composer itself.
  - **Summary tiles**, calculated on the server (`GET /activities/summary?who=`) for the `who` choice only (each
    tile has its own window; the other filters don't apply). Only past activities count, never planned ones:
    *This week* (since Monday; activities and distinct accounts), *Last 30 days* (same), *Accounts with no
    interaction in 30 days* (Approved accounts owned within `who` whose derived Last Interaction Date is
    older than 30 days or empty; the caption names the 3 quietest, never-contacted first), *Follow-ups created*
    (tasks created in the last 30 days from activities within `who`).
  - **Filters**: type chips with server counts, Purpose, and **Period** (`period=last_60|this_week|this_month|
    this_quarter|all|custom`, default Last 60 days), resolved on the server so a shared link stays relative.
    This week is Monday-based; This quarter is the fiscal quarter. Custom range shows labelled From / To dates.
    Named periods include planned activities that fall inside them.
  - **Timeline**: newest first, grouped Upcoming / This week / Last week / by month (viewer's local time), type
    icons, title from type and people present ("Call with Tan Wei Ming", else the account; review A2) with
    purpose as a chip, account, initiative and follow-up tasks as links, notes as the main content.
    Server-side pages of 50 with **Show older**.
  - **Delete** is in the activity drawer (edit mode), behind a confirmation, disabled with the reason outside
    the 7-day window or while follow-up tasks refer to it. Rows have no delete.
- **Log activity drawer** (*decision 2026-11-04*, design `sales-activities-tasks/QuickLog`): one drawer
  (`components/activities/activity-form-drawer.tsx`) that every page opens with its context already set:
  an initiative, an account, or a contact (the contact's account, with the contact ticked).
  - **Context** shows as a chip with **Change** (Sales Initiative or Account picker). Edit never changes it.
  - **Type** buttons (the active Activity Types); **When** = Today / Yesterday / Pick date, plus a time that
    defaults to now.
  - **Who was there**: chips for the context account's contacts only (Active, plus any already on the
    activity), shown once there is an account; "+ New contact" adds one to that account. *(Fixes the old
    drawer, which listed every contact before an account was chosen.)*
  - **Purpose** chips. The suggestion is the initiative sub-stage's **suggested activity purpose**
    (Administration > Sub-Stages, `sub_stages.activity_purpose_id`; seeded, e.g. Proposal Submission →
    Proposal Discussion). It is only a suggestion: any purpose, or none, may be chosen, and nothing checks
    the purpose against the stage.
  - **Subject** is filled in automatically from the type, the people present (else the account) and the
    purpose ("Call with Layla Nasser – Proposal Discussion") until the user edits it.
  - **Update the initiative's next step** (initiative context, new activities only): next step and
    follow-up date, sent as `initiative_update` with the activity and saved **in the same transaction**.
    Same rights and locks as Edit: the owner, their manager or sales leadership (`403` otherwise); not on
    closed (`422 INITIATIVE_CLOSED`) or discontinued records; account-level activities can't use it
    (`422`). Audited as `initiative.update` with the source activity's code. It is ticked by default only
    when the initiative has no next step; when it isn't allowed, the option is disabled with the reason.
  - **Follow-up task** (new activities only): template quick picks, title, assignee (with the usual-assignee
    suggestion) and due presets, sent as `follow_up_task` and created in the same transaction with the
    usual task rules and notification. The activity is then marked Follow-up Required. If any part fails,
    nothing is saved.

## Tasks

- Code `TSK-<year>-NNNN`; title, description, related account / initiative (initiative implies account), source
  activity, parent task, assignee (any active user, any function), assigner, due date, remarks, attachments.
- Lifecycle Not Started → In Progress → Completed (completion date stamped); Completed and Cancelled are final.
  The assignee progresses the task; the assigner, the creator, the assignee's manager or leadership edit, reassign
  and cancel. Status changes and reassignments (previous → new owner) are audited.
- **Overdue** = due date passed and not Completed / Cancelled; derived, highlighted, filterable.
- *Decision A6:* Priority and Department (pre-V1 fields not in the DOCX) were removed.
- Administrators may delete a task created by mistake; otherwise cancel it.
- **Closing note** (*decision 2026-11-04*, `tasks.closing_note`): sent with the move to **Completed** (the
  outcome, optional) or **Cancelled** (the reason, **required**: `422 REASON_REQUIRED`). It is recorded only
  with that move (sending one otherwise is a `422`), can't be changed afterwards, and is audited. Ticking a
  task complete in a list needs no outcome.
- **Task drawer** (*decision 2026-11-04*, design `sales-activities-tasks/TaskForm`): one drawer
  (`components/tasks/task-form-drawer.tsx`) that every page opens with its context set (initiative, account
  or source activity), shown as a chip with **Change** (not for follow-ups of an activity).
  - **Title templates**: quick picks from the Administrator's **Task templates** list (`TASK_TEMPLATE`;
    seeded: Prepare commercial proposal, Credit check, Contract redlines, Solution architecture review, Send
    meeting minutes, Update BoQ, Arrange reference call). Any title may still be typed.
  - **Usual assignee** (`GET /tasks/usual-assignee?title=`): the active person who most often got a task with
    the same title (case and outer spaces ignored) in the last **180 days**, at least **twice**; a tie goes to
    the most recent. Cancelled tasks don't count. It is counted over every task, not the caller's scope,
    because it is a team habit and only a name and count are returned. It is shown as "Usually <name> ·
    Assign" and never applied by itself.
  - **Due presets**: Tomorrow / In 3 days / Next week (the coming Monday) / Pick a date. The default is
    tomorrow.
  - **Edit mode**: status as segmented buttons (Cancelled only for those who may cancel), plus the closing note
    when moving to Completed / Cancelled.
- **Details** (*decision 2026-11-04, review T5*): Description and Remarks merge into one optional **Details**
  field (`tasks.description`). The migration appends existing remarks to the description, then drops
  `tasks.remarks`. The assignee may edit Details while progressing the task. Details stays editable on a
  Completed or Cancelled task, as Remarks was; nothing else does (`422 TASK_CLOSED`).
- **Default view on Tasks** (*decision 2026-11-04, review T1*):
  - Sales Manager, Sales Head and Administrator open on **Team overdue**, or on **My open tasks** when that is
    empty.
  - Everyone else opens on **My open tasks**, or on **All my tasks** when that is empty.
  - The view the user last chose is remembered on their browser and wins over the default.
  - "All my tasks" is My open tasks with Completed and cancelled shown. A short note says why a fallback view
    was chosen.
- **Tasks page** (*decision 2026-11-04, review T2-T4, design `sales-activities-tasks/Tasks`*):
  - **View tiles are the view switch** (no separate chips). Counts come from `GET /tasks/summary`, open tasks
    only, within the caller's task visibility: *My open tasks* (`view=mine`), *Assigned by me* (`given`: open
    tasks the caller gave **someone else**), *Team overdue* (`team_overdue`; the tile names the oldest in days),
    *Due this week* (`week`: today to Sunday), *All open* (`all`). Older view values in links (`mine_open`,
    `assigned`, `overdue`, `open`, `done`) are mapped onto these.
  - **Groups**: Overdue / Today / Later (Later this week on Due this week), then **Completed and cancelled**,
    hidden by default and shown with "Show completed and cancelled" (`closed=1`). Header counts come from
    `GET /tasks/groups` for the same filters. Rows are paged on the server (`state=open` by due date, most
    overdue first; `state=closed` most recently closed first) with "Show more".
  - **Days overdue** comes from the server (`days_overdue`, whole days past the due date).
  - **Tick-box** completes a task in one click (no outcome, no confirmation). It is disabled, with the reason,
    for closed tasks and for anyone who can't progress the task.
  - **Quick-add row**: title, due (Tomorrow / In 3 days / Next week / Pick a date), assignee (the caller unless
    changed). Related records and details are added in the drawer.
  - **Related records are links**: the initiative (else the account), the source activity (found on Activities
    by its code) and the parent task.
  - Filters: search, assignee.

## Customer Order Register

- Code `ORD-<year>-NNNN`. Draft (auto on Closed Won, populated from the initiative: account, initiative,
  salesperson, currency, estimated value) → Open (confirm: needs Order Date and Customer PO / Contract Reference)
  → Completed (actual completion date). Draft or Open may be cancelled; cancelling an Open order needs a reason.
- *Decision A17:* **Current** orders are created only against a Closed Won initiative (several per initiative).
  **Historical** orders (account required, initiative optional, any non-cancelled status) are registered by
  Administrators, Sales Heads and Finance (*Decision A7*).
- Order value is independent of the initiative's (booking) value; editing an order never changes the initiative.
- **Variance reason** (*decision 2026-11-04, review O1*, `customer_orders.variance_reason`). For a current order:
  - The comparison is the **total of the initiative's non-cancelled current orders** (this one included)
    against the won value, with **no tolerance**. Both are in the initiative's currency, or in USD at the
    configured rates when the currencies differ.
  - A reason is required (`422 VARIANCE_REASON_REQUIRED`) on **Confirm**, and when an Open order's value is
    edited, whenever that leaves the total different from the won value. Phased orders that end up matching the
    won value don't need one.
  - Historical orders are exempt. The register shows a "vs won value" column. The reason is audited with the
    change.
- **Order date** (*decision 2026-11-04, review O2*): can't be in the future (`422 ORDER_DATE_IN_FUTURE`).
- **Drafts waiting for a PO** (*decision 2026-11-04, review O4*): shown with **days waiting** = today − the
  initiative's Actual Close Date. No reminder notification.
- **Manual order creation** (*review O3 / item 32, approved 2026-11-04 on the Orders screen*): on `/orders`,
  **"Register historical order"** in the header is the only manual create path (Administrator, Sales Head,
  Finance; disabled with the reason for others). Current orders come from Closed Won. The API and the other
  entry points (the initiative's "Create customer order", the account's Orders tab) are unchanged, because
  phased orders (several per Closed Won initiative, Decision A17) still need them.
- **Orders register** (`/orders`, *review items 29-35, `design-ideas/customers/Orders.dc.html`*):
  - **Drafts strip**: "N won deals are waiting for a customer PO" and the USD not yet counted in customer value,
    one card per draft (oldest first, up to 6; "Show all" opens the Draft tab) with the days waiting since won
    (red above 30) and "Confirm PO ›" opening the order. It ignores search and period.
  - **Status tabs** All current / Draft / Open / Completed / Cancelled with counts; search (order, PO, account)
    and Order date. Columns: Order, Account · Initiative, **Owner** (responsible salesperson), PO ("Waiting for
    PO" for a Draft), Order date, Order value (+ USD), **vs won value** (%, "Same", "—"), Status. A date after
    today is flagged "In the future" (the API refuses new ones; this shows older rows).
  - **Totals row** under the table: the number of orders and their USD total for the selected tab; Cancelled
    orders count only in their own tab. All figures come from `GET /orders/summary` (server-side, every order the
    caller may see: `counts`, `count`, `total_usd`, `historical_*`, `drafts_*`).
  - **Historical orders** sit in a collapsible section (count and USD total in the header), loaded when opened.
  - **Order drawer** (`OrderConfirm.dc.html`): Draft → Open → Completed progress (a Cancelled order shows a
    note); Won value / Order value / Difference tiles (the difference is the total of the initiative's orders
    against the won value, the same rule as the API); PO reference, Order date, Order value + currency, Expected
    completion; the variance reason as a list (Discount agreed at PO, Scope changed, Tax or currency difference,
    Phased order, Other + text) shown only while the total differs. One main action: **Confirm order** (Draft) or
    **Mark completed** (Open), disabled until the PO, the order date and any variance reason are set, with the
    missing items named beside it. **Save draft** keeps partial entries; **Cancel order…** is a red text button
    behind a confirmation (an Open order also asks for the reason). No schema change: the reason is stored as
    text in the existing `customer_orders.variance_reason`.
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
  achievement − target. A booking counts towards every dimension's target it matches; targets of different
  dimensions are never added together (dashboards roll up *within* a hierarchy, see Target roll-up below).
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
    close in it** against the quarter's target (Target roll-up below), the gap, and **coverage** = open value
    expected in the quarter ÷ (target − won). The spec's weighted Quarterly Forecast is shown beside it.
  - The stage chart lists each open Opportunity sub-stage with its **real funnel code** (L3 → L1; L0 = Closed Won,
    which is in the forecast card). The design mock-up's "L0 Prospect … L4 Negotiation" labels are not used.
  - KPI tiles: open pipeline, weighted, average deal, **open over 90 days** (days since the record was created,
    *decision 2026-11-04*; list filter `long_open`). Selecting a tile narrows the opportunity list; the open-over-90
    tile, the list and the Sales Initiative list drill (`long_open=true`) show the same records.
  - The *close quarter* filter keeps only records expected to close in that quarter (KPIs, stages, teams, ageing,
    attention, list); the per-quarter chart always shows the whole FY. The team breakdown ignores the team filter so
    users can switch teams.
  - **Needs attention** (*decision 2026-11-04*, `services/initiatives.attention_flags`): an open record, not on
    hold, with **no next step**, an **expected close date in the past**, **more than 30 days in its current stage**
    or **open more than 90 days**. Each flagged record carries its reasons (shown as pills). The Sales Initiative
    list's "Need attention" filter and flag use the same rule. The handoff's "lead flagged Unqualified" signal
    does not apply: Unqualified is a terminal disposition (Decision A4), so such a record is never open.
  - Selecting a stage, ageing bucket or "needs attention" narrows the opportunity list on the dashboard (paged and
    sorted server-side by value, close date or days in stage); the list links to the Sales Initiative list.
- **Target roll-up** (*decision 2026-11-04, replaces "applicable target only, N/A otherwise"*; both dashboards,
  `services/analytics.resolve_target`): the Sales Target is the target defined for exactly the filter
  combination; otherwise the targets **underneath** it are summed:
  - salesperson → their own target; **team** → the salesperson targets of its members (still no team targets;
    a person in two teams counts in each team's row);
  - region → its target; **geography** → its target, else the sum of its regions' targets;
  - one classification value → its target;
  - **no filter**: Administrator / Sales Head → company = sum of geography targets, else of region targets, else
    of salesperson targets; other roles → the salesperson targets of the people in their view (themselves, plus a
    manager's team members).
  - With several filters the most specific person filter wins (salesperson, then team), then region, geography,
    classification; the other filters then narrow the bookings only, and the page says so.
  - The basis is chosen once per FY (first candidate with any target in the FY), so the quarters, the period
    total and the pace always use the same targets. A quarter without a value in that basis has target 0.
  - Only when nothing exists for the selection or anything under it does the page show "No target set" (with a
    link to Sales Targets) instead of a target, achievement % and variance.
- **Sales Performance dashboard** (*decision 2026-11-03, redesign*; target per Target roll-up above).
  - *Pace* (*decision 2026-11-04*): expected by today = Σ each quarter's target × the share of that quarter
    elapsed (FY April–March), so an uneven quarterly plan sets the pace; "needed" = target − booked. The pace
    marker is hidden before the period starts and after it ends ("Period closed", "Target met" / "Missed by").
  - *Quarter status*: past quarters met / below target; the current quarter "so far"; future quarters not started.
  - *Same period last year* = Closed Won in the previous FY over the same number of days from the same quarter (or FY)
    start. *Win rate by value* = won value ÷ (won + lost value).
  - Attainment by team / salesperson lists every team or salesperson with a closure in the period or an own target;
    a team row's target rolls up its members' targets; a row is on pace when its attainment ≥ the page's pace
    (expected by today ÷ target). Selecting a row filters the page.
  - The closed-opportunity list (won and lost, newest first, paged server-side) narrows by outcome and loss reason.
- **Bookings** = Closed Won by Actual Close Date; Customer Order values are never added.
- **Performance KPIs**: booking achievement, Sales Target (Target roll-up above), achievement %, variance, won,
  lost, win rate (N/A without closures), average deal size (N/A without wins). Per-salesperson rows use the
  salesperson's own target; per-team rows the team roll-up. Reports keep the exact single-dimension targets.
- Both dashboards share the filters (FY, quarter, salesperson, team, geography, region, any classification) and
  every figure drills into the filtered Sales Initiative list. 15 predefined reports (catalogue + viewer) reuse
  the same calculations and export to Excel; report rows link to the record.
- **Reports screens, laid out like the Sales Initiatives list** (*decision 2026-11-04, no design file*; Plan & report
  › Reports):
  - *Catalogue* (`/reports`): a card per report group (count; click to narrow, "All reports" first), a search line,
    and the reports in one bordered list under group headings, each with its description, the report-specific
    filters it takes (Main Status, State, Classification) and a chevron. Search and grouping run in the browser
    (the catalogue is a short fixed list); both live in the URL (`search`, `group`).
  - *Viewer* (`/reports/[id]`): summary cards (clickable when they drill into the Sales Initiative list), the
    common dashboard filters, a toolbar with "Search in this report" and the report's own filters, a "N rows"
    line (with "of M" while searching, and the 5,000-row warning), and the rows in a bordered table with
    **sortable column headers** (ascending, descending, off; empty values always last). The API returns every row
    (up to 5,000), so result search and sorting run in the browser; no totals row, because some reports must
    never sum (targets).
  - *Viewer filters, details and formats* (*decision 2026-11-04*): one toolbar like the initiatives list: search,
    financial year, quarter, salesperson and sales team on the line; geography, region and every classification
    under **More filters (n)**; the report's own filters (Main Status, State, Classification) beside them; every
    active filter except the year as a removable chip with Reset. **Details** (header button) opens a panel with
    the report's group, description, period, currency, row count, filters applied, scope and a list of its
    columns with their types. **Export** is a menu: Excel (`.xlsx`, formatted, with title and period) or CSV
    (`.csv`, `?format=csv`: header row then data, UTF-8 with BOM, text cells starting `= + - @` are neutralised).
    PDF is not offered.

## Administration

Administrator-only: Sub-Stages (name, order, default probability, funnel code, mandatory-from flags, suggested
activity purpose, active); lists (loss reasons, activity types with the interaction flag, activity purposes, lead
sources, lead types, business categories, contribution roles, contact roles, account types, hold reasons, sales
item categories, revenue streams, task templates, contact departments; contact roles carry the key-role flag);
financial years and the current one; currencies and rates to USD; settings (company name, inactivity threshold,
account stale after (days), probability-override roles, planning roles). Users and roles on **Users**; teams,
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
