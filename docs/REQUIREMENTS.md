# Nexus CRM: requirements and business rules

B2B enterprise sales CRM for an IT services company. Converted from the interactive prototype in
`D:\BCT\projects\crm-proto` (React + localStorage, prompt in its `req.md`) into this framework. This file records
every rule the code enforces and every decision taken where the prototype was silent or did not fit a
multi-user, server-backed product. Update it in the same change as the rule.

V1 answers two questions: **What is our sales pipeline?** and **How are we performing against our targets?**

## Roles

| Code | Label | Can do |
|---|---|---|
| `ADMIN` | Administrator | Everything; the only role that changes configuration, the sales organization and users; deletes records |
| `SALES_HEAD` | Sales Head | Sees all data; plans any target; assigns records to anyone |
| `SALES_MANAGER` | Sales Manager | Sees their team's records; plans for their units / team; assigns within the team |
| `SALESPERSON` | Salesperson | Owns leads, interests, accounts and opportunities |
| `PRESALES`, `DELIVERY`, `FINANCE`, `LEGAL` | (same) | Contribute to opportunities; work on assigned tasks; log activities |

Labels live in `backend/app/core/labels.py` and `frontend/src/lib/role-labels.ts`. "Selling roles" (may create
leads, interests, accounts, contacts, opportunities) = Administrator, Sales Head, Sales Manager, Salesperson.

## Visibility (row-level scope)

*Decision: the prototype showed every record to every user. The framework requires row scope, so:*

- **Administrator, Sales Head**: everything.
- **Sales Manager**: records owned by their **team** = everyone who is a member or manager of a unit they manage,
  sub-units included; plus opportunities **assigned** to those units; plus their own.
- **Everyone else**: what they own; opportunities where they are a **contributor** (read-only for them).
- **Accounts, contacts, org units, targets, configuration**: shared reference data, readable by every signed-in
  user. Account and contact attachments are shared too.
- **Activities**: visible if the caller logged it, or can see its context record (account activities are visible to all).
- **Tasks**: assignee or creator (a Sales Manager also sees their team's).
- Out-of-scope ids return **404**, never 403.
- **Analytics, dashboard, pipeline and reports** are computed over the caller's scope. **Target achievement** is
  computed over *all* opportunities: a target is a management figure and everyone who reads a target sees the same
  number. (A salesperson drilling from a company target therefore sees only their own deals in the list.)

## Sales organization

- Unlimited-depth tree of units (name, unique code, parent, description, active). Level names are labels only (Settings).
- A user may be a **member** of several units; a unit has **managers** and **members**.
- **Membership never restricts selling**: any owner may book a deal to any unit, in any geography / dimension.
- Units are deactivated, never deleted; a unit cannot be deactivated while it has active children; no cycles.
- Two views: hierarchy tree (with unit panel) and per-user assignments.

## Business dimensions

- Admin-defined dimensions (initially Geography, Region, Vertical, Service Line, Pillar) with ordered values;
  each dimension and value can be renamed, reordered and (de)activated; a dimension can be mandatory on opportunities.
- New dimensions appear automatically in opportunity forms, every filter bar, target planning and reports.
- Single-select per dimension. Values are stored relationally (`opportunity_dimension_values`,
  `target_dimension_values`) so filters run in SQL.
- An inactive value cannot be newly chosen, but records that already have it keep it.

## Opportunities

- Fields: code (`OPP-<year>-NNNN`), name, account, primary owner, assigned org unit, value + currency, expected
  close date, stage, win probability, dimensions, contributors (person + role), description, remarks, attachments,
  originating lead / sales interest.
- One configurable pipeline. Stages have a default probability, colour and type (open / won / lost). New
  opportunities start in an **active open** stage. Admins add open stages (inserted before Closed Won) and reorder
  them; Closed Won / Closed Lost are fixed and cannot be deactivated.
- **Probability** defaults to the stage's; overriding it requires a role listed in Settings (default Administrator,
  Sales Head, Sales Manager) **and** a justification. Any stage change resets it to the new stage's default.
- **Expected close date** is optional until the configured stage (default Proposal), mandatory from there on.
- **Stage changes** go through one dialog / endpoint and always write history (from, to, business-effective date,
  recorded time, probability, note, who). The effective date may be back-dated but not in the future and not
  before the previous change (or creation). Closed Lost needs a loss reason.
- **Closed Won / Closed Lost cannot be reopened.** Closed deals lock commercial fields and dimensions; only
  description, remarks, contributors and attachments remain editable (`422 OPPORTUNITY_CLOSED`).
- Editing: owner, oversight, or a Sales Manager whose team/unit the deal belongs to. Contributors are read-only.
  Reassigning the owner needs Sales Manager / Sales Head / Administrator and notifies the new owner.
