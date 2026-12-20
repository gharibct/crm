# UI redesign (blue-glass)

Source: UX team prototype `BCT-TPE/CRM` → `bct-crm-redesign/`, pinned at commit `8dc5219` (fetched 2026-11-23; was `0999596` on 2026-11-21, `c00bb2d` on 2026-11-20, `f154a4c` on 2026-11-18).
Since the first pin UX added `accounts.html`, `contacts.html`, `activities.html`, `tasks.html` and `targets.html`, and on 2026-11-23 `DESIGN.md` (their settled rules, Traditional Chinese) with a contrast change to `--t3` / `--danger`.
A read-only copy is in `design-ideas/bct-crm-redesign-2026-11/` (open `pipeline.html` etc. with `python -m http.server 5174` from that folder). It is a static prototype with fictional data: match the look and behaviour, never copy its code. Its `CHANGELOG.md` changes often; re-diff against upstream before each page.

Stack stays Tailwind v4 + shadcn/Radix. All design tokens live only in `frontend/src/app/theme.css`.

## Decisions
- Whole app is re-themed (not only the designed pages).
- Drawer vs full screen follows the UX design per screen.
- Feedback stays toast + `page-banner`; toast adopts the redesign style; `prominentCenterToast` flag (default on) in `lib/app-config.ts`.
- Native `<select>` is fine where it can be styled to match (spike: `appearance: base-select`); custom Radix Select only if it cannot.
- Save/Create are never disabled for missing required fields (warn toast, red marks, scroll to first).
- Leave-without-saving guard on edit/new forms.
- Lookup combos with a filter button (`FilteredCombo`: Account, Lead, Opportunity, classification values) show
  applied filters only as the count badge on the filter button; no "Filtered: …" line above the combo
  (user decision 2026-11-30).
- The initiative's Sales owner uses `UserCombo` (people in the same combo + filter-button control as Account), not
  the compact `ResourcePicker` (user decision 2026-11-30). List/dashboard filter bars keep `ResourcePicker`.
- Common UI is uniform across screens (user decision 2026-12-02): loading is `LoadingState` on the first load only;
  a filter, period, tab or page change keeps the old data on screen and, after 250 ms, shows the one app-wide
  loader in the centre of the window (`shell/global-loading-indicator.tsx`, user decision 2026-12-13; it does not dim
  or block the page). Background refreshes and typeahead lookups (`meta: { silent: true }`) show nothing; exports
  report through the banner. Never a per-screen overlay or spinner. Same for error / empty states, toasts,
  dialogs and section cards: reuse the shared part, never a screen-specific variant.
- Popup dialogs (`ui/dialog.tsx`): header and buttons are plain (no tinted band) and scroll with the content rather
  than staying frozen, in every dialog (user decision 2026-12-02).
- Opportunity record rail: the Next steps card is split in two (user decisions 2026-12-02). **Next step** shows the
  next step and follow-up; "Set next step & follow-up" edits both in place in the card (Save / Cancel), without
  opening the Edit page. **Next stage** shows what the current stage needs ("To reach …" checklist) and the
  Move to Next Stage button. The Account & team card is removed; a **Record** card shows Created and Modified with
  date, time and who.
