# CRMpulse V1: requirements and business rules

Source of truth: `docs/CRM_V1_Module_Functional_Requirements.docx` (the DOCX). This file records every rule the
code enforces and every decision taken where the DOCX was silent (marked *Decision*; the full list with the
product owner's answers is in [V1-GAP-ANALYSIS.md](V1-GAP-ANALYSIS.md) §6). Update it in the same change as the rule.

V1 answers: **What is our sales pipeline?**, **What are we doing with customers?** and **How are we performing
against our quarterly targets?**

## Roles

*Decision 2026-11-28 (docs/user-access-data-visibility.md):* roles are **configuration** and decide **functional
access only**: the menu entries, screens and actions a user has. Which records a user sees is decided separately
(see Visibility). The Administrator creates and edits roles in **Role Management**, ticking permissions per screen
(catalog: `backend/app/core/permissions.py`; stored in `role_permissions`). The backend checks a permission on every
request (`deps.require_permission`, `Scope.can`); the menu and buttons follow the same permissions sent with the
session. A role administrator cannot remove Role Management from their own role or deactivate it.

The eight seeded roles keep today's functional access (`DEFAULT_ROLE_PERMISSIONS`):

| Code | Seeded label | Functional access |
|---|---|---|
| `ADMIN` | Administrator | Every permission (configuration, users, roles, access administration, deletes) |
| `SALES_HEAD` | Country head | Selling, reassigning, account approval, any target, all customer orders, edit any account |
| `SALES_MANAGER` | Sales Heads | Selling, reassigning, account approval, targets of their reportees, orders |
| `SALESPERSON` | Sales Manager | Selling (accounts, contacts, leads, opportunities); their own orders |
| `PRESALES`, `DELIVERY`, `LEGAL` | (same) | Read leads / opportunities they can see; activities, tasks, contacts |
| `FINANCE` | Finance | As above, plus dashboards, reports and all customer orders |

Role names come from `roles.name` (editable); `core/labels.py` only seeds them.

*Inactive users (decision 2026-11-23):* every people picker, list filters included, offers **active users only**.
An inactive user still shows wherever they are recorded (owner, assignee, history, the Users screen with an
"Inactive" badge), and a filter already set to them (e.g. from a link) still shows their name. Records keep an
inactive owner until someone reassigns them; only a new assignment must be to an active user.

### Menu by role (*decision 2026-11-11*, new-UI redesign; permissions since 2026-11-28)

The sidebar (`frontend/src/lib/menu-config.ts`) shows an entry when the user's role has that screen's `.view`
permission. Hiding an entry is a courtesy; the backend guards and row-level scope stay the real authorization
(targets and sales structure remain readable through the API as shared reference data). The seeded roles' menus
match the table below.

| Menu | Admin | Sales Head | Sales Manager | Salesperson | Presales / Delivery / Legal | Finance |
|---|---|---|---|---|---|---|
| Sales Analysis (Sales Pipeline, Sales Performance), Revenue Analysis (Revenue Pipeline, Revenue Performance; *2026-12-11*), Reports | Yes | Yes | Yes | Yes | No | Yes |
| Sales Insights (`analysis.view`) and Lead Insights (`lead_analysis.view`) (*2026-12-11*; every role, over its own visibility) | Yes | Yes | Yes | Yes | Yes | Yes |
| Ask CRMpulse (`assistant.ask`; *2026-12-12*; shown only while the assistant is switched on, see "Ask CRMpulse" below) | Yes | Yes | Yes | Yes | No | No |
| Leads, Opportunities, Activities, Tasks | Yes | Yes | Yes | Yes | Yes | Yes |
| Accounts, Contacts | Yes | Yes | Yes | Yes | Yes (read) | Yes (read) |
| Customer Orders | Yes | Yes | Yes | Yes (their own) | No | Yes |
| Sales Targets | Yes | Yes | Yes | No | No | No |
| Sales Structure | Yes | Yes (read) | No | No | No | No |
| Administration (configuration, users, roles, sales organizations, corporate teams, profiles) | Yes | No | No | No | No | No |

Notifications stay on the header bell for everyone. After sign-in a user lands on the app home when their menu has
it, else on their first menu entry.

*Built 2026-11-16:* a **Home** landing page (`/home`, permission `home.view`); see "Home page" below. Its layout follows
the user's place in the reporting hierarchy: whole organization (Sales Head or an all-data grant), manager (has
reportees) or own work.

## Visibility (row-level scope)

*Decision 2026-11-28 (docs/user-access-data-visibility.md; replaces decision A2).* A user's access to a record needs
both the role permission **and** visibility of the record. No role sees everything by itself: an Administrator
without a grant administers the application without sales data.

- **User types.** *Sales Users* belong to one **Sales Organization** and (except its Sales Head) report to one
  manager in it. *Corporate Users* have no organization or manager; they get visibility only from **Corporate
  Teams**. A user not yet classified sees only records they own. Users are placed in, moved within and removed from
  an organization's hierarchy (with their Data Visibility Profile) on the Sales Organization screen or in User
  Management; a removed user becomes unclassified. The Sales Head and users with reportees can't be removed.
- **Sales Users** see records owned by themselves and by all their direct and indirect reportees, never their
  managers', peers' or other branches'. Records in their own branch are editable (with the role permission).