- Closed Won notifies the owner, the unit's managers and every Sales Head.
- List: server-side search (code, name, account, owner), filters (owner, org unit incl. sub-units, stage,
  status, period, close quarter, account, any dimension), sort, paging, CSV export of the filtered set. Board view
  (Kanban) with drag-and-drop through the stage dialog; it shows the 200 largest deals of the current filter.
- No approval workflow, no minimum stage duration (V1).

## Pipeline and bookings

- This is a **bookings forecast**, not revenue recognition.
- Open deals are bucketed by **expected close date**, Closed Won by **actual closure date** (the effective date of
  the Closed Won change). Open deals without a close date fall outside any period filter and appear as "No close date".
- Weighted pipeline = value (in base currency) × probability / 100.
- Currencies convert with static rates from configuration (`rate_to_base`); figures display in the base currency
  (default INR, shown as ₹ Cr / L).
- Every figure on Home, Sales Pipeline, Planning and Reports drills into the filtered opportunity list.

## Sales Business Planning (targets)

- Annual target + four quarterly allocations (fiscal quarters = consecutive 3-month periods from the FY start).
  Allocations must add up to the annual amount (`422 TARGET_ALLOCATION_MISMATCH`). Form amounts are entered in
  crore for INR, millions otherwise.
- Scope: any combination of org unit (optionally including sub-units), salesperson and dimension values; none =
  entire company. Targets may overlap and are never summed.
- Status Draft / Published; only published targets appear on the dashboard. No approval workflow.
- Achievement: Closed Won value whose closure date is in the quarter / FY and that matches **every** scope element
  (org unit = the deal's assigned unit, not the owner's membership; salesperson = primary owner). Also open and
  weighted pipeline in the FY, remaining, % achieved, coverage (open ÷ remaining).
- Who may plan: roles in Settings (default Administrator, Sales Head, Sales Manager). A Sales Manager only for units
  they manage (incl. sub-units) or, for person targets, their team members. Everyone may read targets.

## Leads and sales interests

- **Lead**: name, company, designation, contact details, source (configurable), owner, status New / Contacted /
  Qualified / Unqualified / Converted, notes, remarks, attachments.
  Only a **Qualified** lead can be converted: create a new account (industry + geography required) or link an
  existing one, optionally create a contact, then optionally open a pre-filled opportunity form (which records the
  lead). Converted is reached only through conversion and is permanent; converted leads cannot be deleted.
- **Sales interest**: title, account, owner, description, status Exploring / Active / Converted / On Hold / Dropped,
  remarks, attachments, history. **Never pipeline.** One interest links to many opportunities (same account);
  link / unlink / status changes are recorded in its history; the first link moves Exploring to Active.

## Accounts and contacts

- Account: name, industry, geography, owner, email, phone, city, remarks, attachments. Contact: name, account,
  designation, email, phone, remarks, attachments.
- Account page: details, its opportunities, contacts, interests, tasks, attachments and a **consolidated
  read-only activity timeline** (activities on the account, its opportunities, its interests and leads converted
  into it; nothing is copied).
- Deleting an account / contact is Administrator-only and refused while anything references it.

## Activities and tasks

- Activity: type and purpose (both configurable lists), subject, date/time, exactly one primary context (lead,
  opportunity, account or sales interest), notes, remarks, attachments. Every record page shows its history.
- The creator may edit or delete an activity for **7 days** after logging it; afterwards it is read-only
  (`422 ACTIVITY_LOCKED`). Administrators may always.
- Task: title, description, assignee (any active user), department (Sales, Presales, Delivery, Finance, Legal,
  Other), due date, priority, status Not Started / In Progress / Completed / Cancelled, optional context.
  **Overdue** is derived (open and past due), never stored. Only the creator or oversight deletes a task.
- In-app notifications only: task assignment, daily scan for tasks due tomorrow / overdue, daily scan for open
  deals past their expected close date, opportunity / lead assignment, lead conversion, Closed Won.
  No escalations or approvals.

## Administration

Administrator-only screens: business dimensions and values; opportunity stages and default probabilities; activity
types and purposes, loss reasons, lead sources, contributor roles; financial years (and the current one);
currencies and rates; application settings (company name, base currency, close-date stage, probability-override
roles, planning roles, org level names). Users and roles are on the existing **Users** screen; the sales
organization on **Sales Organization**.

## Not carried over from the prototype

- Demo-only features: the user switcher, "Reset demo data", the guided demo tour and the Ctrl-K command palette.
  Sign-in is real (framework auth); demo data comes from `python -m scripts.seed_sqlite_dev`.
- Attachments were name + size only in the prototype; here they are real files (framework attachments).