- Opportunity New, Edit and View (Overview tab): every section is numbered (in page order) and collapsible
  (`FormSection collapsible`, native details/summary), open by default; Contributors and Lead Information start
  collapsed. Jumping to a missing field opens its section (user decision 2026-12-02).
  The "Record details" card is removed from View and Edit (duplicate of the rail's Record and Outcome cards).
- Opportunity record tabs: Overview, Revenue, Tasks, Activities, Contacts, Attachments, Timeline. No **More** menu
  and Stage history is renamed **Timeline** (user decision 2026-12-03; More added 2026-12-02). Sale Items tab hidden
  on View and Edit; Tasks next to Revenue (user decisions 2026-12-03). Same on the lead record (Overview, Contacts,
  Attachments, Change log, Activities, Tasks, Timeline) and the opportunity Edit page's disabled tab bar. The account
  record still keeps Activities and Tasks behind More (`Tabs variant="pill"` `more`, `shared/tabs-more.tsx`).
- Closed Won with lines still in hunt: the new opportunity's name offers one-click suggestions built from the old
  name (`<base> – Phase n+1`, `<base> – <first hunt line> +n`, `<base> – Remaining scope`) (user request 2026-12-02).

## Designed by UX
| Prototype page | Our route / view | Status |
|---|---|---|
| `pipeline.html` | `/sales/pipeline`, `/revenue/pipeline` (was `/dashboards/pipeline`, 2026-12-11) · `components/dashboard/pipeline*` | done 2026-11-20 (deviations below) |
| `performance.html` | `/sales/performance`, `/revenue/performance` (was `/dashboards/performance`, then `/<measure>/achievement`, 2026-12-11) · `components/dashboard/performance*` | done 2026-11-20 |
| `initiatives.html` | `/initiatives` · `components/initiatives/initiatives-view.tsx` | done 2026-11-20 |
| `initiative.html` | `/initiatives/[id]` · `initiative-detail-view` | done 2026-11-20; tab contents checked 2026-11-21 |
| `initiative.html&mode=edit` | `/initiatives/[id]/edit` · `edit-initiative-view` · `initiative-edit-layout` | done 2026-11-21 (record skeleton; notes below) |
| `initiative-new.html` | `/initiatives/new` · `new-initiative-view` | done 2026-11-20 |
| `accounts.html` | `/accounts` · `components/accounts/accounts-view.tsx` | done 2026-11-21, list page only (deviations below) |
| `contacts.html` | `/contacts` · `components/accounts/contacts-view.tsx` | done 2026-11-21 (deviations below) |
| `activities.html` | `/activities` · `components/activities/` | done 2026-11-21 (deviations below) |
| `tasks.html` | `/tasks` · `components/tasks/` | done 2026-11-21 (deviations below) |
| `targets.html` | `/targets` · `components/targets/` | done 2026-11-21 (deviations below) |

## Hidden menu entries
**Funnel & Performance Matrix** and **Activities** are not in the left menu for any user (user decision 2026-12-08).
The screens, permissions and APIs are unchanged; remove `hidden` in `lib/menu-config.ts` to bring one back.

## Designed by dev (pending UX design)
Screens with no UX design yet. Built only from theme tokens and the shared kit so a UX design can replace the feature view. Set status to `ux-replaced` when UX delivers.

| Route | View | Date | Status |
|---|---|---|---|
| Sales Insights (was Analysis Explorer) | `/analysis` · `components/analysis/` (`analysis-view.tsx`, `filter-panel.tsx`, `choose-filters-dialog.tsx`, `summary-table.tsx`, `records-grid.tsx`, `saved-views-menu.tsx`) | 2026-12-11 | dev-designed from the dashboard header, glass cards and the shared kit (the user's reference page gave the structure only, not its look): output `Segmented` row, styled after Sales Pipeline (2026-12-11: no zone headings; a "Showing" strip at the top with every applied selection, defaults included and styled alike, each removable (not the mandatory financial year); the financial year a single-choice radio list; the "Show" choice (Revenue / Weighted Pipeline / Sales Value / Sales Count) in its own card (title only, no hint) directly above the KPI boxes; filter groups list active values, with one "Inactive" option at the end standing for all inactive ones (like "Not set"); card title just "Summary by"; using the same soft switch as "Summary by" (`soft-switch.tsx`); no subtitle under "Summary by"; deals grid 10 rows a page; total on a tinted card like the forecast hero, quarter tiles with a size bar), left filter panel (220px, one sticky glass card, small uppercase group labels, 12px values, quarters / statuses / months in a grid) of collapsible groups (every value listed, unavailable ones disabled, tick boxes without figures, long lists scroll with search, Choose filters dialog; plain sales wording, 2026-12-11), removable chips, KPI tiles (total with last year's figure, Q1–Q4, no up / down indicators, click to include / exclude), summary table with a compact "Summary by" switch beside its title (soft track, chosen group raised; as design-ideas/analysis-01.png; no dropdown), Q1–Q4 / Total / Share columns with a Total line (no trend) and the target overlay, opportunity grid with Export to Excel, Saved views menu |
| Ask CRMpulse | `/assistant` · `components/assistant/` (`assistant-view.tsx`, `ask-box.tsx`, `answer-card.tsx`, `answer-tiles.tsx`, `answer-chart.tsx`, `answer-table.tsx`, `clarify-card.tsx`, `status-message.tsx`, `recent-questions.tsx`) | 2026-12-12 | dev-designed from PageShell, glass cards and theme tokens (docs/AI_ASSISTANT.md 9.3): ask box card (grows to 3 lines, example chips), answers newest first as glass cards (question · type · time, "Understood as" chips, summary, tiles 2/4 per row, Recharts charts two side by side with token colours and a tick for the target, compact table ≤ 10 rows, Open in … / Copy / helpful–not helpful footer), recent questions in a right rail (≥ xl) or a collapsible card |
| Ask CRMpulse quick ask | sidebar foot "Quick ask" (Ctrl+K / ⌘K) · `components/assistant/assistant-launcher.tsx`; phone bar sparkle icon | 2026-12-12 | dev-designed: a nav-row button beside Notifications (icon only on the rail) opening the shared right drawer with the ask box and the latest answer, "Open full page" at its foot |
| Claude consent page | `/oauth/consent` · `components/oauth/consent-view.tsx` | 2026-12-14 | dev-designed: one centred glass card without the app shell: app mark and environment pill, who wants to read, where access goes and who is signed in (`InfoList`), what it may do, Deny / Allow at the right. A warning note when a program on the computer asks; refusals and expired requests in `EmptyState`, with Allow disabled |
| Connected apps | profile menu · `components/shell/connected-apps-dialog.tsx` | 2026-12-14 | dev-designed: dialog listing the user's Claude connections (connected, last used) with Disconnect (confirmation); the menu entry shows only where the server offers the connector |
| Draft card, My drafts | `/assistant` · `components/agents/` (`draft-card.tsx`, `my-drafts.tsx`) | 2026-12-14 | dev-designed from the Ask CRMpulse answer card (docs/AI_AGENTS.md 6.7): one block per record with its values, defaults marked, missing fields and choices in place, Confirm and Cancel at the foot; My drafts lists the open ones from web and email |
| Create from text | Leads, Opportunities, Accounts, activity timelines, Ask CRMpulse · `components/agents/create-from-text.tsx` | 2026-12-14 | dev-designed: secondary button beside New, right drawer with a text area and the draft card; "Complete in CRMpulse" opens the normal form, filled in (`draft-prefill.tsx`) |
| Split revenue, Revenue impact | Opportunity Revenue tab, Edit page, Change stage · `components/opportunities/` (`revenue-plan-drawer.tsx`, `revenue-impact.tsx`) | 2026-12-17 | dev-designed: Split revenue is a wide right drawer (`FormDrawer wide`: up to 960 px, on the page background) laid out like the account form with numbered section cards, no summary rail (user, 2026-12-17) (line combo, Recurring / Milestone-based option cards, no description column; Recurring: milestone type, frequency combo, From date and number of periods in one row, then a "Revenue Split" card with the rows (type read-only, editable date and amount, a reset each); Milestone-based: a toolbar above the grid (Split by % / Amount in the grey switch used on Sales Insights, number of milestones + Add rows for blank rows, Split Line Amount equally), then the table with a milestone type combo per row; the total against what the line can schedule); Revenue impact is a live "Revenue impact" card below the fields being changed (no popup, user 2026-12-17): in the Value & forecast drawer (the Overview card's pencil opens a wide right drawer), in the line drawer (a saved record's Add / Edit line: wide right drawer that saves the line at once, Remove line in the footer); the Overview Lines card has no pencil: per-line Edit beside Drop / Restore, Add Opportunity Line always shown, and a Revenue column (Manual, or System <amount> with the row in the warning wash) instead of Description and under Value & forecast on the Edit page; Change stage keeps it as its second step (Back / Apply). Per line, each row's old date / amount → editable new value with a reset, the line's scheduled total |
| Weekly review | `/weekly-review` · `components/agents/` (`weekly-review-view.tsx`, `deal-review-card.tsx`, `commentary-card.tsx`) | 2026-12-14 | dev-designed from PageShell and glass cards: My deals / My team; risk badge, reasons with their evidence, suggestions with Apply, Dismiss and feedback; the manager view starts with the commentary. The menu entry shows only where the review is available |
| Administration → AI assistant → AI agents, email, conversation log | `/admin` tab · `components/admin/agents-cards.tsx`, `agent-conversations.tsx` | 2026-12-14 | dev-designed like the Ask CRMpulse card: switches, model, mailbox status, last review with Run now (confirmation), pilot numbers as Excel; the log shows metadata only |
| Administration → AI assistant → Claude connector (MCP) | `/admin` tab · `components/admin/mcp-card.tsx` | 2026-12-14 | dev-designed like the Ask CRMpulse card above the question log: server flag, environment, connector URL with copy, active connections, switch (confirmation), Revoke all (confirmation). The question log gains an "Asked in" column and filter |
| Administration → AI assistant | `/admin` tab · `components/admin/assistant-tab.tsx` | 2026-12-12 | dev-designed from the Administration kit: server configuration (read-only info list, Test connection with the route JSON), the switch (checkbox + confirmation), 7-day usage tiles, question log (filter toolbar: status, type, user, period; register table, paging) |
| Lead Insights | `/lead-insights` · `components/lead-insights/` (`lead-insights-view.tsx`, `lead-records-grid.tsx`) on Sales Insights' `components/analysis/` kit (`filter-panel.tsx`, `summary-table.tsx`, `saved-views-menu.tsx`, `insight-parts.tsx`) | 2026-12-11 | dev-designed from the Sales Insights layout; replace when UX delivers |
| Region account approvers | Sales Structure > Regions · `components/sales-structure/sales-structure-view.tsx` (region drawer, Regions table); account approval bar `components/accounts/account-approval-bar.tsx` | 2026-12-11 | dev-designed: an "Account approvers" section in the region drawer (people search to add, removable name chips, as in the Corporate Team drawer); an "Account approvers" column on the Regions table ("None: Administrator approves" when empty); on an approver's own new account the bar shows Approve enabled and no Send for approval |
| Stage flows | Administration → Sub-Stages (`admin-view.tsx`: `StageDetail` flow picker, `FlowDrawer`); `components/sales/flow-select.tsx` on New lead / opportunity, Change stage and Convert | 2026-12-11 | dev-designed from the kit: a "Stage flow" select above the sub-stage grid with Edit flow / Add flow (right drawer: name, description, active, make default); the record forms and stage dialogs show a "Stage flow" select only once a second active flow exists |
| L0 / L0-X split | Pipeline, Performance, Home quarter card and people table, Sales Targets drawer (`lib/funnel-levels.ts`) | 2026-12-11 | dev-designed: funnel levels labelled by code (L0, L0-X, L1, L2, L3) with hover hints instead of the prototype's Closed won / Commit / Best case / Pipeline; L0-X is its own bar segment in the new `forecast-won-x` token (a lighter shade of `forecast-won`) and its own column / legend item |
| Funnel & Performance Matrix | `/sales/funnel-matrix`, `/revenue/funnel-matrix` · `components/dashboard/funnel-matrix-view.tsx`, `funnel-matrix/pivot-table.tsx`, `components/reports/report-table.tsx` | 2026-12-02 | dev-designed from the dashboard header, glass cards and pill tabs: control card, summary pivot, deals grid with Excel export |
| Opportunity Revenue tab: scheduled vs not yet scheduled | `/opportunities/[id]` Revenue · `components/opportunities/opportunity-delivery-tabs.tsx` | 2026-12-16 | dev-designed: system rows are hidden; the footer shows the scheduled total and, in muted text, "X not yet scheduled (reports count it in the expected close quarter)"; Add revenue requires a line (preselected when there is one) |
| Inline section editing (Overview cards) | `/opportunities/[id]`, `/leads/[id]`, `/accounts/[id]` Overview · `components/forms/section-edit.tsx` (`useSectionEdit`, `SectionEditButton`, `InlineSectionForm`), section mode of `opportunity-page-form.tsx`, `lead-form-view.tsx`, `account-page-form.tsx` | 2026-12-03 | dev-designed (user decision): every Overview card has a pencil in its heading (a lock with the reason when unavailable); pressing it turns only that card into the Edit page's fields for it, with Cancel / Save at the card's foot. One card at a time (the other pencils say why); unsaved input triggers the leave guard and survives a tab switch (Overview stays mounted). Only the card's fields are checked and sent. Pencils follow the Edit page's locks: view-only / closed / converted / disqualified records; an opportunity on an Inactive account keeps only BANT, Business classification and Contributors; an account's Ownership and Strategic are approver-only, its Organisation too once Approved. Opportunity Lead information has no pencil. The lead Overview gained The lead and Next step cards so every field is editable there. The header's Edit button was removed (user decision 2026-12-03); the Edit page routes stay for later. The opportunity rail's Next step editor shows the stage's suggestions, as the Overview card does |
| Exchange rate and USD values | New / Edit opportunity, line dialog and lines table, Revenue tab, Closed Won dialog, lead form and Convert dialog | 2026-12-08 | dev-designed with the shared form kit: read-only "Exchange rate to USD" beside Currency, an editable USD field next to each value, a USD column in the lines and revenue tables; none of it for USD records |
| Account record | `/accounts/[id]` · `components/accounts/account-detail-view.tsx` | 2026-11-21 | dev-designed |
| Account new / edit | `/accounts/new`, `/accounts/[id]/edit` · `components/accounts/account-page-form.tsx` | 2026-11-24 | dev-designed from the initiative New page (user decision: full page, not a drawer): numbered section cards, preview + "Needed to create" rail, sticky save bar with unsaved-change count, leave guard; after Create the new account opens in edit mode (user decision 2026-11-24) |
| Contact record | `/contacts/[id]` · `components/accounts/contact-detail-view.tsx` | 2026-11-21 | dev-designed; reworked 2026-11-24 like the account record (Overview, tabs, ⋯ Change history, bottom status bar) |
| Contact new / edit | `/contacts/new`, `/contacts/[id]/edit` · `components/accounts/contact-page-form.tsx` | 2026-11-24 | dev-designed from the account form (user decision: full page, not a drawer); opens in edit mode after Add contact |
| Leads list | `/leads` · `components/leads/leads-view.tsx` | 2026-11-27 | dev-designed (Leads split out of Sales Initiatives); rebuilt 2026-11-29 like the Opportunities list: filter row, one glass card with status pill tabs and counts, "need attention" chip, sortable headers (name, stage, value, next step), two-line rows with Lead pill + sub-stage, owner avatar with manager, redesign pager |
| Lead record | `/leads/[id]` · `components/leads/lead-detail-view.tsx`, `lead-dialogs.tsx` | 2026-11-27 | dev-designed from the opportunity record: Convert to opportunity / Disqualify / Change stage dialogs, tabs |
| Lead new / edit | `/leads/new`, `/leads/[id]/edit` · `components/leads/lead-form-view.tsx` | 2026-11-27 | dev-designed: full page, sticky save bar, leave guard; 2026-11-29 laid out like the account / opportunity forms: subtitle, numbered section cards, rail with a live preview and the "Needed to create a lead" checklist (click scrolls to the field) |
| Opportunity line items | New and Edit "Opportunity Lines - What we are selling?", read-only on Overview (Line items tab removed 2026-12-01) · `components/opportunities/line-items-editor.tsx`, `components/forms/classification-value-combo.tsx` | 2026-11-29 | dev-designed (decisions 2026-11-27 and 2026-11-29): one table on both the New page and the record (#, Type pill Product / Service, SBU, Service Offering / Product, Description, Value; footer "Total = estimated value"); "Add Opportunity Line" (renamed 2026-12-01) and a pencil per row open a popup with the line's fields two per row (Type toggle, SBU, searchable offering / product, description, value; Remove line with confirmation). Qty × price, revenue stream, ARR, remarks and the inline revenue schedule are gone (2026-11-29) |
| New opportunity sections | `/opportunities/new` · `components/opportunities/opportunity-page-form.tsx`, `contributors-editor.tsx` | 2026-12-01 | dev-designed (user decisions 2026-12-01): no account card under the Account field; section 3 "Opportunity Lines - What we are selling?" (primary "Add Opportunity Line"), 4 Value & forecast; always-open "Business Classification" (Geography, Region, Business category, Vertical, Description / remarks) and "Contributors" (read-only table # · Contributor · Role · edit, primary "Add Contributor", popup with person + role, Remove), then "Lead Information" (lead type and source), collapsed by default |
| Opportunity Sale Items tab | `components/opportunities/opportunity-delivery-tabs.tsx` (`SaleItemsTab`) | 2026-11-29 | dev-designed: glass card with "Add sale item" (disabled with the reason before L1, when lost or the account is Inactive), table lock / edit (first column, user decision 2026-12-03) · # · Opportunity line (All or "n · what") · Item type · Qty · Price · Value · Remarks; footer compares the total with the estimated value; popup two per row (line, item type, quantity, price, value with a "Quantity × price" suggestion, remarks; Remove with confirmation) |
| Opportunity Revenue tab | `components/opportunities/opportunity-delivery-tabs.tsx` (`RevenueTab`) | 2026-11-29 | dev-designed: glass card with "Add revenue", table lock / edit (first column, user decision 2026-12-03) · Line · Revenue (description + remarks) · Type · Period (label + Month / Quarter) · Status pill (Projected info, Confirmed warning, Recognized success) · Value; footer Estimated value · Projected revenue · matches / below / above; popup two per row (line, revenue type, description, year, Month / Quarter toggle + period, value, status, remarks; Salesforce milestone and payment term shown read-only) |
| Change stage picker | Lead and Opportunity Change stage dialogs · `components/sales/stage-picker.tsx` | 2026-11-27 | dev-designed (user request: replace the stage dropdown): every stage as a tile in journey order like the record's stage bar (passed ticked, current marked Now, chosen highlighted, bar from current to chosen, amber when moving back); Closed Won / Lost in a separate "Or close it" row |
| Home | `/home` · `components/home/` | 2026-12-03 | **UX design** `home.html` (upstream `437d3ef`, 2026-11-30), three views: greeting header without the pill, "Updated" ending the subtitle; Salesperson / Sales Manager "Record something now" as header buttons (New opportunity, New contact, New task, primary Log activity last), Sales Head "Waiting on you" as header KPIs; tinted quota card with target marker and five figures; By salesperson / By sales team table (avatar + name, red = won below today's pace / coverage under 1.8×, 5+ need attention highlighted, phone list); 64px list rows, at most 4, no "View all" footers (record names still open the record); task tick keeps the row as Done with Undo (completion sent after the 5 s Undo window, as Completed is final) |
| Orders | `components/orders/` | – | planned |
| Reports | `components/reports/` | – | planned |
| Sales structure | `components/sales-structure/` | 2026-11-23 | Sales Teams tab and geography / region Heads removed 2026-11-28; Sales Classifications tab dev-designed (list + detail: `classification-panel.tsx`; read-only values grid, add/edit value in a right drawer); other tabs planned |
| Administration | `components/admin/admin-view.tsx` | 2026-11-23 | dev-designed like Sales Classifications: list + detail (`shared/list-detail.tsx`) for sub-stages by Main Status and configurable lists by category; read-only paginated grids that never scroll (`forms/paged-grid.tsx`); every add / edit (sub-stages, list values, financial years, currencies, settings) in a right drawer (`forms/form-drawer.tsx`) |
| User Management | `/users` · `components/users/` | 2026-11-28 | 2026-11-29: on the shared page frame (Administration crumb, title as in the menu, Add user in the header), filter row, table edge to edge in a glass card with name + email as one person cell and the redesign pager; the add/edit drawer gained a "Data visibility" section (user type, Sales Organization, reporting manager via the people picker limited to the organization, Data Visibility Profile) and the list a User type column |
| Role Management | `/roles` · `components/access/roles-view.tsx` | 2026-11-28 | dev-designed like Administration: list + detail (role facts, then a permission matrix grouped by screen with ticks); add / edit in the right drawer with a checkbox per permission and "all" per screen |
| Sales Organization | `/sales-organizations` · `components/access/sales-organizations-view.tsx` | 2026-11-28 | dev-designed: list + detail (the reporting hierarchy fills the detail area; the organization facts (code, Sales Head, Sales Users, status) and its Edit action open in an "Organization details" popup from the hierarchy card header, with an Inactive badge kept beside the title; the hierarchy is an org tree: summary pills (people, levels, managers), Expand all / Collapse all, one card row per person with collapse toggle, initials avatar (Sales Head solid brand with a crown, on a tinted card), name, job title · role, Inactive badge, Data Visibility Profile pill and direct / whole-team count, connector lines from each manager's avatar to the reportees, row actions (Add reportee, edit, remove) always shown; Organization details and Add user are secondary buttons, siblings sorted by name; per row "Add reportee" (add drawer with that person defaulted as Reports to; disabled for inactive users / organization), edit (reports to, Data Visibility Profile) in the right drawer and remove with confirmation, disabled with the reason for the Sales Head and users with reportees; "Add user" drawer: user picker limited to unclassified / other-org Sales Users); add / edit organization (code, name, Sales Head picker, status) in the right drawer |
| Corporate Teams | `/corporate-teams` · `components/access/corporate-teams-view.tsx` | 2026-11-28 | dev-designed: list + detail (facts, member chips); add / edit in the right drawer, members added with the people picker limited to Corporate Users and removed from chips |
| User Access History | `/access-history` · `components/access/access-history-view.tsx` | 2026-12-04 | dev-designed: page frame (Administration crumb); KPI row (active today / 7 days / 30 days / never signed in; each tile filters the list); underline tabs "Last access by user" (filter toolbar: search, activity, role, status; register table with person, role, status badge, last active as "12 min ago" with the exact time on hover, last sign-in, sign-ins in 30 days; row opens the user's log) and "Sign-in log" (toolbar: user picker, event, period; table when / user / event / details); glass panel, pager, Empty with Clear filters |
| Bulk Ownership Transfer | `/ownership-transfer` · `components/ownership/bulk-transfer-view.tsx` | 2026-12-04 | dev-designed: page frame (Administration crumb); a "Transfer" card with Transfer from (people picker, inactive included), Default new owner, New owners take over from (date, bounded by the selected records' owner-since) and Reason, two per row; then the person's records in one card with Accounts / Leads / Opportunities tabs (counts) and a search, a table per tab (select checkbox, record name + code, account, status / stage, value, owner since, New owner picker per row with "Default: <name>" placeholder), blocked rows disabled with the reason, a lock note counting closed records kept; sticky action bar "n selected · to n people" + Transfer, then a confirmation listing what goes to whom; failures from the server marked on their rows. Records also show an "Ownership" history list (`components/shared/ownership-history.tsx`) and the edit forms a "New owner takes over from" date (`components/forms/owner-effective-date.tsx`) |
| Data Visibility Profiles | `/visibility-profiles` · `components/access/visibility-profiles-view.tsx` | 2026-11-28 | dev-designed: list + detail (facts, then a "Data access" card with one tile per dimension: Geography & region, then each Sales Structure classification in order, showing All / n selected / None and the granted names as chips, "+n more" past 8); add / edit in the right drawer: profile fields, an "All sales data" card, then one collapsible row per dimension with a count badge; opening a row shows "All <dimension> (including ones added later)", a search box, Select shown / Clear and the checklist (geographies with their regions indented; ticking a geography covers and locks its regions). Redesigned 2026-12-04 when profiles were extended to every dimension |
| Notifications, Login | `components/notifications/`, `components/auth/` | – | planned |

**Grid export buttons (dev-designed, 2026-12-08).** Where UX shows no export, an outline "Export to Excel" button sits with the grid's other actions: the page header on list screens, the card header on dashboard and record grids, the filter toolbar's right end on User Access History. List screens repeat it on the grid's own header row (user decision 2026-12-08): the card's tab / view row, else `GridExportBar`.

## Consistency pass (2026-11-29)
Dev-designed and admin screens brought in line with the UX-designed ones through the shared kit:
- **Page header:** `PageShell` (every non-dashboard list / admin screen) uses the `DashboardHeader` look: breadcrumb in
  the 26px page pill, light 34px title with tight tracking, actions bottom-aligned beside the title (they no longer
  wrap under a long subtitle).
- **Table headers:** one style for every table (the `thead` rule in `globals.css`); the old uppercase band overrides
  are gone from the register table, Tasks, Orders, the report viewer, Sales Structure and the compact opportunity table.
- **Section tabs:** Administration and Sales Structure use the redesign pill tabs (`PillTabs`), as Targets and Leads.
- **Stage pill:** `StageBadge` has the sub-stage pill shape (20px, small radius, outlined) with the configured colour
  as a dot.

## Data gaps and deviations
Numbers the prototype shows that the backend may not produce are listed here (and asked about), never invented.

Pipeline & forecast (2026-11-20):
- **Over-90 KPI:** the prototype counts deals "over 90 days *in stage*"; we keep the recorded decision 2026-11-04,
  **open over 90 days** (since creation), for the KPI and the third table tab. Days in stage over 90 is still the
  "90d +" column of the Days-in-stage card. The prototype's money badge on that KPI is not shown (the API reports a count).
- **Dot map:** the prototype's map covers its fictional Middle East / India / SE Asia. Ours is a world dot map built
  the same way (world-atlas 110m, ISC) in `lib/world-dot-map.ts`, with regions US, MEA and APAC; `lib/geo-map.ts` maps a
  geography code to a region. A geography without a region shows as a chip under the map.
- **Teams have no geography** in our structure, so team rows carry no geography sub-label.
- **Owner filter** uses `ResourcePicker` inside the pill (CLAUDE.md: never a native select for people).
- **More filters** also holds Region and the active classifications (our dashboards filter by them); Geography is
  single-select (the backend filter is single-valued).
- **Export** stays the Excel "open pipeline" report, not the prototype's CSV of the drilled list.
- No breadcrumb on this page: the prototype's header (page pill + greeting) replaces it.
- Tooltips use the browser `title` (no custom hover card yet).

Accounts list (2026-11-21):
- **Owner column** has no team line: an account has an owner but no sales team in our structure.
- **Filters** (user decision 2026-11-24, overrides the design's row): search, Lifecycle, Account status and
  Engagement always on the row; More filters holds Owner (`ResourcePicker`), Geography and Region. The list
  opens on Lifecycle = All, Status = All, Engagement = Active. These three are always shown as "Showing:" chips,
  "All" included ("Lifecycle: All" has no remove button); removing a set chip makes it "All". Reset returns to
  the three defaults. The "All accounts" tile is active on launch.
- **Rows per page** fit the window (`useFitPageSizeBelow`, user decision 2026-11-24): the page never scrolls as
  well as paginating, so the count follows the space left under the tiles and changes on resize.
- **Lifecycle tag** covers all four of our states (Prospect, Lead, Opportunity, Customer); the design shows two. The
  line under it is the account status when not Approved, else engagement.
- **Attention chips** include "Waiting for approval" (our third rule); all chips are amber as designed.
  "Last interaction" turns red on the backend's quiet-account rule, not the prototype's fixed 60 days.
- **Quick actions** are Edit (opens the account edit page) and New sales initiative, as designed. Log activity moved
  off the row; it stays on the account record. The table's totals footer is gone (not in the design); the
  confirmed-orders note is the Customer value header tooltip.
- The account name links to the record (the prototype has no account record page). Account record, contact pages
  keep their pre-redesign layouts.

Contacts (2026-11-21):
- **Coverage tags** per account card show one tag per configured key Contact Role (the design shows one, "Decision
  maker"); coverage is the server's (Active contacts at the account), so it holds when filters hide people.
- **Group count** reads "N contacts", or "N on this page" for a group at a page edge that may continue (we page on
  the server, so the account's full count isn't on the page).
- **User decisions 2026-11-24 (override the design):** By account stays the default view, each account row tinted
  with its contact count, each person with an Edit action; KPI tiles (shared `components/shared/scope-tiles.tsx`,
  as on Accounts) replace the "no decision maker" banner; the view switch sits on the "Showing:" line; the side
  panel is gone (a row
  opens the contact record); the filter row is Account lifecycle, Account status, Account engagement, Contact
  status and Role, with always-shown "Showing:" bubbles and Engagement = Active on launch, like Accounts; List rows
  fit the window (`useFitPageSizeBelow`), By account pages 5 people.

Activities (2026-11-21):
- **Colours:** the eight `--act-*` type hues are in `theme.css` (`--color-act-*`), replacing our five activity tokens;
  every timeline (page and record tabs) uses them through `activity-type-style.ts`.
- **Composer:** Log opens the Log activity drawer with type, context and notes filled in (review A9), instead of
  adding the entry straight away; the drawer checks the required fields (when, purpose, subject).
- **Timeline title** stays the review A2 title (type + people met, e.g. "Call with Layla Nasser"); the subject is
  the tooltip. An "Upcoming" block (planned activities) sits above This week. "Show older" pages on the server.
- **Tiles** are server figures for the chosen Mine / My teams / Everyone (other filters don't apply).

Tasks (2026-11-21):
- **Table sort** is on the server (new `sort` parameter on `GET /tasks`, open tasks first); the grouped board and the
  quick-add row are gone (docs/REQUIREMENTS.md, Tasks page).
- **Assigned to** shows "by X" under the name; the prototype also shows the person's function, which our users
  don't carry.
- **Task panel** stays the shared task drawer (also opened from records and the Log activity drawer), restyled as
  the side panel: kind / title / status chips header, Cancel-then-primary footer (right-aligned, UX 2026-11-23). It keeps our extras: title
  templates, usual-assignee hint, due presets, attachments and history.

Targets (2026-11-21):
- **Edit** opens our target row drawer (read-only view from the name), not the prototype's four-field dialog in $K;
  the drawer already enforces who may plan which dimension. Since 2026-11-23 targets are **monthly** (user decision;
  the prototype is quarterly): the grid keeps the designed Q1–Q4 columns as sums of months, and the drawer holds the
  twelve months grouped by quarter, with an annual figure and "Split equally" to fill them.
- **Dimension tabs** come from the structure: Geography, Region, Salesperson, then each active classification.
- **% colours** follow the design (green from 90%, amber from 50%, red below) on the quarter cells and the row %.
  "Won" figures link to the Closed Won initiatives behind them. 10 rows per page on the server.

Account and contact records (dev-designed 2026-11-21): the initiative record's skeleton, shared through
`initiatives/record-parts.tsx` (`RecordBackBar` with its list, `RecordHeader`, `TitlePill`, `RecordNotice`).
- **Account:** back bar "‹ Accounts · ACC-…", title with lifecycle / status · engagement / Strategic pills, notices
  (Fresh, Inactive, quiet-account nudge), a summary card of four facts (customer value, open pipeline, open orders,
  won this FY), pill tabs, and the rail (tinted "Record something now", account details, order value by FY).
  Initiatives tab = the Sales initiatives list table (sortable, paged); Contacts tab = the Contacts list rows;
  Tasks tab = the Tasks table (open first, closed included); Activities / Attachments = the shared cards. Orders
  keeps the order list until the Orders screen is designed.
- **Contact:** back bar "‹ Contacts · CON-…", title with status and role chips, Email / Call / Edit, pill tabs
  (Interactions = the shared timeline for this person, Audit, Attachments), rail with contact details (and the
  department / email-domain checks) and the initiatives the viewer may see.

## Open questions for UX
1. Timeline for the screens above.
2. Inter font licence / self-hosting.
3. "Drop the page-label pill" (pending in their changelog).
4. Is the dot-map (`region-map.js`) wanted on Pipeline?

## Progress (2026-11-18)
Done, with `tsc`, `lint`, `build` and `pytest` (205) clean:
- **Tokens:** `theme.css` re-pointed to the blue-glass palette; added type scale, radius, shadow, glass and gradient tokens. Inter replaces Geist. Text sizes `text-[Npx]` swept to scale tokens (13px became `text-sm`).
- **Shell:** glass sticky header (removed 2026-11-23, see below), glass sidebar with collapse, icon rail at 769-1100px and phone drawer (`stores/ui.ts`, `hooks/use-media-query.ts`), canvas gradient background.
- **Kit:** `DateField` (calendar popover, fiscal-quarter and Tomorrow/Next-week shortcuts, keyboard) used by every `<Input type="date">`; `AppToaster` (glass top-centre, `PROMINENT_CENTER_TOAST` flag in `lib/app-config.ts`); `useLeaveGuard`; `Money` (unit half-size on baseline); date format `18 Nov 2026`; native select picker styled with `appearance: base-select`.
- **Behaviour:** initiative create/edit never disables Save/Create for missing required fields (warn toast, red marks that clear when filled, scroll to first); "Create & add line items" removed.
- **Pages:** all screens pick up the new look through tokens and the card/table/button restyle. Dashboards use `Money`, hatch for the pipeline segment, display-size hero number.

Page pass 1 (same day), also clean: page-name pill on list pages; sticky glass back bar on record pages (3+ crumbs); sticky glass filter bar; Segmented as midnight pills; dialogs and popovers on the card radius; neutral slate/white utilities swept to tokens; Pipeline hero now has a progress ring, a hatched unfilled bar and seamed segments.

Not done yet (needs a browser pass with the UX prototype side by side):
- Remaining page-level differences on Initiatives list, record, New, Pipeline and Performance (fixed-slot header KPIs, lifecycle dash tooltip, kanban/funnel recolouring, Performance ring/cards). These need the side-by-side visual pass.
- Dev-designed screens below keep their existing layouts, restyled by tokens only.
- Unverified visually: `base-select` list styling, glass blur performance, leave-guard back-button behaviour, funnel band text contrast.
- Fiscal start month is a constant in `lib/fiscal.ts` (April), not read from the backend.

Sales performance, Sales initiatives (2026-11-20):
- **Shared kit:** `components/shared/glass-kit.tsx` (card, zone head, pill tabs, sortable header, pager, person),
  `components/shared/page-header.tsx` (page pill, title or greeting, KPIs or actions); dashboard-only parts in
  `components/dashboard/shared/` (filter row, drill panel shell, ring gauge).
- **App-wide restyles that came with these pages:** `FilterToolbar` is the pill row (glass when stuck, More
  filters in a popover with a count of the ones set, midnight removable chips); `Button` is pill-shaped (primary
  midnight, outline = secondary, ghost); record pill tabs; sticky action bar is the frosted `.ed-bar`; status
  pills and funnel colours use the redesign values.
- **Initiative list:** sorting moved to the column headers (default value, largest first; Next step sorts by
  follow-up date, undated last); the row Edit quick action is gone (the design has none; Edit is on the record);
  page size 10. Kanban keeps drag-to-change-stage and the "every sub-stage" grouping (not in the design).
- **Record:** Create customer order and Follow-on moved into the ⋯ menu as in the design. Copy link was removed from the ⋯ menu (user decision 2026-12-03). A Closed Lost record's
  steps mark every earlier stage as passed (the design marks only those reached; that needs stage history).
  Overview departs from the prototype (user decision 2026-12-01): it shows everything captured on the New page in
  the New page's order (account & ownership, opportunity lines, value & forecast, next step, BANT, business
  classification, contributors, lead information), then Record details (created, modified, hold, outcome, orders).
  Tab contents follow the prototype (checked 2026-11-21): Line items (table with total, empty state with Add line
  items), Buying committee (role pills, last interaction, call / email / Log activity, account-contacts note),
  Activity timeline (type tabs, period blocks), Tasks (count line, quick-add row, grouped list), The journey so
  far (three tiles, Road / List) and Attachments (drop zone). Extras kept: "More options" on the Tasks quick-add
  (opens the task drawer) and an email shortcut beside Call on the committee.
- **Edit** (2026-11-21): the record skeleton as designed: summary card with stage steps (display-only; Change stage
  links to the record's dialog), value locked with "Edit line items", probability and expected close as inputs,
  other tabs disabled, What we're selling / Deal details / BANT cards, Next steps and Account & team in the rail,
  cyan dot on changed fields and the save bar's "N unsaved changes" list (old → new). Extra over the design: a
  "Was …" line under each changed field and the reason a save is blocked in the bar.
  Reworked 2026-12-01 (user decision: View and Edit look alike; departs from the design's inputs in the summary bar):
  the summary bar is the View page's (stage steps + read-only facts); the Overview has unnumbered cards in the New
  page's order with inputs: Account & ownership, Opportunity Lines (same table and popup as New, saved with Save
  changes; no Line items tab on View or Edit), Value & forecast (value locked as the sum of the lines, expected close, probability,
  override reason), Next step, BANT, Business Classification, Contributors (table + popup), Lead Information
  (collapsed), then Record details. No stage card on View or Edit (the stage changes through Change stage). The rail
  shows only what the next stage needs.
- **Performance:** quarter bars show each quarter's own target (the prototype uses one figure for all four);
  closed list sorts by name / value / closed date (new `sort` param).

Gates (2026-11-23), after the 2026-11-20/21 page rebuilds: `pytest` 207 passed, `tsc --noEmit`, `lint` and
`build` clean.

Upstream sync to `8dc5219` (2026-11-23), desktop items applied:
- **Contrast (AA):** ink-muted and its copies `#6b6e70` → `#65686a`, danger `#c2412d` → `#bf3e2a`; placeholders use
  ink-muted (was 3.2:1).
- **Filter bars:** labels and More filters headings 14px; at ≤1480px More filters and Export become icon buttons
  (label kept for screen readers, count on the corner); search shrinks 260 → 180px before the row wraps.
- **Button order:** right-aligned, primary last: task drawer `Cancel` `Save`, drill panel `Close` `Open N in Sales
  initiatives`, leave dialog `Discard` `Keep editing` `Save`, activity drawer Delete first in the right row.
- **Tasks rows** open on click / Enter, pencil column removed; checkbox and links keep their own action.
- **Record tabs** 32px options in a 40px bar. **Sidebar Tasks badge** is the blue circle, also on the icon rail.
- **Quarter charts** (Pipeline, Performance) share plot / baseline / label rows (subgrid), so wrapped labels no
  longer drop a baseline. **Activities tiles:** notes wrap; "All contacted recently", "From the last 30 days".
- Profile menu and Activities' role default already matched. Phone-only items wait for Phase 4.
- Kept as deviations (user decision 2026-11-23):
  - **Tasks default view** follows docs/REQUIREMENTS.md (Tasks page): Sales Manager, Sales Head and Administrator
    open on Team overdue; UX opens every role on My open tasks.
  - **`title` tooltips stay** (DESIGN.md §8 says none): they carry details shown nowhere else (activity subject,
    chart bar breakdowns, truncated names, why an action is disabled).
- **40px controls** (DESIGN.md §2, upstream `responsive.css`): Button default and icon sizes, Input, filter pills,
  segments, pager buttons and every `h-9` control are now 40px; switch options and record tabs stay 32px.

Browser pass (2026-11-23, Administrator, 1440 wide) beside the prototype at `8dc5219`: Pipeline, Sales initiatives,
initiative record, Tasks and Accounts match apart from the recorded deviations. Fixed on the way: the sidebar
scrolled away with the page on desktop (now sticky under the header). Then the shell (user
decision 2026-11-23): **no top header**, as in the prototype. The sidebar has the app name and collapse toggle on top
(app icon alone on the forced 769-1100px rail), **Work as** (Administrator only; our addition, hidden on the rail) above the
Dashboards group, sentence-case group labels, and at its foot Notifications (popover beside the sidebar) and the
user (name, role; menu opens upward). Styled selects centre their value (`globals.css`, base-select). Phones get a 56px bar (menu, app name, user) instead; sticky bars sit at `top-0`, or `top-14` on phones.
Checked at 1440, 1000 (rail) and 390 (phone drawer).

## Review of the 2026-11-18 work (2026-11-20)
Foundations are sound and kept: tokens in `theme.css`, Inter, glass shell, `DateField`, toast, leave guard, `Money`.
What was reported as "complete" was **not** page-level: every designed page still had the pre-redesign layout,
only re-tinted through tokens (this doc's own "Not done yet" list says so). Pipeline, Performance and the Initiatives screens are now rebuilt to the prototype (see the table and notes
above); Accounts, Contacts, Activities, Tasks and Targets followed on 2026-11-21, with the Edit page, the record tabs and the dev-designed account and contact records.

## Phases
1. Foundations: tokens in `theme.css`, Inter, shell (sidebar, sticky bars).
2. Shared kit: select, date picker, toast, leave guard, required-field behaviour, money/date formats, KPI tile, filter bar.
3. Pages in order: initiatives list → record/edit → new → pipeline → performance → dev-designed screens.
4. Responsive polish (1360 / 1180 / 1100 / 768 / 480).
