# Audit & Change History: Findings (2026-12-18)

Status: analysis only, no code changed. Basis for completing the audit-history feature.
Method: code reading (backend `crud/audit.py`, endpoints, services; frontend `HistoryPanel` usage). The app was not run, so on-screen behaviour is inferred from code.

## 1. What exists today

**Storage.** One table, `UserActivityLog` (`models/audit.py`): user, action, entity_type, entity_id, JSON `details`, UTC timestamp.

**Write path.** `crud/audit.py::record_audit` adds a row on the caller's session, so it commits atomically with the change. `diff(obj, changes)` produces `{field: [previous, new]}` for fields that actually changed and the result goes in `details["changes"]`.
Opportunities use a wrapper, `services/opportunities.audit(...)`, which prefixes the action with `opportunity.`.

**Read path.** `GET /history/{entity_type}/{entity_id}` (`endpoints/history.py`) returns action, user name, timestamp, field changes and details. It is scope-checked (out-of-scope returns 404). Master data uses `GET /history/admin/{entity_type}/{entity_id}`, which needs the `admin.history` permission and is limited to a fixed list of types.

**UI.** The shared `components/shared/history-panel.tsx` (`HistoryPanel`) renders the log. Separately, `OwnershipHistory` shows owner changes and `OpportunityStageHistory` shows stage moves.

**Other history tables.** `OpportunityHistory` (stage), `LeadHistory`, ownership history (`services/ownership.py`), and User Access History (sign-in events).

## 2. What is tracked

| Record | Audited actions |
|---|---|
| Account | create, update (field-level before/after), status, submit, approve, send back, delete |
| Contact | create, update, status, delete |
| Lead | audited via `services/leads.py` and endpoint; stage history in `LeadHistory`; convert recorded as `opportunity.create` with `converted_from` |
| Opportunity | create (incl. converted-from / split-from), edits, line items, line drop / restore, revenue add / plan / update / delete, sale items add / update / delete, contact roles, hold / resume, owner-inactive auto-hold (system actor), split, delete |
| Order | create, update, status |
| Activity, Task | update (field-level), delete (task also create / reassign) |
| Targets | audited (`target`) |
| Users, roles | create / update, password set, work-as start / stop |
| Access admin | sales_org, visibility_profile, corporate_team create / update |
| Master data | geography, region, classification, classification_value, sub_stage, lookup, currency, financial_year, settings |
| Auth | login, logout |
| AI assistant / agents / MCP | `agent_review_run`, `agent_conversation`, `mcp_client`, `mcp_grant` |

## 3. Gaps: history is recorded but cannot be viewed on screen

Screens with a history view today: **account** (⋯ menu, Change history), **contact**, **lead** (Audit tab), **order**, **task**, **target** (row drawer), **geography** and **region** (Sales Structure, History button).

### Business modules
| Module | Gap |
|---|---|
| **Opportunity** | Detailed audit rows are written but not shown. The Timeline tab shows only stage moves and ownership. Omission is a recorded decision: REQUIREMENTS.md "No Audit tab: initiative audit rows stay in `user_activity_log` and `/history/initiative/{id}`, but this page doesn't show them." Backend work is done; frontend panel needed, and the requirement note must be changed. |
| **Activity** | `activity.update` / `activity.delete` logged; no history panel. The activity timeline lists activities, not edits to them. |

### Administration and master data (API exists, no UI)
`/history/admin/...` works, but only geography and region have a History button.
- Users (create, edit, deactivate, password set)
- Roles and permissions
- Sales organizations, visibility profiles, corporate teams
- Classifications and classification values
- Sub-stages, lookups, currencies, financial years
- System settings

### Other
- AI assistant / agent / MCP records (`agent_review_run`, `agent_conversation`, `mcp_client`, `mcp_grant`): no screen found (not fully checked; assistant screens may show some of it).
- Login, logout and work-as events: partly visible in the *User Access History* screen.

## 4. Other observations

- **Deletes are hard deletes** (`db.delete`). The audit row keeps only code and name (and a few identifying fields), not a full snapshot of the record.
  - Account: only deletable with no related leads, opportunities, activities, orders, contacts, tasks or sub-accounts (`ACCOUNT_IN_USE`); otherwise set Inactive. Contacts, activities and tasks are hard-deleted with no such guard seen.
  - Opportunity: the endpoint exists (`DELETE /opportunities/{id}`) but **no screen calls it** (`useDeleteOpportunity` is defined, unused). It also refuses closed opportunities, ones with orders / activities / tasks / split children, and ones converted from a lead. Effectively an API-only path for mistaken, empty, open opportunities.
- **Reads are not logged**: nobody records who viewed or exported a record.
- **Bulk and script paths** (Salesforce lead import, backfill and reconcile scripts) may not write per-record audit rows. Not checked individually.
- **Tamper protection not seen**: no append-only constraint, retention policy or hash chain found. The SQL table definition was not reviewed, so this is unconfirmed.
- **Coverage relies on discipline**: each write endpoint calls `record_audit` by hand; no global dependency catches a missed one (CLAUDE.md mentions `main.py` as an option).
- **Visibility**: record history is available to anyone who can see the record (scope-checked); admin master data needs `admin.history`.

## 5. Suggested work, in priority order

1. **Opportunity Change history panel.** Reuse `HistoryPanel` (entity type `opportunity`) in a Timeline sub-section or a ⋯ menu. Make sure action names (`line_drop`, `revenue.update`, ...) and details have readable labels. Update REQUIREMENTS.md line 812.
2. **Users and Roles history.** Add a History button on the Users and Role Management screens (`admin` mode); these are the most sensitive changes.
3. **Admin master data history.** Add the History button to the Admin screen (classifications, sub-stages, lookups, currencies, financial years, settings) and to the access admin objects (sales orgs, visibility profiles, corporate teams). The `_ADMIN_TYPES` list in `history.py` already covers them.
4. **Activity history.** Panel on the activity form or drawer.
5. **Decide on deletes.** Whether to store a snapshot of deleted records in the audit `details`, and whether opportunity delete should stay API-only.
6. **Decide on extras.** Audit for bulk import and scripts, read/export logging, tamper protection or retention, and a user-facing system-wide audit search for administrators.
7. **Check the AI / MCP audit rows** for a viewing screen, or confirm they are admin-only by design.

## 6. Open questions for the product owner

- Is the opportunity omission (REQUIREMENTS.md line 812) still wanted, or should the full change history be shown?
- Who should see opportunity history: anyone who can see the record, or only some roles?
- Do you need to show deleted records or restore them? If so, snapshots are required.
- Are read and export logs, or tamper-evidence, compliance requirements?

## 7. Key files

- Backend: `backend/app/crud/audit.py`, `backend/app/models/audit.py`, `backend/app/api/v1/endpoints/history.py`, `backend/app/services/opportunities.py` (`audit`), `backend/app/api/v1/endpoints/{accounts,opportunities,leads,orders,engagement,users,roles,config,access_admin,sales_structure}.py`
- Frontend: `frontend/src/components/shared/history-panel.tsx`, `frontend/src/lib/api/history.ts`, `frontend/src/components/accounts/account-detail-view.tsx`, `frontend/src/components/opportunities/opportunity-detail-view.tsx`, `frontend/src/components/sales-structure/sales-structure-view.tsx`
- Docs: `docs/REQUIREMENTS.md` (line ~812, opportunity audit note)