- **Data Visibility Profiles** add read-only visibility of records carrying selected Service Offerings / Products
  ("What We Sell" values: an opportunity line's offering or product, a lead's or opportunity's header values) or of
  all sales data, or all values of a classification ("All products" / "All service offerings", values added later
  included). A profile assigned to a Sales User applies to them **and every manager above them**, within their
  Sales Organization; never to their reportees or peers.
- **Full sales access** is a role permission: `lead.edit_all` / `opportunity.edit_all` see and edit every lead /
  opportunity whatever the owner (`opportunity.edit_all` also gives company-level dashboard figures). The
  Administrator role has both by default (decision 2026-11-29).
- **Corporate Teams** carry a profile; every active member gets it, combined across teams, in any organization.
  Corporate visibility is read-only.
- Sales Teams, geography / region Heads and opportunity contributors no longer grant visibility (retired).
- **Accounts, contacts, sales structure, targets, configuration**: shared reference data, readable by everyone; the
  leads and opportunities shown on an account or contact follow the rules above. An account is edited by its
  owner's reporting branch or a role with `account.edit_all`.
- **Activities** (interim, until their own visibility phase): account-level activities are visible to everyone;
  lead / opportunity activities follow that record; plus the caller's branch's and anything the caller logged.
  **Tasks** (interim): assignee, assigner or creator in the caller's branch. **Orders**: `order.view_all` sees all;
  others see orders of opportunities they can see or where someone in their branch is the salesperson.
- Effective visibility is flattened into `access_visible_owners`, `access_value_grants`,
  `access_classification_grants` and `access_all_data`,
  rebuilt in the same transaction as every change to users, organizations, profiles or teams (removal is immediate).
- Out-of-scope ids return **404**, never 403. A record reachable through several rules is returned once.
- Dashboards and reports are computed over the caller's visibility. **Target achievement** is computed over all
  opportunities (a target is a management figure everyone reads the same way).

## Currency

*Decision A1 (confirmed):* every dashboard, report, target comparison and Customer Value figure is in **USD**.
Leads, opportunities and orders keep their own currency; each currency has a **rate to USD** (1 unit = rate USD)
maintained by an Administrator. USD itself is fixed at rate 1 and cannot be deactivated.

**Stored USD** (*decision 2026-12-08*; `services/usd.py`):
- Leads, opportunities, lines, revenue rows and orders **store** their USD value. Lists, board, funnel, dashboards,
  reports, Home, accounts and exports read it; nothing converts at read time.
- A lead, opportunity or order stores the **rate** it was created with, shown read-only. An Administrator's rate
  change applies to **new records only**. A split, follow-on, carry-over, Convert and the Closed Won draft order keep
  the source's rate.
- A USD value is calculated (value × the record's rate) and can be **overwritten** by the user on opportunity lines,
  leads and the Convert dialog. It stays while the value is unchanged and is recalculated when the value changes.
- The opportunity header cannot be typed: value and USD are the **sums of the lines**. A migrated header that differs
  from its lines stays until the lines are changed.
- Revenue rows get their USD in proportion to their line ; the system rows share what is
  left of the header USD.
- A USD record has one value column and no rate field.
- **Targets are entered in USD only.**

## Account Management

- Fields per the DOCX: name, owner, Account Type (list), parent account (no cycles), HQ, geography, region (must
  belong to the geography), vertical (VERTICAL classification value), phone, website, account currency, billing
  address, description, Strategic flag, attachments. Codes `ACC-<year>-NNNN`.
- **Who approves: the region's account approvers** (*user decision 2026-12-11, replaces approval by role*): each
  region names one or more **account approvers** (Administration > Sales Structure > Regions; any active user, not a
  role; table `region_account_approvers`; changes audited as `region.approvers`). They hold every power that used to
  be the assigning roles': Approve / Send back, Make inactive / Reactivate, Owner and Strategic flag (on create and
  edit, and ownership transfer), and the identity fields of an approved account, **for the accounts of their region
  only** (the region the account is in now). They may also edit their region's accounts like the owner's branch.
  - **Region required:** an account is sent for approval only with a region (`422 REGION_REQUIRED`).
  - **No approver:** a region with no approver (and an account with no region) falls back to the holders of
    `account.approve`, now meaning only that: Administrator (`db/add_region_account_approvers.sql` takes it from the
    other roles). With approvers named, Administrator does not approve that region's accounts.
  - **The approver's own account:** an approver who created an account in their region approves it **directly**
    (Fresh / Sent Back -> Approved, no Send for approval and no notification to themselves). Someone else's account
    must still be sent first.
  - Approval requests notify the region's approvers (the fallback approvers when none), no longer the owner's managers.
  Where the bullets below say "assigning role", read "account approver of the account's region".
- **Account Status and approval workflow** (*decision 2026-11-24, replaces approval by Change status*):
  - New accounts are **Fresh**: the creator is still preparing them, and approvers don't see them as "to approve".
  - **Send for approval** (anyone who can edit the account: the owner, their manager, sales leadership):
    Fresh / Sent Back -> **Pending Approval** (`POST /accounts/{id}/submit`). Sales Managers and the Sales Head are
    notified (one notification per submission). While pending, only an assigning role can edit the account
    (`422 ACCOUNT_LOCKED` for others).
  - **Approve** / **Send back** (any assigning role: Sales Manager, Sales Head, Administrator), only on a Pending
    Approval account (`422 ACCOUNT_STATUS_INVALID` otherwise): Approve -> **Approved** (remark optional); Send back
    -> **Sent Back** with a required remark (`422 REMARKS_REQUIRED`), stored as `review_remarks` and shown to the
    creator, who changes the account and sends it again. The creator and owner are notified of either decision.
    There is no final "Reject": Send back is the reject.
  - **Make inactive** / **Reactivate** (assigning roles, on the account page's bottom action bar; decision
    2026-11-24, replaces Change status in the ⋯ menu) switch Approved <-> Inactive, with an optional reason
    (`POST /accounts/{id}/status`, which refuses any other change).
  - Every step is audited (`account.submit`, `account.approve`, `account.send_back`, `account.status`) with its
    remark. On the read-only account page the steps are buttons on a bottom action bar: Send for approval for sales
    roles; Make inactive (or Reactivate on an Inactive account), Send back and Approve for assigning roles; each is
    disabled with the reason when the status doesn't allow it.
  Only **Approved** accounts are selectable in Sales Initiatives, Activities and
  other transactions (`422 ACCOUNT_NOT_APPROVED`). Inactive accounts stay readable; their initiatives cannot
  progress (`422 ACCOUNT_INACTIVE`) and no new contacts can be added.
- **Lifecycle Status** (derived, stored, never written by the API): Customer if any Closed Won opportunity or a
  verified historical customer date; else Opportunity if any open opportunity (on hold does not count); else Lead
  if any open lead (not converted / disqualified); else Prospect. Recalculated on lead / opportunity create,
  transition, hold, resume, disqualify, Convert, account change, deletion and when the verified date changes.
  Customer is permanent (closed opportunities cannot reopen or move).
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
- **Need attention** (*decision 2026-11-04, review A1; card, count and `attention` filter removed 2026-11-30, user
  decision: little use, and the count was the slowest query on the list*): shown only as per-row flags. An
  account needs attention when **any** of these holds:
  - it is **Pending Approval** (sent and waiting) or **Sent Back** (needs rework); a Fresh account doesn't count
    until its creator sends it;
  - it has a **Closed Won** initiative whose current orders are all still **Draft** (no Open or Completed order);
  - it is **Approved** and has had **no qualifying interaction** (else its creation date) for more than **N days**.
    N is a new Setting, "Account stale after (days)", default **60**.

  The same N drives the "67 days ago" highlight on the list and the detail page's Log activity nudge. It is
  separate from the 6-month Dormant threshold, which drives Engagement Status. Inactive accounts never need
  attention. Each account in the API carries its `attention_reasons` and `days_since_interaction`.
- **List summary** (*decision 2026-11-04, review A2*): group cards All, Customers, Prospects and Strategic
  (counts from the server, with the other filters applied), plus a totals row of open pipeline and
  Customer Value (USD) for exactly the filtered list.
- **List sorting**: click a column header (Account, Lifecycle, Owner, Open pipeline, Customer value, Last interaction)
  to sort the whole filtered list, not just the page; click again to reverse. Default is Account name A-Z; the two
  money columns start high-to-low. Empty values sort last. Kept in the URL (`sort`, `dir`) with the filters and
  done server-side (`GET /accounts?sort=&dir=`); the cards and totals ignore it.
  - *List rows (review items 1-6):* one Lifecycle pill; under it the Account Status only when it isn't Approved
    ("Fresh · not sent for approval", "Waiting for approval", "Sent back for rework", "Inactive"), else the
    Engagement Status. One flag per attention reason ("Waiting for approval", "Sent back for rework", "Won deal with a draft order · confirm the PO", "No interaction for N days"). Last interaction shows
    "N days ago" with the date below ("Never" when nothing is logged), highlighted when stale. A blank vertical
    reads "Vertical not set". Quick actions per row: Log activity (the shared activity drawer, account context)
    and New initiative; both are disabled with the reason for accounts that aren't Approved.
  - *Filters:* search, Owner and Geography on the row; Account Status, Lifecycle, Engagement and Region under
    "More filters"; every active filter (including the cards' Strategic) shows as a removable chip.
- **Who sets Strategic and approves accounts** (*review A5; changed 2026-12-11*): the account approvers of the
  account's region (see "Who approves" above), no longer the assigning roles.
- **Customer since (legacy)** (*decision 2026-11-24*): the verified historical customer date is **loaded by scripts**
  straight into the database for migrated customers. It is not accepted by the API (create / update ignore it) and
  not shown on screen; it still makes the account a Customer and is its "customer since" date.
- **Editing an approved account** (*decision 2026-11-24*): while Fresh or Sent Back the creator edits every field.
  Once Approved (or Inactive), name, parent account, geography, region, account type and vertical are changed only
  by an assigning role (`403` otherwise; the edit page shows them locked with the reason): they are the identity the
  approver checked, and they drive visibility (Geography / Region Heads) and reporting. The owner keeps HQ, phone,
  website, billing address, currency and description. Owner and Strategic stay assigning-role only. While Pending
  Approval only an assigning role edits (`ACCOUNT_LOCKED`).
- **Region defaults** (*review A4*): **not approved**. Regions get no default currency or dialling code; the
  account form doesn't fill them in, and phone numbers aren't checked against the region.
- **Duplicate detection** before creation: similar normalized name (legal suffixes ignored), same website domain
  or same phone; the API returns `409 POSSIBLE_DUPLICATE` with the candidates and the user saves again with
  `ignore_duplicates` after reviewing.
  - *While typing (decision 2026-11-04, review item 13):* the add / edit drawer searches `GET /accounts/duplicates`
    on the debounced name (3+ characters; on edit only once the name changes) and lists similar accounts with
    lifecycle · owner · HQ, linking to them. The 409 check on save still applies (it also matches website / phone).
- **Add / edit page** (*decision 2026-11-04, review items 14-17, `design-ideas/customers/AccountForm.dc.html`;
  full page instead of a drawer since 2026-11-24, `/accounts/new` and `/accounts/[id]/edit`, laid out like the Sales
  Initiative New page*): numbered sections Organisation (name, account type as segmented buttons, vertical, parent), Location (geography, region
  filtered by geography and disabled until one is chosen, HQ, currency), Contact details, Ownership, and "Set by
  <assigning roles>" (Strategic; read-only for other roles, A5; wording from the role labels), then
  Notes & documents.
  The subtitle explains the approval path: new accounts start Fresh and an assigning role approves them. Currency
  and phone are entered by hand (A4 stays not approved).
- **Ownership transfer** needs an assigning role; previous owners stay in the audit history.
- **Deletion** (Administrator, API only: not offered on screen since 2026-11-24) is refused while initiatives, activities, orders, contacts, tasks or subsidiaries
  exist (`409 ACCOUNT_IN_USE`).
- **Account 360°**: details, derived figures and key dates, initiatives, contacts, consolidated activity timeline
  (account and its initiatives), tasks, orders, audit, attachments.
  - *Detail page (decision 2026-11-04, review items 7-11, `design-ideas/customers/AccountDetail.dc.html`):*
    - Header: one Lifecycle pill, a "Status · Engagement" pill, Strategic. Actions: Edit; a Log activity split
      button (configured activity types, plus Task); **New initiative** as the primary action; a ⋯ menu with
      Change history only (the audit trail, in a drawer; no Audit tab). Change status, Copy link and Delete were
      taken out of the menu (decision 2026-11-24): Make inactive / Reactivate are on the bottom action bar.
      Unavailable actions stay visible, disabled, with the reason.
    - Nudge banner (Approved accounts) when the interaction is stale (the list's Need attention rule) or a deal
      was won after the last interaction, naming the won initiative, with a Log activity button.
    - KPI tiles: Customer value, Open pipeline (open count, weighted), Open orders, Won in the current FY.
    - Tabs: Overview, Initiatives, Contacts, Activities, Tasks, Orders, Attachments. Initiatives, Activities and
      Orders are hidden until the account is approved (Fresh / Pending Approval / Sent Back can't have any;
      decision 2026-11-24); Tasks stay, since tasks don't need approval; Inactive accounts keep every tab.
      Overview (*decision 2026-11-24*) = the account's details as read-only cards mirroring the edit page's sections (Organisation, Location, Contact
      details, Ownership with engagement and last interaction, Set by <assigning roles>, Notes), then people (active
      contacts with their account-level role) and key-role coverage (each key Contact Role covered by an Active
      contact, else a "+ role" shortcut to Add contact). Initiatives and orders aren't previewed: they have their
      own tabs and their totals are in the summary strip.
    - Right column: a highlighted "Record something now" card (one button per activity type and Add task; logging
      needs an Approved account, tasks don't) and order value by financial year (bars; the current FY highlighted;
      first / last order date). The account details moved to Overview.

## Contact Management

- Exactly one account, fixed for life (a person who moves gets a new contact). Fields per the DOCX; code
  `CON-<year>-NNNN`. Business email unique when provided (`409 EMAIL_TAKEN`); same name in the account or same
  mobile triggers `409 POSSIBLE_DUPLICATE` until confirmed.
- **Contact Status** Active / Inactive, audited; reactivation allowed. Selectable in new transactions only when
  Active **and** the account is Approved. *(Decision 2026-11-24:)* changed only through
  `POST /contacts/{id}/status` `{status, remarks}` (the record's bottom bar: Mark inactive / Reactivate, optional
  reason kept in the history); PATCH no longer takes `status`. Contact Status (the person) and Account Status (their
  account) are always labelled as such on screen.
- **Who edits contacts** (*decision 2026-11-24*): whoever can edit the contact's account (its owner, their manager,
  sales leadership) creates, edits and changes the status of its contacts (`403` otherwise; `ContactRead.can_edit`
  drives the screens). Unlike the account's own details, contacts stay editable while the account waits for
  approval.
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
  *(Decision 2026-11-04, review item 22, supersedes "no warning":)* the contact form and the record's Overview
  show a non-blocking warning when the title points at another department (e.g. CFO or Chief Risk Officer under IT →
  Finance; Procurement titles → Procurement; CIO / CTO / CISO / Security → IT). The rules live in
  `components/accounts/contact-hints.ts` and match the department's label.
- **Email domain** (*decision 2026-11-04, review C2*): a non-blocking warning when the business email's domain
  differs from the account website's domain. Uniqueness (`409 EMAIL_TAKEN`) is unchanged.
- **Contacts register** (*decision 2026-11-04, review items 18-20, `design-ideas/customers/Contacts.dc.html`;
  reworked 2026-11-24 to match the Accounts search page*):
  - Filters, all on one row: search (name, code, email, designation **and account name**), **Account lifecycle**,
    **Account status**, **Account engagement** (the contact's account: `lifecycle_status`, `account_status`,
    `engagement_status` on `GET /contacts`), **Contact status**, Role (account-level). Opens on Account engagement
    = Active, the rest All; the four status filters always show as "Showing:" bubbles ("All" included), Role,
    search and the tile filters when set; Reset returns to the launch filters. The By account / List switch sits
    at the right end of the "Showing:" line.
  - **KPI tiles** (*decision 2026-11-24*, like the Accounts tiles, replacing the "no active decision maker"
    banner): All contacts, Key-role holders (`key_role=true`), No role yet (`no_role=true`) and No decision maker
    (`coverage_gap=true`, with "People at N accounts without one"). Counts from `GET /contacts/summary`, which
    applies every other filter but not the tiles' own.
  - **By account / List** switch (**By account is the default**, `?view=list` for the List: a table with Contact,
    Account (with the account's status when not Approved), Role, Email / phone, Contact status and an Edit quick
    action; rows fit the window). In By account each account row shows its **contact count** under the current
    filters (`account_group_count`, sent with `group_by_account`, true even when a page splits the account's
    people; "N on this page" then says how many are shown). The account row is tinted so it reads as the group's
    heading; each person has an Edit quick action, as in the List (decision 2026-11-24; no collapse). By account
    sends
    `group_by_account=true` so the page is ordered by account name, and each account header shows its **role
    coverage**: every key role is a ✓ chip when an Active contact holds it, else a dashed "Needs a …" chip.
    `ContactRead` carries `account_covered_roles` (labels held by Active contacts) and `account_has_key_contact`.
    A page boundary can split one account's people across two pages; By account pages 5 people at a time.
  - No preview panel (removed 2026-11-24): a row opens the contact record.
- **Contact record** (*decision 2026-11-24, like the account record*): header with Email / Call / Edit and a ⋯
  menu with Change history; tabs **Overview** (the form's sections read-only, with the data-quality notes),
  **Interactions**, **Sales initiatives**, **Attachments**, no side panel. Interactions and Sales initiatives are
  hidden while the account isn't approved (none can exist). Bottom bar: Contact status vs Account status, and Mark
  inactive / Reactivate.
- **Add / edit page** (*review items 23-28, `design-ideas/customers/ContactForm.dc.html`; full page since
  2026-11-24, `/contacts/new` and `/contacts/[id]/edit`, laid out like the account page; the drawer remains only
  for the quick-add inside the activity drawer*): Account first
  (pre-filled and locked when opened from an account, initiative or activity) with the people already there;
  Person (department chips + title warning); How to reach them (email checked for uniqueness as you type and
  against the account website's domain; blocks saving only when another contact owns the address); **role cards**
  with the role's description, a "Key" tag and "Already: …" for Active holders at that account; **Save & add
  another** (create only; keeps the account, clears the rest) beside "Add contact". After Add contact the new
  contact opens in edit mode. `/contacts/new?account=…&from=account` (the account record's Add contact) fixes the
  account and sends Back / Cancel to that account. Dialling code: because region defaults stay not approved (A4),
  the code shown before Mobile / Office phone is read from the **account's own phone number** (`+966 …`); an
  account without an international number shows no prefix and asks for the country code.
- **Initiatives on the contact page** (*decision 2026-11-04, review C3*): the initiatives the contact is linked to,
  limited to those the viewer may see (initiative scope).
- **Contact sentiment** (*review C4*): not approved (see Detail page > Contacts tab).
- Interaction history = activities that reference the contact; references survive later contact changes.
- Deletion (Administrator) refused once referenced by an initiative or activity.

## Sales Management: Leads and Opportunities

*Decision 2026-11-27 (user):* the unified Sales Initiative is split into two modules with their own tables,
services, endpoints and screens, **Leads** (`/leads`, `services/leads.py`) and **Opportunities**
(`/opportunities`, `services/opportunities.py`); rules both share live once in `services/sales_common.py`.
- **Prospect is folded into Leads**: the seeded Prospect sub-stages are the first Lead stages. `sub_stages.main_status`
  now only says which module a stage belongs to (`Lead` | `Opportunity`).
- **Codes**: `LD-<year>-NNNN` and `OP-<year>-NNNN`. Records migrated from Sales Initiatives got new codes and keep the
  old `SI-…` code as a searchable `legacy_code`; old `/initiatives/<id>` links redirect to the right module.
- **A Lead carries**: account, owner, team, geography / region, lead type / source, business category,
  classifications (SBU mandatory), contacts with roles, BANT, next step / follow-up, activities, tasks and
  attachments. **No line items** (decision 2026-11-27): its value is the **indicative** provisional value and **never
  counts in pipeline, forecast or bookings**. No probability, close date, hold or contributors.
- **Lead stages**: moved freely within the Lead sub-stages (forward or back, back-dating allowed, never in the
  future or before the previous change), each change in the lead's stage history.
- **A Lead ends** by **Convert** or **Disqualify** (Unqualified / Not Interested, with remarks). Both are terminal and
  read-only (`422 LEAD_CONVERTED` / `LEAD_DISQUALIFIED`); history is kept.
- **Convert** (`POST /leads/{id}/convert`) creates a **new, linked Opportunity** at a chosen open Opportunity
  sub-stage, pre-filled from the lead (account, owner, team, geography / region, lead type / source, business
  category, currency, BANT, description, next step, header classifications and contacts with roles) with **its
  first line** given in the Convert dialog: Product or Services, the Product / Service Offering and a value (default
  the lead's provisional value); its SBU defaults to the lead's SBU. The opportunity qualification rule applies
  (Need + a value, `422 QUALIFICATION_REQUIRED`), plus the chosen stage's
  mandatory fields. Lead and opportunity link both ways (`converted_opportunity_id`, `lead_id`); the lead's
  activities stay on the lead. An Opportunity never moves back to a Lead: a dead deal is closed as Closed Lost.
- **Lists**: Leads show Open / Converted / Disqualified / All cards; Opportunities show Open / On hold / Won / Lost /
  All. A **Lead funnel** (each Lead stage → Converted, conversion = converted ÷ (converted + disqualified)) and an
  **Opportunity funnel** (L3 → L2 → L1 → Won) replace the single funnel; reports have a Lead Register and an
  Opportunity Register instead of the Initiative Register.
- **Activities and tasks** have the context Account, Lead or Opportunity.
- **Salesforce data** (decision 2026-11-27): Closed Lost opportunities are imported as Closed Lost with the
  Salesforce loss reason; Hold opportunities are imported **on hold** at their last open stage with the Salesforce
  hold reason. The Salesforce loss / hold reasons were added to the Loss Reason and Hold Reason lists as they are
  (only typos fixed). Runbook: docs/SPLIT_LEADS_OPPORTUNITIES.md.

### Stage flows (*decision 2026-12-11*)
Leads and opportunities can follow different **stage flows**: named sets of open sub-stages (table `stage_flows`,
`sub_stages.flow_id`, `leads.flow_id`, `opportunities.flow_id`).
- Each Main Status has **one default flow**; the existing stages became the default **Standard** flow
  (`db/add_stage_flows.sql`). An open sub-stage belongs to exactly one flow; **Closed Won, Closed Won – Extension and
  Closed Lost belong to none and are shared by every opportunity flow**. A record or open stage with no flow reads as
  the default flow's.
- **Create**: the default flow is pre-selected; the salesperson may pick another active flow (`flow_id`); the starting
  stage must be in it (`422 STAGE_NOT_IN_FLOW`; an unknown or inactive flow is `422 FLOW_INVALID`).
- **Change flow any time while open**: Change stage takes an optional `flow_id`; the target stage must be in the new
  flow. The stage history row is not marked backward and its remarks start "Flow changed: A → B.". A closed lead or
  opportunity can't change flow.
- **Lead Convert** pre-selects the default opportunity flow; it can be changed. A Closed Won carry-over keeps the
  source opportunity's flow.
- Probability, funnel code, weighted value and the mandatory-from flags stay on the sub-stage; the mandatory-from
  flags count the stages of the record's own flow. Dashboards, targets and the board read the sub-stage, so they work
  across flows unchanged; the Pipeline stage view groups by funnel code (L3 / L2 / L1).
- **Administration → Sub-Stages** picks a flow, then lists its open stages plus the shared closing ones; add / edit
  flow in a drawer (name, description, active, make default). The default can't be deactivated; making another flow
  the default moves the mark. A flow must have an active sub-stage before it can become the default. New sub-stages go
  to the end of the selected flow; reordering is within one flow. Records on an inactive flow keep it.
- **Copy** (*decision 2026-12-11*): Add flow can copy another flow of the same Main Status
  (`copy_from_flow_id`): its active open sub-stages with their order and settings.
- **Delete a sub-stage** (*decision 2026-12-11*): from its grid row, after confirmation. Only an open sub-stage that
  no lead or opportunity is on or has been on (`409`; deactivate it instead). Closing sub-stages, and the default
  flow's last active sub-stage, can't be deleted (`422`). Audited as `sub_stage.delete`.
- Screens show the flow picker only once a second active flow exists, so a single-flow setup looks as before.

### Dropped lines and per-line outcome on Closed Won (decision 2026-12-02)

*Decision 2026-12-02 (user):* the lines of one opportunity rarely close together, so a line can be dropped and
Closed Won settles every line.
- **Drop a line** (open opportunities only; `opportunity.edit`, same lock rules as the lines): a line that did not
  materialise is marked **Dropped** with a mandatory reason (Loss Reason list) and optional remarks. `POST
  /opportunities/{id}/line-items/{line}/drop` and `/restore` (restore is possible while the opportunity is open).
  A dropped line stays visible (struck through, with why) but **never counts**: not in the Estimated Value (the sum of
  the **active** lines), SBU / offering roll-ups, line filters, bookings, targets, reports, data-visibility grants, or
  the Revenue / Sale Items totals. The last active line cannot be dropped (`422 LINE_LAST_ACTIVE`): to drop everything,
  close as Closed Lost. Editing the lines (Edit page / `PUT line-items`) never edits or deletes a dropped line.
- **Closed Won with several lines** asks what happened to each active line (`line_dispositions` on the transition):
  **Won** (default; booked), **Dropped** (reason required) or **Still in hunt**. At least one line must be Won
  (`422 LINE_DISPOSITION_INVALID`; otherwise close as Closed Lost). Lines still in hunt move, with their revenue rows
  and sale items, to a **new open opportunity** (`carry_over`: name, starting stage, default the stage the source was
  in) with the source's header, classifications, contributors and contacts. It is a Split origin: it shares the history
  recorded before the close and its own first row says it was carried over. All of it is one transaction, before the
  Draft order is created, so the **booking value and the Draft order are those of the Won lines only**.
  Dispositions apply only to Closed Won; with one line, or none to settle, the close works as before.
- Audit: `opportunity.line_drop`, `line_restore`; the transition records the disposition counts and the new record.
  Database: `db/add_opportunity_line_status.sql` (hand to the release owner).

### Opportunity line items: what is sold (decision 2026-11-27)

*Decision 2026-11-27 (user):* what is sold moves from the opportunity header to its **line items**, because one
opportunity often sells several things (Salesforce: 17,400 lines on 13,429 opportunities, 2,270 of them with 2+).
- **A line**: **SBU** (required), **Type** Product | Services, then the **Service Offering** (Services) or the
  **Product** (Product, a new Sales Classification), description, quantity × unit price or a line value, Revenue
  Stream (list, now with the Salesforce streams), ARR and remarks. The old line Category is retired (Type replaces
  it). Values of SBU / Service Offerings / Product are **line-level classifications**
  (`services/reference.LINE_CLASSIFICATIONS`): the opportunity header no longer has them (the API ignores them there),
  Vertical and any other classification stay on the header, and **Practice is retired** (inactive).
- **At least one line** from creation (`422 QUALIFICATION_REQUIRED`, `missing: ["line_items"]` for an empty list).
  The **Estimated Value is the sum of the lines**; there is no provisional value on an opportunity any more.
  Replacing the lines keeps a line (and its revenue schedule) sent with its `id`.
- *Superseded 2026-11-29:* the per-line revenue schedule became the opportunity's **Revenue tab** (below); quantity ×
  unit price, revenue stream, ARR and remarks are no longer entered on a line (Salesforce values are kept).
- **Split** moves whole lines, with their revenue rows and sale items; at least one active line moves and one stays.

### Opportunity line items, Sale Items and Revenue (decision 2026-11-29)

*Decision 2026-11-29 (user):*
- **A line** is **Type** (Product | Service; stored `Product` / `Services`), **SBU**, the **Service Offering** or
  **Product**, **Description** and **Value**. The **total of the lines is the Estimated Value**. Lines are a table
  with *Add* and *Edit* (a popup) on both the New page and the record's Line items tab.
  *Superseded 2026-12-01 (user):* there is **no Line items tab**. The record's Overview shows the lines read-only;
  they are added, edited and removed on the **Edit page** (same table and popup as New) and saved with Save changes,
  in the same transaction as the other fields (`PATCH /opportunities/{id}` with `line_items`, audited as a change).
  *Superseded 2026-12-17 (user):* on a saved record, Add / Edit line opens a **right drawer** that **saves the line at
  once** (the same `PATCH` with every line), with the revenue a new value moves shown below and saved with it; the
  page's Save no longer carries lines (see "Revenue planning", Confirmation). The New page keeps the popup.
  *Overview Lines card (user, 2026-12-17):* no card pencil; each line has its own Edit (the drawer above) beside Drop /
  Restore, and **Add Opportunity Line** is always shown (disabled with the reason when edits are locked). On a saved
  record the lines grid shows a **Revenue** column instead of Description: **Manual** when people scheduled the whole
  line (its hidden system row holds 0), else **System <amount>** with the row **highlighted** (part of the line's
  revenue is only scheduled by the system). The API gives each line's `system_total`.
- **New opportunity sections:** 1 Where is it today, 2 Account & ownership, **3 Value & forecast, 4 What are we
  selling**, 5 Next step, 6 Qualification (BANT), 7 Classification, geography & notes.
- **L3 (early identification: Opportunity Identification, Client Meeting / Scope Discussion, Solution
  Development):** only the essentials are required: name, Approved account, owner, stage and what is sold with a
  value (plus mandatory header classifications). The **Need is not required at L3** (it is from L2, and Convert
  still needs it: the lead's qualification rule); the Qualification (BANT) card is hidden unless something is
  recorded (a "record it now" link opens it); the probability stays the stage default (an override made earlier can
  still be reset). API: `services/opportunities.check_stage_requirements` (`require_need` for Convert).
- **Sale Items tab** (`GET/POST /opportunities/{id}/sale-items`, `PUT/DELETE …/sale-items/{row}`): what is
  actually delivered as per the order, **from L1 (Commit) onwards** (`422 SALE_ITEMS_NOT_YET` before): Opportunity
  line (**All** or a line), **Item type** (list *Sale item types*, `SALES_ITEM_CATEGORY`: Hardware, Software
  Licenses, Professional Services, Support, Subscriptions, Other), Quantity and Price (optional), **Value**
  (mandatory), Remarks. The total is compared with the estimated value (shown, not blocked).
- **Revenue tab** (`GET/POST /opportunities/{id}/revenue`, `PUT/DELETE …/revenue/{row}`): the revenue projection.
  Opportunity line (**required**, *decision 2026-12-16*: there are no "All" rows), **Milestone description**, **Milestone type** (the Revenue streams list),
  **Revenue date** (*decision 2026-12-16*, replacing the financial year and Quarter or Month; older rows keep the
  period-end date they were stored with), **Milestone amount**.
  **Status** is not entered: the stage sets it, **Confirmed** once Closed Won (L0 / L0-X), else **Projected**
  (L3, L2, L1; lost deals are left as they were). Migrated **Recognized** rows keep theirs. **Remarks** are kept but
  not shown for now. Labels only: the stored columns keep their names. Rows are listed by period. The tab lists and exports only
  what people entered, and shows the part of the value **not yet scheduled** (see "Revenue = value" below).
  - **One hidden system row per line** (*decision 2026-12-16*, replacing the single All row of 2026-12-03): every
    active line of an open or Closed Won opportunity has exactly **one** system row: type **System Generated** (a
    reserved Revenue streams value: it can't be picked on a row or a line, renamed or deactivated,
    `422 REVENUE_TYPE_RESERVED`), description "System generated revenue record", status **Projected**, **Quarter** of
    the expected close date (followed while open), at 0 when people's rows cover the line. **Reports and dashboards
    count it; record screens never show it** (Revenue tab, its Excel export, line schedule totals, the MCP record
    reader). It can't be edited or removed (`422 REVENUE_SYSTEM_ROW`). Together the system rows hold **the estimated
    value - the rows people entered**, shared over the lines by what each has left; when the value differs from the
    lines (some migrated deals) by line value, else onto the first line.
  - **Revenue = value** (*decision 2026-12-03*; all critical reports are built on revenue rows): the counted rows
    (rows of active lines) always add up to the estimated value on open and Closed Won opportunities. Closed Lost
    revenue is locked history. `services/opportunity_delivery.reconcile_revenue` / `balance_revenue`:
    - **A person adds, edits or deletes a row**: their rows stay as entered and the system rows take up the
      difference. Rows above the value (`422 REVENUE_EXCEEDS_VALUE`, "reduce another row first") or a line's own
      rows above the line's value (`422 REVENUE_EXCEEDS_LINE`) are refused.
    - **New line**: only the system rows change; no rows are added for people.
    - **A line's value changes** (*superseded 2026-12-17*, see "Revenue planning" below; was: up = only the system
      rows change, down = rows scaled down only once they no longer fit): its projected rows scale in proportion, up
      or down. **Recognized** rows are booked and never moved. A header value that goes down below people's rows
      (migrated deals) still scales them down to fit.
    - **Line deleted**: its rows are deleted with it. **Line dropped** (also on Closed Won): its rows stay as
      history but no longer count; restoring it counts them again (scaled down if they no longer fit).
    - **Closed Won**: the won value (Won lines only) is reconciled the same way; revenue can still be added after.
    - **Migrated data**: after deploying, run `python -m scripts.patch_line_system_revenue` (dry run; `--apply`). It
      moves each All-lines system row onto the lines with the same total, date and USD, so no report total moves. A
      migrated schedule that is short of its line value is left as it is until the opportunity is next changed, when
      its hidden rows take up the gap.
    - `scripts.reconcile_revenue` (dry run; `--apply`) lists every open / Closed Won opportunity whose revenue differs
      from its value and brings it back; it is not the migration patch.
  - **Revenue planning** (*decision 2026-12-17, user*; `services/revenue_planning.py`; the main Salesforce pain point):
    - **Split revenue** (*renamed from Plan revenue, redesigned 2026-12-17, user*; Revenue tab button, right drawer;
      `POST /opportunities/{id}/revenue/plan`): **one line at a time** (a combo listing each line's value and what is
      scheduled), then one of two **revenue models** (how the schedule is built; not stored, the rows keep only their
      milestone type):
      - The description is **not shown or entered** (*user, 2026-12-17*): the grid shows each row's **milestone type**
        instead. A new row is stored described "**<milestone type> MMM-YY**" from its revenue date (e.g. "AMC Support
        Mar-27"); a row loaded from the current schedule **keeps its existing description**.
      - **Recurring**: one **milestone type** (in the header; shown read-only on each row), a **frequency** (Monthly / Quarterly / Half-yearly / Yearly; quarters,
        halves and years follow the **financial year**, rows dated at each period's end), **From** (a date; the
        first row is the end of the period holding it) and the **number of periods** (no default). The line is **always split evenly** (the rounding on the last row). The rows' dates and amounts are
        then **editable**, with a reset per row. Changing the frequency, From or the number of periods rebuilds the rows, after a
        confirmation when rows were edited.
      - **Milestone-based**: the line's milestones, each with its own **milestone type** (chosen on the row; no type
        in the header), a date and a value,
        entered as a **% of the line** or an **amount** (Split by % / Amount; the other is calculated; switching keeps
        the values; "Split Line Amount equally"; a **number of milestones** and **Add rows** appends that many blank rows, no default; Delete
        per row). It **starts from the line's current schedule** (its
        non-Recognized rows, as amounts, each with its type), or **empty** when the line has none. A line with a schedule opens on Milestone-based, else
        Recurring.
      - What a line can schedule is its value less its Recognized rows. A split **schedules the whole line**
        (*user, 2026-12-17*): its rows must add up to exactly that amount (by %, the milestones make 100%); the total is
        shown against it (short / over in red), the screen warns on Save and the API refuses anything else (`422
        REVENUE_SPLIT_UNEQUAL`, naming the line). Partial schedules are still entered row by row (Add revenue). Saving
        (**Replace schedule**) **replaces** the line's projected rows (Recognized rows stay). Changing the line after entering rows asks first. Audited as
        `revenue.plan`.
    - **Revenue allocation** (*decision 2026-12-18, user*; Opportunity Lines card on the Overview tab; frontend only,
      `LinesTable` in `line-items-editor.tsx`): the lines table's **Revenue allocation** column says whether a line's
      revenue has been **allocated by people**. The system's hidden revenue row is a placeholder, **never an allocation**.
      - **Pending** (amber pill, row highlighted): the line still has system revenue (`system_total` > 0). **Allocated**
        (green pill): the whole line is scheduled by hand (`system_total` = 0). A dropped line shows **Dropped**.
      - One blue **Split** icon button beside the pill, for both states (tooltip "Allocate revenue" when Pending, "Edit
        revenue allocation" when Allocated), opens the **Split revenue** drawer with **that line selected and its
        combo read-only** (`fixedLineId`). From the Revenue tab the combo stays selectable.
      - **Locks** are the Revenue tab's (`opportunityActionReasons().delivery`; API `delivery_lock`): **Closed Won**
        stays allowed; **Closed Lost** (stage type lost), an Inactive account and view-only users are **disabled**, the
        icon becomes a lock and the tooltip gives the reason.
    - **Revenue impact**: when the **expected close date** changes (Edit page, Value & forecast drawer, Change stage to an
      open stage), every projected row **dated after today** moves by the same number of **whole calendar months**
      (month-ends stay month-ends; rows dated today or earlier stay). When a **line's value** changes (line drawer),
      the line's projected rows scale by the same proportion, **always**, up or down: Recognized rows are fixed and
      only the rest scales, so a line 60% scheduled stays 60% scheduled; the hidden system row takes the rest.
    - **Change history** (*decision 2026-12-18, user*; `services/opportunity_changes.py`, table `opportunity_changes`,
      `db/add_opportunity_changes.sql`; `GET /opportunities/{id}/changes`): a change of the **expected close date** or
      of a **saved line's value** records what changed (old and new value; the line by its number), the **date and time**,
      **who** and the **reason**. Adding or removing a line is not a value change.
      - **Confirmation popup with the reason** (mandatory free text, max 500): shown on **Save** from the Edit page and
        the Value & forecast drawer (new close date) and from the line drawer (a saved line's new value); it lists the
        old and new values. The Revenue impact stays on the screen below the fields. **Change stage** to an open stage
        with a new close date has a required *Reason for the new expected close date* in its own popup.
      - The API enforces it for screens (`PATCH /opportunities/{id}`, `POST .../transition`): `422
        CHANGE_REASON_REQUIRED` when the date or a line value changes without `change_reason`. Paths without a screen
        (`PUT /line-items`, AI capture agents) are logged with no reason.
      - **Timeline tab**: a grid *Changes to date and value* under the stage journey (newest first: date of change,
        what changed, from, to, reason, changed by; exportable). Visible to anyone who can see the opportunity.
    - **Keep the existing revenue dates** (*user, 2026-12-18*; frontend only, `RevenueImpactPanel`): when the close
      date moves rows, a checkbox above the rows puts every moved row back on its old date (unticking restores the
      proposed dates); dates stay editable per row. There is **no such option for amounts**: a line's new value always
      rescales its rows. Shown only when the change moves dates.
    - **Confirmation** (user, 2026-12-17; *one screen, no popup*, user 2026-12-17): the proposal (`POST
      /opportunities/{id}/revenue/impact`, nothing saved) is shown **live below the fields being changed**, refreshed
      shortly after they change: per line, each row's old date and amount and the proposed new ones, **editable
      inline**, with a reset to the proposal and the line's scheduled total; Recognized rows are shown, not editable.
      A new proposal replaces edits made to the previous one. The form's one **Save** commits the record change and
      the revenue in one transaction (one audit entry with the final rows); Cancel saves neither; there is no "save
      without revenue changes". Where it shows:
      - **Value & forecast** card on the Overview: its pencil opens a **right drawer** with the card's fields and the
        **Revenue impact** below them (no inline edit, no popup).
      - **Opportunity lines** on a saved record (Edit page, and the Overview Lines card directly): Add / Edit opens a **right
        drawer** with the line's fields and, when a saved line's value changes, the Revenue impact below; **Save line
        saves the line at once** (with every other line as saved) together with its revenue, so the page's own Save
        is not needed for lines; Remove line also saves at once. The New page keeps its line popup (nothing is saved
        until Create).
      - **Edit page**: a new expected close date shows a **Revenue impact** card under Value & forecast, saved with
        the page.
      - **Change stage** (to an open stage, new close date): its second step, **Back** / **Apply**.
      The API requires the confirmed rows on PATCH / transition when the change moves revenue (`422
      REVENUE_IMPACT_REQUIRED`), only rows the change moves can be sent, and the preview's stamp must still match
      (`409 REVENUE_CHANGED`: the screen shows the new proposal). A confirmed line above its value is refused (`422
      REVENUE_EXCEEDS_LINE`).
    - **Paths without a screen** (AI capture agents, `PUT /line-items`) apply the proposal automatically (user,
      2026-12-17), audited with the change.
    - *Later (user, 2026-12-17):* offering the shift on Closed Won when the actual close differs from the expected
      one, and admin-defined milestone templates.
  - **Revenue type "Recurring" retired** (*decision 2026-12-02*): deactivated in the Revenue streams list
    (`db/add_revenue_system_row.sql`); rows already typed Recurring keep it.
  - *Validated against the Salesforce revenue dump (Revenue_Term__c, 122,300 rows on 15,707 lines):* dates are
    month-ends (monthly rows); the schedule equals the line value on 13,749 lines (88%) and differs on 1,958, hence
    a warning rather than a block; `Milestone__c` is the revenue type on 92% of rows (Implementation Services, T & M,
    AMC Support, Product License, SaaS, Payroll), otherwise a milestone name; the "executed" flag is unreliable (0
    on most past rows) while a recognized amount marks recognized revenue. Import: type from the milestone (else the
    line's stream), description from the milestone description (else the milestone, else the line), Month, status
    Recognized when a recognized amount exists, else Projected; milestone, payment term and recognized amount are
    kept (read-only).
- Sale items of a **removed line** stay on the opportunity as *All*; its revenue rows are deleted (Revenue = value,
  2026-12-03).
- **Locks:** both tabs need the right to edit the opportunity. **Revenue stays editable after Closed Won** (finance
  data); **Sale Items lock at Closed Won** (decision 2026-12-03, `422 OPPORTUNITY_CLOSED`). Closed Lost and an
  Inactive account lock both (`services/opportunity_delivery.delivery_lock`).
- Migration: `db/add_opportunity_revenue_sale_items.sql` (reshapes `opportunity_revenue_terms`, adds
  `opportunity_sale_items`).
- **Roll-ups**: an opportunity shows its SBUs and what it sells (offerings / products), largest line first, on the
  record, in lists and in the Excel export (SBU, Selling columns).
- **Filters, dashboards, reports, targets**: a filter on SBU / Service Offering / Product matches an opportunity when
  **any line** has that value; dashboards filtered that way count **only the matching lines' share** of each
  opportunity's value (weighted by its probability); several line-level filters must match the same line. The
  Classification Performance report and classification targets on SBU / Offering / Product credit each won
  opportunity **per line, pro rata**: a closed opportunity whose booked value differs from its lines' total (kept
  Salesforce Amount) is spread over its lines in proportion, so the buckets add up to the bookings.
- **Value rule for imported data** (*decision 2026-12-08*): every opportunity keeps the Salesforce Amount, whatever
  its lines add up to; without an Amount it takes the sum of its lines. Rate and USD come from Salesforce
  (see docs/SALESFORCE_IMPORT.md). Differences are listed for the sales team.

The rules below were written for the unified initiative; they now apply to **Opportunities** (and, where they concern
Prospect / Lead, to Leads as described above).

- Formerly one entity with **Main Status** Prospect / Lead / Opportunity, code `SI-<year>-NNNN` (see the decision above).
- **Sub-Stages** are configurable per Main Status (name, sequence, default probability, funnel code, colour,
  active). Closed Won, *Closed Won – Extension* and Closed Lost are terminal Opportunity sub-stages.
  *Decision A3 (confirmed):* L0-X is the funnel code of the seeded "Closed Won – Extension" sub-stage, which
  behaves exactly like Closed Won.
- **Create** directly in any Main Status, open sub-stage only, on an Approved account. Vertical defaults to the
  account's. SBU is required (on a lead's header; on each opportunity line).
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
  While held, the record's **funnel status is Hold** (*decision 2026-12-08*) in lists, the record, exports and
  `opportunities_vw`, in place of the stage's funnel code, and no funnel code filter matches it. Resume brings the
  code back; the stage itself never changes.
- **Probability**: each transition resets it to the target sub-stage default; an override needs a role in
  Settings (*Decision A11:* default includes Salesperson) and a justification; 0–100; audited.
  Weighted value = estimated value × probability / 100.
- **Funnel code** is derived from the sub-stage only (L3 / L2 / L1 for open Opportunity sub-stages, L0, L0-X,
  Lost); Administrators maintain the mapping. How won value is booked depends on the measure (*decision 2026-12-11*,
  Pipeline, forecast and performance → Sales and Revenue measures); the L0 / L0-X year split of 2026-12-03 is retired.
- **Line items**: see "Opportunity line items" above (decision 2026-11-27 replaces the earlier category-based lines
  and the provisional value). Numbered 1..n; one currency (the opportunity's).
- **Contacts**: only contacts of the initiative's account; new links must be Active; several optional roles each
  (Contact Role list); changes audited.
- **Owner**: one Sales Owner; contributors with a contribution role (no booking credit, and since 2026-11-28 no
  visibility either). *Decision 2026-11-28:* the accountable Sales Team was retired (decision A12 withdrawn); a
  record rolls up through its owner's reporting managers. Reassignment needs the reassign permission and **a reason**
  (`owner_change_reason`, `422 REASON_REQUIRED`; *decision 2026-11-03, rule 9*). The reason is audited with the
  change, and both the new owner and the previous owner are notified. Since 2026-12-04 every owner change goes
  through **Ownership transfer** (below), with an effective date and an ownership history.
- **Classifications** (Vertical and any added ones on the opportunity header; SBU on the lead header; SBU, Service
  Offering and Product on opportunity lines; Practice retired 2026-11-27): one value each;
  inactive values kept on existing records but not newly selectable; a dependent classification only accepts
  values linked to the chosen parent (unlinked values apply to all). No dependency is seeded: Service Offerings
  is independent of Practice (*decision 2026-11-23*). Changes audited.
- **Closure**: Closed Won / Lost stamp the Actual Close Date (= effective date), set probability to the sub-stage
  default, cannot be reopened (`422 INITIATIVE_CLOSED`), and lock everything except description, remarks and
  contributors. Closed Lost needs a Loss Reason (`422 LOSS_REASON_REQUIRED`). *Decision 2026-12-03:* **Closed Won
  needs the PO / Contract Number and the PO / Contract Attachment** (`422 PO_CONTRACT_REQUIRED`, with `missing`
  naming each one). The file is one of the opportunity's attachments: in the Change stage dialog the user picks a
  file already attached or uploads one there (it lands in the Attachments tab). Both show on the won record's
  Outcome card. Opportunities won before this rule (and
  imported ones) keep no PO / Contract. **Closed Won creates one Draft
  customer order** and notifies the owner and every reporting manager above them (up to the Sales Head).
  *Decision 2026-12-03:* **after Closed Won only Revenue and Attachments can be added.** Revenue rows stay
  editable (they must keep adding up to the won value); files can be uploaded but **not removed**
  (`422 ATTACHMENT_LOCKED`, the PO / Contract file included). Everything else is locked
  (`422 OPPORTUNITY_CLOSED`): fields, lines, contacts, sale items, and new activities or tasks on the opportunity.
  Activities and tasks already on the opportunity are frozen too: tasks can't be completed, cancelled or edited,
  activities can't be edited or deleted, and files on them can't be added or removed (`locked_reason` on their
  reads explains why). **Closed Lost follows the same rule, with revenue locked too: only attachments can be
  added** (decision 2026-12-03).
  *Decision 2026-12-03 (user):* open tasks are **not** cancelled automatically when an opportunity closes. The
  salesperson completes or cancels them before recording Closed Won / Closed Lost; any left open stay frozen.
  *Decision 2026-11-03 (redesign, HANDOFF rule 9):* **closed initiatives can't be edited at all.** Edit is disabled
  with "Closed initiatives can't be edited", and the API rejects every change with `422 INITIATIVE_CLOSED`. This
  replaces the earlier exception for description, remarks and contributors. Closure remarks are entered with the
  closing stage change.
- **Hold** (*Decision A4*): any open initiative; reason (list), remarks and optional resumption date (resume needs
  remarks). *Decision 2026-11-27:* hold is treated like Closed Lost that can be undone. A held initiative counts
  **nowhere** until resumed: not in "Open" lists and counts (the list's Open filter and lifecycle cards exclude it;
  only the **On hold** filter shows it), pipeline, forecast, account pipeline value, account Lifecycle Status, home
  follow-ups / needs attention / open value, or notification scans. It stays editable so it can be resumed.
- **Disposition** (*Decision A4*): now **Disqualify** on a Lead (see above).
- **Split / duplicate** (*Decision A13*): copies the header, classifications, contributors and contacts into a new
  initiative, moving the selected line items (at least one moves, one stays); the new record stores `origin_initiative_id` / split time and its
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
    - A visit without filters opens on **All open** with **Expected close = the current financial year**
      (*decision 2026-11-24*; the FY from Settings, else the one containing today), and Reset returns there. Choosing
      "Any date" (or removing the Close chip) is kept as `expected_period=any`, so the FY default doesn't come back.
      It also opens on **My opportunities** (*decision 2026-12-03*); choosing Everyone (or removing the chip) is kept
      as `owner_id=all`, so the default doesn't come back. My team keeps its own filter.
      The **Leads list** does the same: a visit without filters opens on **My leads**, Everyone is kept as
      `owner_id=all`, and Reset returns to My leads (*decision 2026-12-03*).
      A drill-down link keeps exactly its own filters: without a state it shows every state, without a period every
      date.
  - **Toolbar** (*decision 2026-11-24*): search, **Everyone / My team / My initiatives**, funnel code and expected
    close on the line; no sales team list. *My team* (`team=mine`) = records owned by the user or by anyone
    reporting to them, directly or indirectly (decision 2026-11-28). Choosing a **funnel code** also selects the lifecycle card its
    stages belong to (L0 / L0-X → Closed won, Lost → Closed lost, L1–L3 → Open opportunities), since the default
    "All open" can't contain closed codes and the list would be empty under a non-zero card. The **Expected close** list shows the current FY
    first, marked "(current)", then the next and the previous FY, each with its quarters, then **Older**
    (`expected_period=before:<previous FY id>`: closing before that year), **Not set** (`expected_period=none`, sent
    as `no_close_date=true`: records with no expected close date) and Any date, so the options add up to Any date
    except for records closing after the next FY; a period from a drill-down
    link that isn't listed is kept at the end. "More filters" holds sub-stage, state, owner, geography, region,
    lead type, lead source, business category and each classification. Every active filter shows as a removable
    chip (a `sales_team_id` from a drill-down link still shows as a Team chip).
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
    - value with currency, its USD value, and the close date's forecast quarter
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
  - **Value** is always the sum of the line items (decision 2026-11-27): the lines are edited on the Edit page
    (decision 2026-12-01; no Line items tab).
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
- **Inline section editing** (*user decision 2026-12-03*, opportunities, leads and accounts): each Overview card has its
  own pencil and is edited in place (Save / Cancel in the card), one card at a time. It uses the Edit page's form,
  limited to that card: only its fields are checked and sent (PATCH), with the same locks and API rules. The header's Edit
  button was removed (user decision 2026-12-03); the Edit page route stays for later use.
  - Only the changed fields are sent.
- **Detail page** (*decision 2026-11-03, redesign*):
  - Tabs: Overview, Revenue, Tasks, Activities, Contacts, Attachments, Timeline (Line items tab
    removed 2026-12-01: the lines are on Overview; Sale Items tab hidden on View and Edit 2026-12-03, not needed
    for now: the API and data stay).
  - **No Orders tab:** a won initiative's Overview links to its orders in the Customer Order register.
  - **No Audit tab:** initiative audit rows stay in `user_activity_log` and `/history/initiative/{id}`, but this
    page doesn't show them.
  - Unavailable actions are shown disabled with the reason. Create customer order needs Closed Won; Follow-on needs
    a closed record; Discontinue needs Prospect or Lead; stage changes need an open record that isn't on hold, with
    an active account.
  - **Opportunity Lines (on Overview):** what is sold (type, SBU, offering / product, description, value) with the
    total (= estimated value), plus each line's and the header's stored USD when the currency isn't USD. Edited on the Edit page, which
    needs an open, editable record on an active account.
  - **Sale Items tab** and **Revenue tab:** see "Opportunity line items, Sale Items and Revenue (decision
    2026-11-29)".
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
  - **Timeline tab** (was Stage history, renamed 2026-12-03): summary tiles, plus a **Road** view (one numbered stop per history row on a winding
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
  - **Mine / My team / Everyone** (`who=mine|team|all`) narrows *within* the caller's visibility, never widens
    it. Mine = activities the caller owns. My team = the caller and everyone reporting to them, directly or
    indirectly (decision 2026-11-28). Default: whole organization → Everyone, users with reportees → My team,
    others → Mine. The owner filter stays (under More filters).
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
    (`sub_stages.activity_purpose_id`; seeded, e.g. Proposal Submission → Proposal Discussion; not shown or
    edited in Administration, *decision 2026-12-11*). It is only a suggestion: any purpose, or none, may be chosen, and nothing checks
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
  - **One table** (*UX redesign 2026-11-21, `tasks.html`*; replaces the Overdue / Today / Later groups): columns
    Task, Assigned to, Status, Due, Edit; sortable on Task, Assigned to, Status and Due (`GET /tasks?sort=`
    `due|title|assignee|status`, one direction each, due by default so the most overdue comes first). Open tasks
    always come before completed and cancelled ones, which are hidden by default and shown with "Show completed
    and cancelled" (`closed=1`; without it the list asks for `state=open`). 10 rows per page, paged on the server.
    Overdue tasks show red text only (no row tint). An empty view offers "Show N completed or cancelled tasks"
    (count from `GET /tasks/groups`).
  - **Days overdue** comes from the server (`days_overdue`, whole days past the due date).
  - **Tick-box** completes a task in one click (no outcome, no confirmation). It is disabled, with the reason,
    for closed tasks and for anyone who can't progress the task.
  - **No quick-add row** (*UX redesign 2026-11-21*): it couldn't link an account or initiative, so tasks added
    there had no record. **New task** (the task drawer, due tomorrow, the caller as assignee) is the one way in.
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
    against the won value, with **no tolerance**. Both are in the opportunity's currency; an order in another
    currency is brought into it from its stored USD at the opportunity's rate.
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

- *Decision 2026-11-28:* **Sales Teams and geography / region Heads are retired.** The reporting hierarchy of
  each **Sales Organization** (one Sales Head, any depth, no cross-organization reporting) replaces them; see
  Visibility and docs/user-access-data-visibility.md.
- **Geographies** (code, name) and **Regions** (code, name, geography): record attributes, filters and target
  dimensions.
- **Sales Classifications**: code, name, description, mandatory-on-initiatives flag, optional parent
  classification (relationship), active; values with code (unique per classification), name, display order,
  active, optional links to parent values. Values / classifications referenced by records cannot be deleted.
- Organization membership, Data Visibility Profiles and target allocations never restrict what anyone may sell.

## Sales Targets & Allocation

- *Decision 2026-11-03 (replaces "any combination of dimensions"):* one record (code `TGT-<year>-NNNN`) for
  **exactly one value of one dimension**: a geography, a region, a salesperson or one classification value (SBU,
  Practice, ...). Dimensions are **independent**: targets are never combined, and there are **no sales team
  targets**.
- *Decision 2026-11-23 (replaces quarterly targets):* targets are **monthly**: one record per Financial Year + FY
  month (1–12, month 1 = the FY's first month), **one target per value per month** (`422 TARGET_EXISTS`). A
  quarter's target is the sum of its three months and the annual target the sum of all twelve; there is no
  quarterly or annual entry. Dashboards, Home and reports stay quarterly, using those sums. The quarterly targets
  deployed before this were test data and are deleted by `db/add_monthly_targets.sql`.
- **Target type** (*decision 2026-12-11*): every target is a **Sales** or a **Revenue** target, and the one-per-month
  rule applies per type (a value may have both for the same month). Targets planned before this are Revenue targets
  (`db/add_target_type.sql`). The screen has a **Sales targets | Revenue targets** switch above the dimension tabs (in
  the URL as `type`, default Revenue); grid, drawer, export and "won" links follow it. The same permissions plan both
  types. Dashboards read the targets of their measure (Sales Analysis → Sales, Revenue Analysis → Revenue; Home →
  Sales).
- **Achievement** = Closed Won value (USD) under the target type's measure in the month (quarter, year: the sum of its
  months): Sales = the whole value of deals whose Actual Close Date is in it; Revenue = the revenue rows of Closed Won
  deals dated in it (a won deal without revenue rows: its value at the close date). Only deals whose owner / geography /
  region / classification value equals the target's value count. Achievement % = N/A when the target is 0; variance =
  achievement − target. A booking counts towards every dimension's target it matches; targets of different
  dimensions are never added together (dashboards roll up *within* a hierarchy, see Target roll-up below).
- **Screen**: one tab per dimension, a read-only grid of that dimension's values (active master values plus any with
  a target) showing Q1–Q4 targets (sums of months) with achievement under each and annual totals. **Edit** opens the
  right drawer for that value: the twelve months, grouped by quarter, each with its target value and remarks, in
  USD. To save typing, the planner may enter an **annual target** and press **Split
  equally**: each month gets one twelfth (in cents, the rounding remainder on the last month, so the months add up
  exactly), and any month can then be adjusted. Everything is saved together (all or nothing; an emptied month
  deletes that month's target after confirmation). The drawer in view mode shows each month's target, achievement,
  remarks and revision history; "won" figures open the Closed Won initiatives of that month or quarter.
- Planners (*decision 2026-11-28*): `target.plan_all` plans any target; `target.plan` plans only salesperson
  targets of the planner's direct and indirect reportees. Revisions need no approval; previous / new values audited; everyone reads targets and
  their history.

## Funnel & Performance Matrix (dashboard, decision 2026-12-02)

*Decision 2026-12-02 (user):* a dashboard in Sales Analysis and Revenue Analysis (`/sales/funnel-matrix`, `/revenue/funnel-matrix`, *decision 2026-12-11*;
`performance.view`; export also needs `report.export`) for the Sales Head to check migrated Salesforce data person by
person. It combines the funnel and the performance views: a **pivot** on top and the **deals behind it** below, both
exportable (Excel: Summary + Detail sheets; CSV: detail).
- **Deals counted**: every opportunity in the caller's visibility (open, on hold, Closed Won, Closed Lost), with the
  common filters (salesperson, reporting manager, geography, region, classifications). Values are USD; dropped lines
  never count.
- **Funnel bucket**, one per deal so totals add up: `L3`, `L2`, `L1` (open, not on hold), `Hold` (any open deal on
  hold, whatever its level), `L0` and `L0-X` (Closed Won / Won - Extension), `Lost`. Under Revenue a won deal sits at each revenue row's date
  (one detail line per part; the deal counts once in the totals), tagged L0-X by the L0-X setting; under Sales it sits
  whole at its actual close date and only extension deals are L0-X (*decision 2026-12-11*). Under Sales an open or
  on-hold deal sits at its expected close date instead of its revenue rows.
- **Period of a deal**: its **actual close date** when closed. An open or on-hold deal sits in the periods of its
  **revenue rows** (*decision 2026-12-02*; was the expected close date), valued at the revenue dated in each; a cell
  and a total count distinct deals. Open / hold deals without revenue rows are in a **No date** column; dates outside
  every configured financial year are in **Outside financial years**. Financial years run April to March.
- **Choices**: Funnel (funnel-wise, only Won, only Lost, only Hold, All); Columns (Year, Quarter, Month, or one total) for
  the selected financial year or **All years**; **My records / My team / Everyone** and **By salesperson / Combined**
  (offered only to people with reportees or a whole-organisation view; everyone else sees their own records). My records
  and My team only narrow the caller's visibility. An explicit Salesperson or Reporting Manager filter wins. Records
  is shown expanded (pills) above the filter row and starts on **My records** for everyone (*decision 2026-12-02*;
  it was a dropdown defaulting to the widest view).
- Every choice is in the URL, so a view can be bookmarked or shared.

## Sales Insights (*decision 2026-12-11*; first named Analysis Explorer)

A slice-and-dice page for **every role** (`/analysis`, menu group Insights; permission `analysis.view`, seeded for
every role, `db/add_analysis_all_roles.sql`; Role Management can take it away). Every figure is over the caller's
visibility scope and in USD; Customer Order values never count. Built by `services/analysis.py`.

- **Written for salespeople** (user decision 2026-12-11): plain sales words, not analyst terms, but **no new names
  for figures**: the choices keep the app's names, in this order: **Revenue, Weighted Pipeline, Sales Value, Sales
  Count** (Sales / Revenue as in the analysis menus, Weighted as on the pipeline). Sales Value stays the
  default. The filters read *Deal status* (Outcome: Won / Open / On hold / Lost),
  *Funnel* (funnel code, shown with its meaning: L0 · Won, L0-X · Won, extension / later year, L1 ·
  Commit, L2 · Best case, L3 · Pipeline, **Hold**, Lost), *Financial year*, *Manager*; months by name. The total tile says what
  it counts ("Won · 12 deals"), the breakdown is "By <group>" with "Break down by", "Share of total" and "Gap to
  target". **Filter values show no figures** beside them.
- **Layout decisions (user, 2026-12-11)**:
  - **What is applied shows at the top** (the "Showing" strip above Show): every applied selection, **defaults
    included** (the current financial year, Deal status Won), all shown alike, each with ✕ to remove it (removing
    every Deal status means all statuses, `outcome=any`). What is shown is in the page heading, not in the strip.
  - **Financial year is mandatory and single** (user decision 2026-12-11): a radio list, always in the panel; no
    "All years", no multi-year selection (`422` "Pick one financial year."). Its chip has no ✕; pick another year in
    the filters. the user's own choices are removable chips.
  - **Active values only, plus one "Inactive" option** (*user decision 2026-12-11*): values whose master record is
    inactive (geography, region, user, lead source, business category, classification value) are not listed. Instead
    the group ends with one **Inactive** option, like "Not set": ticking it selects every record whose value is
    inactive (`<group>=inactive`, or `cls=<id>:inactive`), and it can be combined with active values. It shows only
    when the group has inactive values. The financial year has no Inactive option (one year is always picked; an
    inactive year is listed only while chosen). Periods, deal statuses and funnel codes are always active.
  - **Every active filter value is always listed**, never hidden or cut behind "Show all" (long lists scroll; Account,
    the one very long list, shows 60 and a search). A value with nothing under the other filters, or a filter that
    doesn't apply to the chosen figure (Deal status for Weighted Pipeline), is **disabled**; a ticked one
    stays clickable so it can be cleared.
  - **Default filters** on first open: Financial year, Quarter, Deal status, Funnel, Region and the classifications
    other than SBU and Vertical. Month, Geography, Salesperson, Manager, SBU, Vertical, Account, Lead source and
    Business category are added from Choose filters when wanted.
  - **KPI tiles**: the total (with the previous year's figure as plain text) and Q1–Q4; **no increase / decrease
    indicators**.
  - **Summary by** (the card is titled just "Summary by"; the chosen group shows in the switch, which sits beside
    the title; as design-ideas/analysis-01.png; no dropdown):
    Funnel, Region, Salesperson (not for someone who sees only their own deals, whose summary opens by Funnel) and
    the classifications except SBU. Not by Financial year, Quarter, Month, Deal status, Geography, Manager, SBU,
    Account, Lead source or Business category. Its table always shows **Q1, Q2, Q3, Q4, Total**
    and Share, with a Total line (as the user's sample); a quarter the filters exclude shows "—". **No trend.**
- **Visibility**: a salesperson sees only their own deals (and those they contribute to), a manager their
  branch, a whole-organization viewer everything, exactly as the lists. Someone who sees only their own records gets
  no Salesperson / Manager filters by default and the summary by Funnel instead of Salesperson. **Targets**: a
  whole-organization viewer sees every target dimension; anyone else only salesperson targets, and only their own and
  their reportees' (a geography, region or classification target covers the whole organization, so it isn't
  compared with a partial view).

- **Output** (one at a time): Sales Value, Sales Count, Revenue Value, Weighted Pipeline. **No Lead Count on this
  page** (*user decision 2026-12-11*): leads have their own page, Lead Insights (below); `output=lead_count` is no
  longer accepted. There is no
  Revenue Count (a deal's revenue rows would count once per row).
  - *Sales Value / Count*: whole deal value; a closed deal at its actual close date, an open or on-hold deal at its
    expected close date.
  - *Revenue Value*: a won deal's revenue rows at their revenue dates (L0 / L0-X per the L0-X setting; no rows: its
    value at the close date), an open or on-hold deal's revenue rows (none: no date), a lost deal's value at its
    actual close date.
  - *Weighted Pipeline*: open deals only (Outcome is fixed to Open), value × probability at the expected close date.
- **Filters** (left panel; values within a group are OR-ed, groups AND-ed): Financial year (one, mandatory; default the current year), Quarter, Month, Outcome (Won / Open / Hold / Lost, default **Won**), Funnel code (L0, L0-X, L1, L2,
  L3, Lost), Geography, Region, Salesperson (owner), Reporting manager (the owner's direct manager), every active
  classification, Account, Lead source, Business category (which show by default: see Layout decisions). The server
  works out what each value would give under the *other* filters to enable or disable it (not displayed).
  **Choose filters** picks the groups shown and their order, remembered per user on that browser; a group with an
  active filter always shows.
- **Line-level classifications** (SBU, Service Offering, Product, ...): a deal counts the share of its line value on
  matching lines, and a revenue row on one line counts only when that line matches (as the dashboards). Grouped by
  one, a deal's value is split over its lines' values; counted, the deal appears under each value (no share shown).
- **KPIs**: the total and the number of deals; with one financial year, the same filters in the previous
  year (plain figure) and the four quarters; a quarter tile includes / excludes that quarter.
- **Summary** by the chosen breakdown: Q1–Q4 (of the selected years), total, share of the total; the first 50
  values, the rest summed as Others; a Total line. Selecting a row filters the page to it.
- **Target overlay**: for Sales or Revenue Value with Outcome exactly Won, grouped by Geography, Region, Salesperson
  or a classification: each value's own target of the matching type (Sales / Revenue) for the selected years,
  quarters and months, achievement % and variance. No roll-up (as the reports).
- **Records**: the opportunities behind the figures, with what each adds under the filters;
  search (code, name, account), sort, paging server-side (10 rows a page, user decision 2026-12-11); Export to Excel; a row opens the record.
- **Saved views**: a user's named filter sets (`analysis_saved_views`), private to the person signed in (not the one
  they work as); names unique per user (409 `VIEW_EXISTS`). The page URL holds every choice, so a view can also be
  shared as a link.
- **Speed: figures are cached** (*user decision 2026-12-11*: sales data changes rarely). The API keeps the loaded
  deals in memory per visibility, shared by the summary, the deal list and every filter click; the first view after
  a change takes longer while they are loaded again. Saving anything the figures come from (opportunities and their
  lines or revenue, accounts, users and access, configuration, sales structure) clears it at once. Changes made
  outside the app (import scripts, SQL) show after `ANALYSIS_CACHE_MINUTES` (default 240) or an API restart.
  Deals and leads are cached apart: saving a lead leaves the deals cached, and the other way round.

## Lead Insights (*decision 2026-12-11*)

Sales Insights' sibling for leads (`/lead-insights`, menu group Insights; permission `lead_analysis.view`, seeded for
every role, `db/add_lead_insights.sql`). Built by `services/lead_analysis.py` on the same code as Sales Insights
(`services/analysis.py`: data set, filter arithmetic, facets, breakdown) and the same page kit; over the caller's
visibility, exactly as the Leads list.

- **The figure is always the number of leads**, so there is no "Show" choice. A lead falls in the financial year,
  quarter and month of its **created date**. Leads created before the first financial year configured belong to no
  year and so can't appear (the year is mandatory).
- **Filters** (*user decision 2026-12-11*; **Choose filters** as in Sales Insights since *2026-12-13*, remembered
  separately from it: every filter shows by default except **Month**, which is added there): **Financial year**
  (one, mandatory; default the current year, as Sales Insights), **Quarter**, **Month** (both none selected by
  default), **Lead status** (Open / Converted / Disqualified; **Open on launch**, removing it means every status,
  `status=any`), **Lead type**, **Lead source**, **Salesperson** (the lead's owner). Values within a group are OR-ed,
  groups AND-ed; every value is listed, one with nothing under the other filters is disabled; inactive lookup values
  and users sit behind one "Inactive" option, as in Sales Insights.
- **Summary by**: Lead status, Lead type, Lead source, Salesperson (not for someone who sees only their own leads,
  whose summary opens by Lead source). Q1–Q4, Total and Share of total, a Total line; the first 50 values, the rest as
  Others; selecting a row filters the page to it. No targets (none exist for leads).
- **KPIs**: the total (what it counts in words: "Open leads", "All leads"), the previous year's figure as plain text,
  and Q1–Q4 tiles that include / exclude a quarter. The "Showing" strip above them lists every applied filter,
  defaults included, each removable except the year.
- **Leads grid** (the leads behind the figures): code, name, account, owner, stage and status (a converted lead links
  its opportunity), lead type and source, created date; search (code, name, account), sort (name, created; newest
  first), paging server-side (10 a page), Export to Excel; a row opens the lead.
- **Saved views**: as Sales Insights, but kept apart (`analysis_saved_views.page` = `leads`); the same name may exist
  on both pages. The page URL holds every choice and can be shared.
- **Speed**: leads are loaded once per visibility and cached like Sales Insights' deals (columns only; about 6 s the
  first time on 53,000 leads, then under a second per click). Saving a lead, an account name, a user, access or
  configuration clears them.

## Pipeline, forecast and performance (dashboards and reports)

- **People filters on Pipeline & Forecast and Sales Performance** (*decision 2026-12-08*): a Sales User picks Owner from
  themself and their reportees, and Manager from those of them who have reportees. An Administrator (sees and edits all
  opportunities) picks from everyone. Corporate Users don't get the two filters. *Superseded 2026-12-11:* Sales /
  Revenue Pipeline and Sales / Revenue Performance no longer have the Manager and Owner filters; they always cover
  everyone in the caller's visibility, and an owner_id / manager_id in their address is ignored. The "by owner" chart
  and the attainment-by-salesperson table still open a person's deals in the side panel. Home's people table links a
  name to that branch's Opportunities list ("Reporting to" chip) instead of the Pipeline.

- **Sales and Revenue measures** (*decision 2026-12-11*). The dashboards come in two menu groups, **Sales Analysis**
  and **Revenue Analysis**: **Sales Pipeline** / **Revenue Pipeline** (`/sales/pipeline`, `/revenue/pipeline`) and
  **Sales Performance** / **Revenue Performance** (`/sales/performance`, `/revenue/performance`; renamed from
  Pipeline / Achievement, *decision 2026-12-11*). The Funnel Matrix (`/sales/funnel-matrix`, `/revenue/funnel-matrix`)
  is hidden from both menus (*decision 2026-12-11*); its pages stay reachable by address. The route fixes the
  measure; there is no switch on the page. Old `/dashboards/*` links redirect to the Sales pages, and the former
  `/sales/achievement`, `/revenue/achievement` to their Performance pages.

  | | Sales measure | Revenue measure |
  |---|---|---|
  | Value | Whole opportunity value (USD) | Revenue rows (USD), dropped lines excluded |
  | Won (achievement) | Closed Won, whole value at the **actual close date** | Revenue rows of Closed Won deals, each at its **revenue date** (no rows: the value at the close date) |
  | Open (pipeline, forecast) | Whole value at the **expected close date** | Open revenue rows at their revenue dates (rules below) |
  | Targets | Sales targets | Revenue targets |

  The bullets below describe the Revenue measure; under Sales, read "expected close date" for "revenue date" and
  "no expected close date" for "Not scheduled". Drills to the opportunity list carry `measure`, so "Booked in" means
  the same thing on the list. The L0 / L0-X year split of bookings (2026-12-03) is retired.
- **L0-X** (*decision 2026-12-11*): the stage Closed Won – Extension (funnel code L0-X) stays and counts as won in
  both measures. In Sales Analysis, L0-X = extension deals only. In Revenue Analysis it follows the system setting
  **L0-X in Revenue Analysis** (Administration → Configuration → Application settings): *Later-year revenue +
  extension deals* (default: won revenue dated after the close financial year also counts as L0-X) or *Extension deals
  only*.
- **Funnel levels shown by code** (*decision 2026-12-11*): the dashboards, Home, Sales Targets and Reports label the
  levels L0, L0-X, L1, L2, L3 (no longer Closed won / Commit / Best case / Pipeline; those names were ours). Each code
  has a hover hint; L0-X's hint follows the measure and the setting above. **L0 and L0-X are shown apart wherever won
  value is shown**: Pipeline (forecast card bar and legend, quarter chart, quarter drill), Performance (attainment card,
  quarter bars, salesperson table L0 / L0-X / Total columns, a funnel-code pill on won rows of the closed table), Home
  (quarter card, people table), Sales Targets (row drawer and export; the grid cells keep the total) and Reports
  (Closed Won Bookings funnel column and L0 / L0-X KPIs; the performance and Target vs Achievement reports add L0 and
  L0-X columns). Forecast (L0 + L0-X + L1), attainment and target achievement still use L0 + L0-X. Stage names on the
  opportunity (Closed Won, Closed Won – Extension) are unchanged.
- **Pipeline** = Main Status Opportunity, open, not discontinued, not on hold. **Counted from revenue rows**
  (*decision 2026-12-02*; was the estimated value at the expected close date): a period holds the open revenue dated
  in it (USD, rows on dropped lines excluded; under a line-level classification filter a row on a line counts only
  when that line matches and an All row takes the opportunity's matching share); weighted = that revenue × current
  probability. A deal with revenue in two quarters adds each part to its quarter and counts once per quarter (once
  in a year). The header snapshot counts each deal's whole revenue.
- **Forecast** = open revenue by the fiscal quarter of its revenue date; deals **without revenue rows** are
  **Not scheduled**: they stay in the pipeline and are shown separately as excluded.
- **Expected close date is required** on every open opportunity (*decision 2026-12-02*): New page, lead Convert,
  Split / carry-over (legacy source without one: the Closed Won date) and every open stage; it can't be cleared
  (422 `EXPECTED_CLOSE_REQUIRED`). It dates the system revenue row and still drives overdue / attention flags.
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
  - **Above the filter row: snapshot; below it: filtered** (*decision 2026-11-24*). The header KPI strip sits above
    the filter row, so **no filter applies to it**: every open opportunity in the user's scope (visibility rules
    still apply), whatever its close date, team, owner, geography, classification or forecast category; its
    open-over-90 drill-down and links show the same records. Everything below the row follows it: Pipeline now
    (mix, days in stage, team, geography), needs attention and the deals list cover the open opportunities in the
    filters **with revenue in the selected quarter, else the selected financial year** (revenue dates since
    2026-12-02). As on the Sales Initiatives list's Expected close filter, the Fiscal year list also offers **Close: Older
    (before <earliest year>)**, **Close: Not scheduled** (no revenue rows) and **Close: All dates** (the whole open
    pipeline); choosing one of these clears the quarter, and choosing a quarter returns to the year's dates. Drills
    to the Opportunities list carry the same period (`revenue_period`, `before:<fy>` or `not_scheduled`: a revenue
    row dated in it / no revenue rows); the list's own Expected close filter is unchanged.
    **Target & forecast** (forecast card, progress card, bookings vs target by quarter) always shows a year: the
    selected one, or the current one under Older / Not scheduled / All dates; the per-quarter chart shows the whole FY and
    a quarter's bar lists the deals expected to close in it. The forecast and progress cards cover the **selected quarter, else the whole
    financial year** (*decision 2026-12-02*; before, the year still showed the current quarter): bookings, open
    pipeline by category, weighted forecast, open-deal count and target added up over the four quarters. The header's
    Quarterly Forecast KPI stays a quarter (the selected one, else the current one). By sales owner follows the filter row, Owner filter
    included (*decision 2026-12-02*; it used to list every owner whatever owner was selected). The Reports screen's Open Opportunity Pipeline report (also the dashboard's Export) still covers
    every open deal in the non-date filters.
  - **Funnel-code pills** (*decision 2026-11-24*): wherever forecast categories are listed (Pipeline mix, the forecast
    card, bookings vs target by quarter, the category filter, Home's quarter card), each carries its code as a pill:
    Closed won **L0** (incl. L0-X, Closed Won – Extension), Commit **L1**, Best case **L2**, Pipeline **L3**.
  - **Needs attention** (*decision 2026-11-04*, `services/initiatives.attention_flags`): an open record, not on
    hold, with **no next step**, an **expected close date in the past**, **more than 30 days in its current stage**
    or **open more than 90 days**. Each flagged record carries its reasons (shown as pills). The Sales Initiative
    list's "Need attention" filter and flag use the same rule. The handoff's "lead flagged Unqualified" signal
    does not apply: Unqualified is a terminal disposition (Decision A4), so such a record is never open.
  - *Layout (UX blue-glass redesign, 2026-11-20, `pipeline.html`)*: header KPIs, then three zones: **Target &
    forecast** (forecast card, progress ring, bookings vs target by quarter), **Pipeline now** (pipeline mix by
    forecast category, days in stage, by sales owner and geography; *decision 2026-11-28 (user)*: by sales owner
    replaced by sales team, the geography map stays; the top 8 owners are bars, the rest one summed "N other owners" row that opens a popup grid of every owner, searchable, where selecting one opens their deals) and **Deals to act on** (the table with tabs All
    open / Needs attention / Open over 90 days, sortable by name, value, weighted, close date, days in stage).
  - Selecting a chart mark (quarter, mix category, ageing column, sales owner, geography, the over-90 KPI) opens the deals
    behind it in a **drill-down side panel** (largest first, up to 200, link to the Sales Initiative list). It never
    changes the page filters; a quarter drill ignores the close-quarter filter.
  - *Forecast category filter* (`category`, repeatable, More filters): narrows the **open pipeline** only (KPIs,
    charts, list, forecast commit / best case / pipeline); Closed Won and targets are unaffected. The Sales
    Initiative list drill carries it only when one category is chosen (as `funnel_code`).
  - The pipeline mix counts a stage without a funnel code as Pipeline (same rule as the forecast category).
  - The quarter chart notes the open records it can't place: not scheduled (no revenue rows), or revenue outside
    the FY. The Quarterly forecast report groups open revenue by revenue quarter (Not scheduled excluded).
- **Sales Performance dashboard** (*redesign 2026-11-20*): header KPIs won / lost / win rate / avg deal; zones
  Target attainment, Win and loss, Attainment by salesperson, Closed deals (tabs All / Won / Lost,
  sortable by name, value or closed date: `sort=closed|name|value`). Every mark opens its closed deals in the
  drill-down panel without changing the filters.
- **Target roll-up** (*decision 2026-11-04, replaces "applicable target only, N/A otherwise"*; both dashboards,
  `services/analytics.resolve_target`): the Sales Target is the target defined for exactly the filter
  combination; otherwise the targets **underneath** it are summed:
  - salesperson → their own target; **reporting manager** (`manager_id`) → the salesperson targets of the
    manager and everyone reporting to them (there are no manager or team targets);
  - region → its target; **geography** → its target, else the sum of its regions' targets;
  - one classification value → its target;
  - **no filter**: whoever sees a whole organization (its Sales Head, or an all-data grant) → company = sum of
    geography targets, else of region targets, else of salesperson targets; everyone else → the salesperson
    targets of themselves and their reportees.
  - With several filters the most specific person filter wins (salesperson, then reporting manager), then region, geography,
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
  - Attainment by salesperson (*decision 2026-12-02*: the By reporting manager tab is removed; the table always
    lists salespeople): salespeople with a closure in the period or an own target, each against their own target (the
    filtered person only when a salesperson is selected; the filtered manager's branch when a manager is); a row is
    on pace when its attainment ≥ the page's pace (expected by today ÷ target). Selecting a row opens its deals.
  - The closed-opportunity list (won and lost, newest first, paged server-side) narrows by outcome and loss reason.
- **Bookings** = Closed Won value under the page's measure (*decision 2026-12-11 (user)*, replaces the 2026-12-03
  year split; `services/bookings.py`); Customer Order values are never added.
  - **Sales**: the whole value at the **actual close date**.
  - **Revenue**: each revenue row of the won deal at its **revenue date** (rows on dropped lines never count); a won
    deal without revenue rows books its value at the actual close date. Its L0 / L0-X tag follows the L0-X setting.
  - Applies everywhere won value is counted: Pipeline (Closed Won, quarter forecasts), Achievement (booking
    achievement, by quarter, last year, attainment rows), Home's quarter card and people table (Sales), Sales Targets
    achievement (the target type's measure), the Closed Won / performance reports, and the Funnel Matrix.
  - **Won counts, win rate and average deal size stay on the actual close date**: revenue in another period adds
    value, not a win.
  - Drills to the Opportunities list use `booked_period` with `measure` ("Sales booked in …": closed in the period;
    "Revenue booked in …": won with revenue dated in it, or won in it without revenue rows).
- **Performance KPIs**: booking achievement, Sales Target (Target roll-up above), achievement %, variance, won,
  lost, win rate (N/A without closures), average deal size (N/A without wins). Per-salesperson rows use the
  salesperson's own target; per-branch rows the branch roll-up. Reports keep the exact single-dimension targets.
- Both dashboards share the filters (FY, quarter, salesperson, reporting manager, geography, region, any classification) and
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

## Home page (built 2026-11-16 for Salesperson, Sales Manager, Sales Head / Administrator)

> **Status: built** for the three selling roles (`GET /home`, `services/home.py`, `components/home/`, tests in
> `tests/test_home.py`). Not built: landing pages for Finance and the non-selling roles, and the notifications
> proposed below. Prototype: `design-ideas/home-2026-11/`. Basis: [role-dashboard-questions.md](role-dashboard-questions.md) and the gap
> check of the Pipeline & Forecast page against it (the page answers the forecast questions; it doesn't answer
> "what do I do today" or "how are my people doing"). The Pipeline & Forecast page itself is **not redesigned**.
> Once approved, move the rules below into the sections they belong to and update "Menu by role".

**Open decisions** (the defaults below are what the prototype shows):

1. Sales Head lands on Home (default) or stays on Pipeline & Forecast.
2. Finance lands on Customer Orders; Presales, Delivery and Legal land on Tasks (default: yes).
3. Movement tracking (below) is deferred (default: yes).

### Route, menu and landing

- One page, `/home`, menu entry **Home** first in the Dashboards group, for Salesperson, Sales Manager, Sales Head
  and Administrator (who sees the Sales Head layout). Pipeline & Forecast and Sales Performance stay as they are,
  second and third.
- It becomes the landing page after sign-in for those roles. Finance lands on Customer Orders; Presales, Delivery
  and Legal land on Tasks (they have no Home entry).
- One layout; the role decides which sections show and at which scope. No per-role pages.

### Sections by role

| Section | Salesperson | Sales Manager | Sales Head / Administrator |
|---|---|---|---|
| Quarter summary | Own | Their teams | Company |
| Tasks | Mine: overdue and due today | Team overdue | Not shown |
| Deals needing attention | Own | Their teams | Largest across the company |
| Orders awaiting confirmation | Own won deals with a Draft order | Not shown | Not shown |
| Waiting on you | Not shown (*removed 2026-12-11*) | Not shown (*removed 2026-12-11*) | Not shown (*removed 2026-12-11*) |
| Quiet accounts | Not shown (*removed 2026-12-11*) | Not shown (*removed 2026-12-11*) | Strategic accounts gone quiet |
| Activity | By others on accounts they own | Not shown (Team activity this week *removed 2026-12-11*) | Not shown |
| By salesperson | Not shown | Their teams | By team |
| Quick actions | Yes | Yes | Not shown |

*User decision 2026-12-11:* the Home page no longer shows **Waiting on you** (the manager's accounts-to-approve
card and the Sales Head's header figures), **Team activity this week** or **Quiet accounts**. Account approvals
stay on the Accounts list (Pending Approval) and Draft orders on Customer Orders. The rules below for those
sections are kept for reference.

### Rules (no new business rules: every figure reuses an existing definition)

- **Everything is calculated on the server** in one summary call (`GET /home`), over the caller's scope, and each
  row or count links to the existing filtered list. Each section shows at most 5 rows plus "View all".
- **Quarter summary**: the current fiscal quarter's Closed Won, Commit, target, gap and coverage, exactly as the
  Sales Analysis · Sales Pipeline forecast card (same Target roll-up). Home uses the **sales measure** and **Sales targets**
  (*decision 2026-12-11*): whole deal values, won at the actual close date, open at the expected close date. "No
  target set" when the roll-up finds none. Links to Sales Analysis · Sales Pipeline.
  - **Forecast = Closed Won + Commit.** Best case is shown beside it, labelled as upside, and is never added to
    the forecast.
  - **Coverage** = open value expected to close in the quarter (Commit + Best case + Pipeline) ÷ (target − Closed
    Won), the existing rule. The card shows both numbers ("$1.77M open ÷ $0.74M still to win") so the multiple
    can be checked.
- **Tasks**: the Tasks page's views. Salesperson: *My open tasks* limited to overdue and due today, most overdue
  first, with the one-click tick-box (same rights). Sales Manager: *Team overdue*. Counts from the same summary as
  the Tasks tiles.
  - *Salesperson, review 2026-11-16:* the list is titled **My tasks and follow-ups** and, after the tasks, also
    shows the caller's **planned activities dated today** and the **initiatives they own whose follow-up date is
    today or earlier** (open, not on hold; the row shows the Next step). Only tasks have a tick-box; the other
    rows carry a type icon and open the activity or the initiative. This section shows up to 8 rows.
- **Deals needing attention**: the one Need attention rule (open, not on hold, and no next step, expected close
  date passed, more than 30 days in the stage or open more than 90 days), for every Main Status, with the
  reason pills. Sales Manager and Sales Head: largest USD value first.
  - *Salesperson, review 2026-11-16:* **most urgent first**: expected close date passed (longest overdue
    first), then no next step, then longest in the current stage.
  - "No recent activity on the initiative" is **not** a reason today. Adding it would change the one Need
    attention rule everywhere (list, Kanban, dashboard), so it needs its own decision; not part of this proposal.
- **Waiting on you**:
  - *Draft orders*: current orders still Draft, with days waiting since the initiative was won. Salesperson:
    where they are the responsible salesperson. Sales Head: all.
    - *Review 2026-11-16:* on the Salesperson's page the section holds only these, so it is titled **Orders
      awaiting confirmation**. **Confirm PO** opens the existing order drawer. Confirming changes the order only
      (Draft → Open, counted in customer value); the initiative's status and value, bookings and the forecast
      are untouched (existing rule: order value is independent of the initiative).
  - *Accounts to approve*: accounts their creator has **sent for approval** (Pending Approval; Fresh ones aren't
    listed), oldest submission first. Sales Manager: owned by them or their team members. Sales Head: all. Review
    opens the account page, where Approve / Send back are on the bottom action bar (decision 2026-11-24).
- **Quiet accounts**: Approved accounts with no qualifying interaction for more than the "Account stale after
  (days)" setting (default 60), the same rule as Need attention on Accounts; never-contacted first, then longest
  quiet. Sales Head sees only Strategic accounts.
  - Only accounts the caller **owns** (a manager: their team's), **Approved**, and not hidden; Inactive accounts
    never appear. Inactivity is measured from the derived **Last Interaction Date** (activity types that count
    as an interaction, dated today or earlier; internal meetings don't count), else the creation date.
- **Activity**:
  - Salesperson: activities in the last 7 days on accounts they own, logged by someone else (activity scope
    applies), newest first.
  - Sales Manager: one row per team member with this week's activities (since Monday), distinct accounts, and
    the date of their last activity. Past activities only, as on the Activities tiles.
- **By salesperson** (also added to Pipeline & Forecast as a panel, the only change to that page): one row per
  salesperson in view with quarter target, Closed Won, Commit, coverage, open opportunities and needing
  attention. Since 2026-11-28 one row per direct reportee, rolling up their whole branch (targets included).
  Selecting a row opens Pipeline & Forecast filtered to that reporting manager.
- **Quick actions**: New opportunity, New contact, New task (Log activity *removed 2026-12-11*, user decision:
  activities are logged from the record). They open the
  existing forms; nothing new is saved from Home. Unavailable actions are disabled with the reason.
- **Links** (*review 2026-11-16*): every task, initiative, account, order and activity name on the page opens
  that record.
- **Header**: today's date, the current fiscal quarter and its week ("Q3 FY26-27, week 8 of 14") come from the
  server date and the configured financial years. The prototype shows a fixed sample date.
- **Work as** (role administrators, permission `admin.roles`; for testing and simulating issues, not a sales
  feature; *changed 2026-12-04*): a people picker at the top of the sidebar lists every active user. Picking one
  switches the session to that person (`PUT /auth/work-as`; the cookie keeps who signed in and who they act as): menu,
  permissions, data visibility, Home and notifications are all theirs, exactly as if they had signed in. Changes made
  meanwhile are saved as that user; `work_as.start` is audited on the administrator. Clearing the picker or "Back to
  <name>" returns to the signed-in user (`DELETE /auth/work-as`). Change password always applies to the signed-in
  user. The server re-checks on every request: if the administrator loses `admin.roles` or the person is
  deactivated, requests run as the administrator again. Sign-in and sign-out end it. Replaces the earlier role
  preview (menu only) and `GET /home?as_view=`.
- Loading, empty and error states per section. An empty section says so in one line ("Nothing overdue") and is
  never hidden, so the page keeps its shape.
- **UX design applied** (*2026-12-03*, UX `home.html` of 2026-11-30; layout in docs/UI_REDESIGN.md). Rule changes
  that came with it:
  - Each list shows **at most 4 rows**, without the "View all" footer (record names still open the record).
  - Salesperson tasks: overdue, due today **and due in the next 7 days** ("In 3 days"), soonest first. Ticking a
    task keeps it in the list as Done with **Undo** in the toast for 5 seconds; the completion is saved when that
    window ends (Completed is final, so it can't be reopened afterwards).
  - Team activity this week counts **customer-facing activities only** (types that count as an interaction;
    internal meetings don't). Low = 1 or fewer.
  - By salesperson / By sales team: **red** when Closed Won is below today's pace (the share of the quarter gone)
    or coverage is under 1.8×; Need attention 5 or more is highlighted. The rule is written under the table.
  - Header: greeting with the first name, the date, quarter and week, and "Updated"; Salesperson and Sales Manager
    get the quick actions as header buttons, the Sales Head gets "Accounts to approve" and "Won deals without a PO"
    as header figures (each opens its filtered list).

### New notifications (proposed with the page)

- Account created (Fresh) → the owner's team managers, else every Sales Head. Account approved → its owner.
- Closed Won → Finance as well (a Draft order is waiting for the PO).
- Added as a contributor to an initiative → that person.

### Deferred: movement tracking

Forecast change since last week, deals that slipped a quarter or lost value, and new pipeline created need a
weekly snapshot of the open pipeline (a new table and a scheduled job). Not part of this proposal.

## Ask CRMpulse (AI assistant) (*decision 2026-12-11, Phase 1 built 2026-12-12*)

Ask a question in plain words and get the figures the screens show. Spec: docs/AI_ASSISTANT.md; question catalogue
and decisions: docs/AI_ASSISTANT_QUESTIONS.md.

- **Four switches, all needed**: `ASSISTANT_UI_ENABLED` (frontend `lib/app-config.ts`), `AI_ENABLED` (server `.env`),
  Administration → AI assistant "Allow users to use Ask CRMpulse" (`app_settings.assistant_enabled`, off by default,
  audited) and the role permission **Ask CRMpulse › Use** (`assistant.ask`; seeded for Administrator, Sales Head,
  Sales Manager, Salesperson). When any is off the menu entry, the sidebar quick ask (Ctrl+K) and the phone-bar icon
  are hidden and `/assistant` says it is not switched on; the API answers 503 / 403.
- **Routing only**: one model call per question chooses a question type and its parameters (strict schema, validated,
  one retry). **No CRM data is sent to the model**, only the question, the catalogue and configuration names
  (years, quarters, geographies, regions, classification values, lead sources and types). Figures come from the same
  services as the screens: S1 Sales performance (Sales Insights), S2 Pipeline (Sales / Revenue Pipeline), S3 Target
  vs achievement (the Target Achievement report), L1 Lead summary (Lead Insights), A1 Account snapshot (Account 360),
  H1 My summary (Home). Anything else, and every change to data, is "not supported" with example questions.
- **Visibility**: every answer uses the caller's scope (Work as included); a type needs its screen's permission too
  ("You don't have access to ..."). A person or account name outside what the caller can see is "not found", never
  someone else's figures; a choice sent back from a clarification is checked again. Accounts are shared reference
  data (any non-hidden account can be named); the deals and leads in a snapshot are the caller's visible ones.
- **Defaults**: sales value (revenue only when the question says revenue / billing), this quarter, the caller (a
  salesperson) or their team (a manager or head). Ambiguous names or a missing year ask back with choices.
- **Answer**: what it was understood as (chips), a one-line summary, tiles, up to two charts, at most 10 rows, and
  "Open in ..." the matching screen with the same filters (the Pipeline pages have no owner filter, so the link
  shows the caller's whole visible pipeline). Feedback (helpful / not, optional note) is stored on the question.
- **Limits and log**: at most `AI_MAX_QUESTION_CHARS` characters and `AI_RATE_LIMIT_PER_MINUTE` questions a minute
  per user; every question is logged in `assistant_queries` (text kept unless `AI_LOG_QUESTIONS=false`) and shown to
  administrators in the question log with 7-day usage. The model server being down is an answer ("temporarily
  unavailable"), not an error; the rest of CRM is unaffected.

## Claude connector (MCP server) (*decision 2026-12-13, built 2026-12-14, off; not for production before management approval*)

Lets Claude read CRM data as the signed-in user. Specification: docs/MCP_SERVER.md.

- **Unlike Ask CRMpulse, the results go to Claude (Anthropic).** Hence three switches, all off by default and all needed:
  `MCP_ENABLED` (server `.env`; off = the endpoints don't exist), Administration → AI assistant "Allow Claude connector"
  (`app_settings.mcp_enabled`, audited) and the role permission **Ask CRMpulse › Use from Claude** (`assistant.mcp`),
  which **no role has by default, not even Administrator**. The last two are checked on every call.
- **Read-only**, with the user's own visibility and screen permissions, as on the screens. "Work as" never applies: the
  connector acts as the person who signed in. Something outside their view is "not found".
- **Sign-in**: each user allows the connection on a CRMpulse page and can end it in the profile menu, **Connected apps**; an
  administrator can end all of them. Deactivating a user stops theirs at once.
- **Figures** are the ones Ask CRMpulse and the screens show. Lists return at most `MCP_MAX_ROWS` rows. Contact e-mail and
  phone only with `MCP_INCLUDE_CONTACT_DETAILS=true`; activity notes never.
- **Log**: every call is in the question log ("Claude connector") with the tool, its input and the outcome, never the result.

## AI agents (*decision 2026-12-13, built 2026-12-14, off; real data only after management approval or with our own model server*)

Specification: docs/AI_AGENTS.md. Two agents: **capture** (text or email → records) and the **weekly review** of open deals.

- **Switches**, all off: `AGENTS_ENABLED` and `MAIL_ENABLED` (server `.env`); Administration → AI assistant: capture, weekly review,
  email (audited); role permissions **AI agents › Create and update records from text or email** (`agent.capture`) and
  **› Weekly review** (`agent.review`), which no role has by default, not even Administrator.
- **Nothing is saved without the user's confirmation.** The agent only fills a draft. Confirming checks it again and saves
  it through the same rules, permissions and audit as the screens, all records or none.
- **Never by the agent**: delete, change of owner, Won / Lost / On hold, lines of an existing opportunity, attachments. It
  asks for mandatory fields the text doesn't give; it doesn't invent them.
- A possible duplicate needs the user's decision. A new account is created Fresh; its lead or opportunity waits in the
  draft until the account is approved, then the user is told and confirms.
- An unconfirmed draft expires after `AGENT_DRAFT_TTL_DAYS` (7). The text of closed conversations is deleted after 90 days.
- **Email**: only from active users of the allowed domains with a verified sender; replies go only to the sender.
- **Weekly review** (`REVIEW_DAY`, `REVIEW_HOUR`): never changes a record. A reason is kept only when its evidence is in the
  deal's data. Salespeople see their own deals, managers their reporting branch with a commentary whose figures come
  from CRMpulse. "Apply" opens the normal screen, filled in.
- Administrators see who used the agents, when and with what result, and in the question log the capture messages themselves
  unless `AGENT_LOG_TEXT=false`. Deal notes are never logged.

## Administration

Administrator-only: stage flows and their Sub-Stages (name, order, default probability, funnel code, mandatory-from flags, active;
delete when unused); lists (loss reasons, activity types with the interaction flag, activity purposes, lead
sources, lead types, business categories, contribution roles, contact roles, account types, hold reasons, sales
item categories, revenue streams, task templates, contact departments; contact roles carry the key-role flag);
financial years and the current one; currencies and rates to USD; settings (company name, inactivity threshold,
account stale after (days)). Geographies, regions and classifications on **Sales Structure**. *Decision
2026-11-28:* the Administration menu groups **User Management**, **Role Management**, **Sales Organization**,
**Corporate Teams**, **Data Visibility Profiles** (docs/user-access-data-visibility.md) and, since 2026-12-04,
**Bulk Ownership Transfer** (see Ownership transfer) and **User Access History** (below); who overrides the
probability and who plans targets are role permissions now, not settings.

## User Access History (*built 2026-12-04*, after the Project Governance "User Login Details" screen)

Administration screen `/access-history`, permission `admin.users` (same as User Management; no row scope: it is the
user directory, not sales data).
- **Last time active** per user = the last request in a valid session (`users.last_seen_at`, refreshed at most every
  5 minutes by `deps.get_signed_in_user`, so not one write per request), else the last sign-in. A session lasts
  `SESSION_TTL_MINUTES`, so the last sign-in alone understates who uses the app. Work as counts for the person at the
  keyboard, not the user worked as.
- **Sign-in log**: `user_activity_log` rows `auth.login` (with the method: password / entra / no_password),
  `auth.logout`, `work_as.start`, `work_as.stop` (with the person worked as). Sign-in rows carry no entity, so they
  stay out of a user record's change history. Logging starts with this release: earlier sign-ins are known only
  through `last_login_at`.
- Screen: tiles for active users in the last 24 h / 7 / 30 days and active users who never signed in (each filters
  the list); tab **Last access by user** (search, activity, role, status; most recently active first; sign-ins in
  the last 30 days; select a user for their log); tab **Sign-in log** (user, event, period: today / 7 / 30 / 90 days /
  all time; newest first). Server-side filters and paging (`GET /access-history/summary`, `/users`, `/events`).
- Deployed databases: `db/add_user_access_history.sql` (`users.last_seen_at`, log index).

## Ownership transfer (*decision 2026-12-04*)

When a salesperson moves or leaves, their accounts, leads and opportunities move to other people, with the history
kept. Changing the owner on a record's own edit screen and the **Bulk Ownership Transfer** screen
(Administration, `/ownership-transfer`) have **the same effect**: both call `services/ownership.transfer`.

- **Ownership history** ("from <date> to <date>, X owned this record"), table `ownership_periods`: one row per owner,
  with the reason and who made the transfer. Shown under *Ownership* on the record (opportunity and lead Timeline
  tab, account Change history). Records never transferred show one period from their creation date; earlier owner
  changes found in the audit log are rebuilt into the history and kept when the record is next transferred.
- **Effective date**: the new owner takes over on a chosen date (default today), not in the future and not before the
  current owner's period started (`422 EFFECTIVE_DATE_INVALID`). The previous period ends the day before.
- **Reason** required for every owner change, accounts included (`422 REASON_REQUIRED`); audited with the change and
  the effective date (`<entity>.update`, `changes.owner_id`; bulk adds `bulk_transfer` = the batch id).
- **Only open records move**: closed (Won / Lost) opportunities and converted / disqualified leads keep their owner,
  so credit stays with whoever closed them; same locks as the edit screens (`OPPORTUNITY_CLOSED`, `LEAD_CONVERTED`,
  `ACCOUNT_INACTIVE` ...). The bulk screen counts closed records but does not list them.
- **Rights per record** as on its edit screen: lead / opportunity need `<entity>.reassign` and the right to edit it
  (own branch, or `edit_all`); accounts need `account.edit` and the caller must be an account approver of the
  account's region (*2026-12-11*; the fallback approvers for a region with none). The new owner must be an active user.
- **Contributors**: a new owner who is a contributor on the opportunity is removed from the contributors (audited),
  instead of refusing the change.
- **Notifications**: an edit-screen transfer notifies the new and previous owner per record; a bulk transfer sends
  one summary to each new owner and to the previous owner.
- **Bulk Ownership Transfer** (permission `ownership.bulk_transfer`, Administrator and Sales Head by default): pick
  the person (inactive people included), a default new owner, the effective date and one reason; the screen lists
  their accounts, open leads and open opportunities (`GET /ownership/transfer/candidates`), each with why it can't
  move, if so. Every transferable record starts selected; any row can name its own new owner (several people in one
  go). `POST /ownership/transfer` is **all or nothing**: if any record fails, nothing is saved and the failures are
  listed (`422 TRANSFER_BLOCKED`, `errors`). At most 2000 records per type.
- Not moved with them: tasks, activities and customer orders keep their own assignee / salesperson.
- Deployed databases: `db/add_ownership_transfer.sql` (table + permission for ADMIN and SALES_HEAD).

## Export to Excel from grids (*requested 2026-12-08*)
- Every list and record grid has **Export to Excel**. List screens show it twice: in the page header and on the grid's
  own header row (both give the same file). The file holds **every row matching the screen's filters,
  search, tab and sort**, not only the visible page, as `.xlsx` with a title row and column headers.
- No new permission: a grid export reads through the screen's own list API, so permission and visibility are those
  of the screen. Reports and the Funnel Matrix export still need `report.export`.
- **Legacy ID** (*decision 2026-12-08*): an opportunity's Legacy ID is its Salesforce `Opportunity_number_new__c`. It
  is a column in the opportunity exports (list, funnel, pipeline and closed grids, reports, Funnel Matrix) and is
  **not shown on screen**; the list search still finds it.
- Limit 20,000 rows per file; above it the user is asked to narrow the filters.
- Not exported: grids that are entry forms (opportunity line items and contributors editors), Kanban boards, and the
  dashboard drill-down panels (their records are in the lists they link to).

## Audit & History

`user_activity_log` rows with `{changes: {field: [previous, new]}}` for every sensitive change (initiatives incl.
stages, values, probability, ownership, team, classifications, contacts; accounts; contacts; activities; tasks;
orders; targets; master data). `/history/{type}/{id}` follows the record's own visibility; master-data history
is Administrator-only. Initiative stage history additionally lives in `initiative_history`.

## Notifications (in-app only)

Initiative assignment, Closed Won, task assignment / reassignment; daily scans for tasks due tomorrow or overdue
and open Opportunities past their expected close date (deduplicated); the same job recalculates engagement.

## Out of scope (DOCX)

~~Salesperson transfer & exit (bulk reassignment)~~ (built 2026-12-04: Ownership transfer), quotations, marketing / campaigns, commissions and split credit,
ERP / finance synchronisation (orders are mapped to initiatives manually), contract lifecycle, approval workflows,
automated report distribution.

**Practice (2026-12-02).** Practice is captured again under Business Classification (header classification, optional)
next to Vertical; SBU, Service Offering and Product stay on the lines. Deployed databases: `db/add_practice_active.sql`.
**Practice on the lines (2026-12-05).** Practice is captured on each opportunity line (*Captured on* = Opportunity Line
Item), as in Salesforce; leads keep it on their header. `scripts/backfill_sf_practice.py` made the switch on the shared
database: each line imported from Salesforce took its own `New_Practice__c` (TIBCO, Oracle and Managed Services added as
inactive values; "Others" lines stay blank), other lines took their deal's header Practice, then the opportunity header
values were removed. Blank lines are filled as deals are edited. Fresh installs: `db/seed_deployment.sql`.

**Migrated Geography / Region (2026-12-05).** The Salesforce importer did not map Region; `scripts/backfill_sf_regions.py`
filled it from `Region__c` (countries CRMpulse lacked were added as inactive regions), then with `--legal-entity` from the
deal's Legal Entity where `Region__c` was blank (LLC → Oman, Fz-LLC → UAE, Inc → US, COE → India, QFC → Qatar,
PTE → Singapore, SDN BHD → Brunei). Inferred regions follow the booking entity, not the deal's country. Deals with neither
stay blank.

**Where a classification is captured (2026-12-02).** Each business classification has a *Captured on* setting in Sales
Structure: **Header** (once per opportunity, under Business Classification) or **Opportunity Line Item** (a pick on each
line, so values can differ line by line). SBU, Service Offerings and Product are always line-level (they have their own
line fields and rules) and cannot be changed. Any other classification (Vertical, Practice, a new one) can be either:
line-level values are stored in `opportunity_line_classification_values`, a mandatory one is required on every line, and
filters, bookings reports and targets split a deal's value over its lines' shares exactly as for SBU. The setting cannot be
changed once values are recorded at the old level (deactivate the classification and add a new one instead). Leads keep
their header classifications. Deployed databases: `db/add_classification_capture_level.sql`, then `db/add_practice_active.sql`.

**Classification Type (2026-12-02).** A classification can list the Type values its values may take (comma separated, in
its Edit drawer in Sales Structure); each value then records one in its own edit drawer (required there, and nowhere
else: it is master data, shown as a column in the values grid only). Product uses `IP,3rd Party`; the 12 IP products are
marked IP by the SQL update, the other products stay blank until edited. A Type still used by a value cannot be removed
from the list. Deployed databases: `db/add_classification_value_type.sql`.
