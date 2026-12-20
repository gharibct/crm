# CRMpulse – User Access and Data Visibility Enhancement

## 1. Objective

Enhance the existing CRMpulse application to implement a centralized, configurable and scalable user access and data visibility framework.

The framework must clearly separate:

- User Classification
- Role-based Functional Access
- Sales Organization and Reporting Hierarchy
- Corporate Teams
- Data Visibility Profiles
- Effective Data Visibility

Review the existing application before making changes. Reuse existing functionality wherever possible and avoid unnecessary redevelopment.

The following functional requirements are finalized. Technical design and implementation decisions are your responsibility.

## 2. User Management

Introduce two user types:

- Sales User
- Corporate User

During user creation or modification, the administrator must be able to select the User Type and assign a Role.

User Type determines how the user's data visibility is established.

Role determines the screens, menus, functionality and actions available to the user.

Sales Users and Corporate Users are mutually exclusive classifications.

### Sales User

- Must belong to one Sales Organization.
- Must be positioned within the Sales Organization reporting hierarchy.
- Can have an additional Data Visibility Profile.
- Cannot be mapped to Corporate Teams.

### Corporate User

- Does not belong to a Sales Organization.
- Does not require a reporting manager.
- Can belong to one or more Corporate Teams.
- Receives business data visibility through Corporate Team membership.
- Has no default sales data visibility without an applicable data visibility grant.

Administrative users do not require Corporate Team membership to perform system administration activities.

Administrator privileges must not automatically provide access to all sales data.

> **Decision 2026-11-29:** full sales access is a role permission, not part of being an administrator:
> `lead.edit_all` / `opportunity.edit_all` ("See and edit all leads / opportunities, any owner"). The seeded
> Administrator role has them; untick them in Role Management to go back to "no sales data without a grant".

## 3. Role Management

Roles are primarily responsible for functional access.

Role configuration must control:

- Menu access
- Screen access
- View access
- Create access
- Edit access
- Delete access
- Other applicable business actions

Do not use roles to determine reporting hierarchy or sales data ownership.

A user's access to a business record must satisfy both functional permissions and applicable data visibility rules.

Having access to a screen does not automatically provide access to all records displayed on that screen.

## 4. Sales Organization

Support the creation of multiple independent Sales Organizations.

Each Sales Organization must:

- Have one designated Sales Head.
- Maintain its own reporting hierarchy.
- Operate as an independent sales organizational boundary.
- Support multiple levels of reporting without a fixed hierarchy depth.

Each Sales User can belong to only one Sales Organization at a time.

Every Sales User, except the designated Sales Head, must have one reporting manager within the same Sales Organization.

Cross-organization reporting relationships are not permitted.

### Current business structure

Currently, there is only one Sales Organization, starting with the Global Sales Head.

Illustrative structure:

- Global Sales Head
  - Regional Sales Head
    - Sales Manager
      - Sales Executive
  - IP Sales Head
    - IP Sales Manager
      - IP Sales Executive
  - BPO Sales Head
    - BPO Sales Manager
      - BPO Sales Executive

The IP and BPO branches are illustrative future structures.

Do not create separate Sales Organizations merely because dedicated product or service sales teams are introduced.

If they report to the Global Sales Head, they must remain within the same Sales Organization.

## 5. Default Sales Data Visibility

Sales data visibility must be driven by the reporting hierarchy and record ownership.

A Sales User must be able to view:

- Records owned by the user.
- Records owned by all direct reportees.
- Records owned by all indirect reportees.

This must work across all hierarchy levels.

A Sales Executive without reportees can view only their own records, unless additional visibility has been explicitly configured.

A Sales Manager can view their own records and all records belonging to their reporting hierarchy.

The Global Sales Head can view records belonging to the entire Sales Organization.

Users must not automatically receive visibility into:

- Records belonging to their reporting managers.
- Records belonging to peers.
- Records belonging to other reporting branches.
- Records belonging to other Sales Organizations.

Additional visibility must be explicitly configured through Data Visibility Profiles.

## 6. Corporate Teams

Introduce a configuration module named **Corporate Teams**.

Corporate Teams exist exclusively to manage data visibility for Corporate Users.

They are not organizational units or reporting structures.

Corporate Teams must not have:

- Reporting hierarchies
- Team heads or reporting managers
- Sales targets
- Sales ownership responsibilities
- Approval hierarchies

Each Corporate Team must have:

- Team Code
- Team Name
- Description
- Data Visibility Profile
- Active Status
- Team Members

The administrator must be able to add and remove Corporate Users from a team.

A Corporate User can belong to multiple Corporate Teams.

Data visibility from multiple Corporate Team memberships must be cumulative.

Illustrative Corporate Teams:

| Corporate Team | Data Visibility |
|---|---|
| AI Delivery | AI & Analytics offerings |
| ERP Delivery | SAP and Oracle offerings |
| IP Product Management | Selected IP products |
| BPO Delivery | BPO offerings |
| Presales | Selected offerings |
| Finance | Configured business data |
| Executive Management | All sales records |

These are examples only. Team names and visibility configurations must not be hardcoded.

## 7. Data Visibility Profiles

Introduce a common configuration module named **Data Visibility Profiles**.

The same Data Visibility Profile mechanism must be used for both Sales Users and Corporate Teams.

A Data Visibility Profile must have:

- Visibility Code
- Profile Name
- Description
- Hierarchy Visibility indicator
- Additional Data Visibility configuration
- Active Status

### Initial visibility capabilities

Support the following visibility requirements:

- Default sales hierarchy visibility.
- Selected products.
- Selected service offerings.
- Multiple products and service offerings.
- All sales data, when explicitly authorized.
- All values of a classification: "All products" / "All service offerings" (decision 2026-11-29), which also covers
  values added to What We Sell later.
- **Every Sales Structure dimension** (decision 2026-12-04): geographies (a geography covers every region in it),
  single regions, and the values of any classification (SBU, Practice, Service Offerings, Products, Vertical, and
  any classification added later), each with an **All** option ("All geographies", "All SBUs", ...) that also covers
  values added later. Grants stay read-only and **cumulative**: a record matching any granted value is visible
  (they are not combined as "and"). A geography / region grant matches the lead's or opportunity's own geography /
  region; a classification value matches the header or an active opportunity line (SBU, offering, product, other
  line classifications). Values, classifications in use by a profile can't be deleted (deactivate them).
  Migration: `db/add_visibility_dimensions.sql`.

Reuse the existing product and service offering classifications available under the application's What We Sell configuration.

Do not create duplicate product or service masters.

Illustrative profiles:

| Visibility Code | Profile Name | Hierarchy Visibility | Additional Visibility |
|---|---|---|---|
| DV001 | Standard Sales | Yes | None |
| DV002 | IP Sales | Yes | Product A, Product B |
| DV003 | AI Delivery | No | AI & Analytics |
| DV004 | ERP Delivery | No | SAP, Oracle |
| DV005 | Executive Management | No | All sales data |

The default Sales User profile must provide hierarchy-based visibility.

For Corporate Users, hierarchy visibility is not applicable.

Design the profile configuration so that additional visibility dimensions can be introduced in the future without major redevelopment.

Do not introduce additional dimensions or complex rule configurations unless required by the current functional scope.

## 8. Data Visibility Profile Assignment

### Sales Users

A Data Visibility Profile can be assigned directly to a Sales User.

Additional visibility assigned to a Sales User must automatically extend to all their reporting managers, including indirect reporting managers.

Additional visibility must flow upwards only.

It must not automatically flow:

- Downwards to reportees.
- Sideways to peers.
- Across independent Sales Organizations.

Example:

An IP Sales Head is assigned visibility for Product A and Product B.

The IP Sales Head must be able to view:

- Their own sales records.
- All sales records belonging to their reportees.
- All sales records for Product A and Product B within the same Sales Organization, regardless of the record owner.

All reporting managers above the IP Sales Head must automatically inherit this additional visibility.

Reportees of the IP Sales Head must not automatically inherit the additional product visibility.

### Corporate Users

Data Visibility Profiles must be assigned to Corporate Teams rather than directly to individual Corporate Users.

Every active member of a Corporate Team receives the visibility configured for that team.

If a Corporate User belongs to multiple teams, the user receives the combined visibility of all applicable teams.

There is no hierarchy-based inheritance for Corporate Teams.

Corporate Team visibility is not restricted to a particular Sales Organization unless explicitly configured in the future.

## 9. Effective Data Visibility

The effective visibility of a Sales User is the combination of:

- Own records.
- Records of all direct and indirect reportees.
- Additional visibility assigned to the user.
- Additional visibility assigned to all direct and indirect reportees.

The effective visibility of a Corporate User is the combination of:

- Visibility assigned to all active Corporate Teams of which the user is an active member.

Where a record is accessible through multiple visibility rules, it must be returned only once.

Duplicate access paths must not result in duplicate records, inflated opportunity counts, incorrect pipeline values or incorrect forecast calculations.

### Additional visibility permissions

Additional product and service visibility must be read-only.

Additional visibility must not provide permission to modify records owned by another reporting branch.

Corporate Team membership provides read-only business data visibility.

Any future requirement for Corporate Users to perform specific business actions must be separately defined and authorized.

## 10. Design Guidance – Effective Access Flattening

Maintain the reporting hierarchy, Corporate Team membership and Data Visibility Profile configurations as the authoritative source of access rules.

Avoid repeatedly traversing the reporting hierarchy whenever a user opens a screen, dashboard or report.

Prefer generating flattened effective access mappings for:

- User-to-visible-salesperson access.
- User-to-visible-product or service offering access.
- Explicit all-data access, where applicable.

The flattened mappings should be system-generated and must not be directly editable by administrators or end users.

Do not generate individual access mappings for every sales transaction or opportunity unless there is a compelling technical reason.

Normal sales transactions, ownership changes and offering changes should not require regeneration of the entire access configuration.

Effective access must be recalculated whenever relevant configuration changes occur, including:

- Reporting hierarchy changes.
- Sales Organization membership changes.
- Data Visibility Profile changes.
- Profile assignment or removal.
- Corporate Team membership changes.
- Corporate Team profile changes.
- User activation or deactivation.
- User Type changes.

Access removal must take effect immediately after a successful configuration change.

Do not rely on a scheduled overnight process for access revocation.

The above is the preferred design direction. Review the existing architecture and determine the most appropriate implementation while preserving the functional behavior.

## 11. Application-wide Data Visibility

Data visibility must be consistently enforced across all applicable existing CRM functionality, including:

- Sales Initiatives
- Prospects
- Leads
- Opportunities
- Activities
- Tasks
- Pipeline
- Forecast
- Dashboards
- Reports
- Search results
- Exports
- Record detail screens
- Sales-related information within Accounts and Contacts

Apply visibility before filtering, pagination, aggregation and calculation of totals.

Users must not be able to bypass data visibility by directly accessing a record, changing search parameters or using an alternative screen.

Preserve existing functional behavior and business calculations while applying the appropriate visibility restrictions.

Do not introduce unrelated changes to sales target calculations, forecasting logic, account ownership or existing business workflows.

## 12. Selling Scope

Data visibility and selling eligibility are separate concepts.

Currently, Sales Users are permitted to sell any available product or service offering.

Assigning a product or service Data Visibility Profile must not restrict what a Sales User can sell.

Do not implement product-based or service-based selling restrictions in this enhancement.

The possibility of introducing selling restrictions at a reporting hierarchy branch level may be considered in the future.

## 13. Administration Menu

Organize the relevant administration functionality under the following business menu structure:

- User Management
- Role Management
- Sales Organization
- Corporate Teams
- Data Visibility Profiles

Reuse or enhance existing administration screens wherever possible.

Maintain consistency with the existing CRMpulse user interface, navigation and interaction patterns.

## 14. Configuration Validations

Ensure the following business validations are enforced:

- A Sales User cannot belong to multiple Sales Organizations.
- A Sales User cannot be a member of a Corporate Team.
- A Corporate User cannot be positioned in the Sales Organization hierarchy.
- A Sales Organization can have only one designated Sales Head.
- Reporting managers must belong to the same Sales Organization.
- Circular reporting relationships must not be permitted.
- Duplicate Corporate Team memberships must not be permitted.
- Inactive users must not receive access.
- Inactive profiles and teams must not grant additional visibility.
- Removing a visibility grant must not remove access obtained through another valid grant.
- Configuration changes must not leave inconsistent or outdated effective access.

Maintain an audit history of changes to user classification, roles, hierarchy, visibility profiles and Corporate Team memberships.

## 15. Functional Acceptance Scenarios

Verify at least the following scenarios:

| Scenario | Expected Result |
|---|---|
| Sales Executive logs in | Own records only, unless additional visibility is configured |
| Sales Manager logs in | Own and all direct and indirect reportees' records |
| Global Sales Head logs in | Entire Sales Organization records |
| Sales Manager accesses peer records | Denied unless explicitly authorized |
| Product visibility assigned to Sales Head | Matching product records become visible |
| Reporting manager of assigned Sales Head logs in | Inherits additional product visibility |
| Reportee of assigned Sales Head logs in | Does not inherit additional product visibility |
| Corporate User joins AI Delivery Team | Receives configured AI offering visibility |
| Corporate User joins multiple teams | Receives combined visibility |
| Corporate User removed from a team | Relevant access is immediately revoked unless another grant exists |
| Corporate User has no team | No sales data visibility |
| Executive Management profile grants all data | All authorized sales records are visible |
| Record matches multiple visibility rules | Record appears only once |
| User has screen access but no record visibility | Record is not accessible |
| User has record visibility but no functional permission | Functionality is not accessible |
| User has additional read-only visibility | Cannot modify records through that grant |
| Reporting manager changes | Effective hierarchy access is recalculated |
| Dashboard and transaction screen are compared | Both respect the same data visibility |
| Administrator has no business data grant | Can administer the application without unrestricted sales data access |

## 16. Implementation Instructions

1. Review the existing CRMpulse application, including its current user management, roles, sales organization, team structures and data visibility implementation.
2. Identify existing functionality that can be retained, modified or consolidated.
3. Determine the appropriate technical design based on the existing application architecture.
4. Identify the impact on existing users, configuration and business data.
5. Prepare an implementation plan before making major structural changes.
6. Implement the agreed functional scope end to end.
7. Preserve existing business records, ownership and transaction history.
8. Validate the implementation against the functional acceptance scenarios.
9. Document the completed changes, migration requirements, design decisions and any outstanding functional clarifications.

Do not introduce new business functionality beyond this scope.

Where functional requirements are ambiguous or conflict with existing business behavior, seek clarification rather than making independent functional decisions.

Technical architecture, database design, implementation approach, code organization and performance optimization are your responsibility.

The objective is to deliver a simple, maintainable and consistent access framework across the existing CRMpulse application, without unnecessary complexity or redevelopment.
---

## Implementation notes (maintained with the code)

### Decisions (confirmed 2026-11-28)

- **Roles are configuration.** The Administrator creates roles and ticks, per role, the menu entries and actions
  (catalog: `backend/app/core/permissions.py`, stored in `role_permissions`). The backend checks permissions, not
  role codes.
- **Sales Teams are retired**; the reporting hierarchy replaces them ("My team" → "My reportees", Sales Performance
  "by team" → "by reporting manager", a manager plans targets for their reportees).
- **Geography / Region Heads are removed**; geographies and regions remain record attributes only.
- **Opportunity contributors no longer get read access** through being a contributor.
- **No automatic classification of existing users.** The Administrator sets user type, Sales Organization,
  reporting manager and profile after deployment; until then a user sees only records they own.
- **Phase 1 visibility scope:** Leads, Opportunities, Pipeline & Forecast, Sales Performance, Reports. Task and
  Activity visibility (incl. tasks assigned to a Corporate Team) is deferred.

### Design

- Authoritative rules: `users.user_type / sales_org_id / reports_to_id / visibility_profile_id`,
  `sales_organizations`, `visibility_profiles` (+ `visibility_profile_values`, which reuse the "What We Sell"
  Service Offering and Product values), `corporate_teams` (+ `corporate_team_members`).
- Flattened, system-generated access: `access_visible_owners`, `access_value_grants`, `access_classification_grants`,
  `access_all_data`, rebuilt by
  `services/access.rebuild_effective_access` in the same transaction as every access-relevant change, so removal is
  immediate. Sales writes never trigger a rebuild.
- Changing an organization's Sales Head makes the previous head report to the new one.
- A profile with hierarchy visibility cannot be used by a Corporate Team.

- Permissions are checked by `deps.require_permission` / `Scope.can`; no code tests role codes any more. The seeded
  roles keep today's functional access (`DEFAULT_ROLE_PERMISSIONS`); `account.edit_all` keeps "Administrator and
  Sales Head edit any account". Probability override and target planning moved from settings to permissions.
- Visibility (`deps._sales_visibility`) is the caller's branch (`access_visible_owners`) OR an all-data grant OR a
  value grant matching the record's offering / product values (opportunity lines and header, lead header), using IN
  subqueries so a record matched twice is returned once. Edits need the permission and an owner in the caller's
  branch; grants are read-only.
- **Full access and all values (2026-11-29).** `lead.edit_all` / `opportunity.edit_all` see and edit every lead /
  opportunity whatever the owner (`Scope.edits_all`; edit, convert, reassign with `<x>.reassign`, line items,
  activities on the record). `opportunity.edit_all` also gives company-level figures on Home and the dashboards
  (`Scope.whole_org` / `sees_all`), like a Sales Head. Each permission covers its own kind only. A profile's "All
  products" / "All service offerings" (`visibility_profile_classifications`, flattened to
  `access_classification_grants`) is expanded to the classification's current values when the request scope is
  built, so values added later are covered without a rebuild; it stays read-only like any grant. Migration:
  `db/add_full_sales_access.sql` (additive, grants the two permissions to the ADMIN role).
- "My team" filters, Home, Sales Performance ("by reporting manager") and the Reporting Branch Performance report
  use the hierarchy. Target roll-up by `manager_id` sums the branch's salesperson targets.
- Closed Won notifies the owner and every reporting manager above them; account approval requests go to the
  approvers above the owner (else every approver).
- **Ask CRMpulse › Use from Claude** (`assistant.mcp`, 2026-12-14) lets a role connect Claude (docs/MCP_SERVER.md). No
  seeded role has it, Administrator included, because it sends CRM data to Claude. It adds no visibility: each tool also
  needs its screen's permission and applies the user's own Scope. "Work as" does not apply to it.
- **AI agents** (2026-12-14, docs/AI_AGENTS.md): `agent.capture` (create and update records from text or email) and
  `agent.review` (weekly review). No seeded role has them, Administrator included. They add no visibility and no edit
  right: capture also needs the normal permission of each record (`lead.create`, `opportunity.edit`, ...), when the draft
  is made and again when it is saved. The weekly review shows a salesperson their own deals and a manager their
  reporting branch; a read-only grant from a visibility profile does not add deals to it.
- "Work as" (permission `admin.roles`, testing only) switches the whole session to the chosen user: their
  permissions and Scope apply on every request (`deps.get_current_user`). See docs/REQUIREMENTS.md, Home.

### Known behaviour changes (confirmed decisions or their direct consequence)

- ~~An Administrator sees no leads / opportunities without a grant~~ (superseded 2026-11-29): the Administrator role
  has `lead.edit_all` / `opportunity.edit_all` and sees, edits and reassigns every lead and opportunity. Any other
  role still cannot edit or reassign records outside its own reporting branch, even with a grant (grants are
  read-only). Deleting needs visibility of the record.
- Presales / Delivery / Legal / Finance users see opportunities only through a Corporate Team (contributors lost
  their read access).
- Salespeople now see the Customer Orders menu entry (they could already open and maintain their own orders).

### Migration

- Shared Postgres: `db/add_user_access_visibility.sql` (hand to the release owner). It also drops sales teams, the
  team stored on leads / opportunities, geography / region Heads and the role-list settings: back up first. Then
  run `python -m scripts.rebuild_access`, and classify users (type, organization, reporting manager, profile).
- Local SQLite `dev.db`: `python -m scripts.patch_devdb_access --commit` (retired columns stay, unused).

- Administration endpoints (`endpoints/access_admin.py`): Sales Organizations, Data Visibility Profiles (values
  limited to Service Offerings / Products) and Corporate Teams. Users are classified in User Management **or** on the
  Sales Organization screen, which edits the hierarchy in place (`/sales-organizations/{id}/members`, needs
  `admin.sales_org`, same validations as User Management via `services/access.place_in_org` / `remove_from_org`):
  - *Add*: an unclassified user or a Sales User of another organization (picker: `GET /users?hierarchy_candidate_for=`)
    becomes a Sales User of the organization with a reporting manager (required except for the Sales Head) and an
    optional Data Visibility Profile. Corporate Users are refused (`NOT_SALES_USER`): reclassify them in User
    Management, where their team memberships are visible.
  - *Edit*: change a member's reporting manager and / or profile (null clears it).
  - *Remove*: the member becomes unclassified (own records only) and loses their profile. Refused for the Sales Head
    (`HEAD_OF_ORG`) and for anyone with reportees (`HAS_REPORTEES`) so the hierarchy has no gap.
  Each change rebuilds access in the same transaction and is audited on the user (`sales_org.member_add / _update /
  _remove`). Organizations are readable with `admin.users`, profiles with `admin.users` or `admin.sales_org` (the
  user drawer and the hierarchy drawer pick them).
- Frontend: the session carries the permissions; the menu (`menu-config.ts`) shows an entry per `.view` / admin
  permission; buttons use `useCan`. "Work as" (Administrator) runs the app as another user: their menu, actions and data. Owner / salesperson pickers list Sales Users. New screens under Administration: Role Management, Sales
  Organization, Corporate Teams, Data Visibility Profiles. Sales Teams and Heads are gone from Sales Structure; the
  team filter and columns became the reporting manager.

### Validation against the acceptance scenarios (section 15)

Automated in `backend/tests/` (`test_access.py` = effective-access rules, `test_access_visibility.py` = through the
API, `test_access_admin.py` = administration). All green on 2026-11-28 with the full suite.

| Scenario | Covered by |
|---|---|
| Sales Executive logs in: own records only | `test_access_visibility::test_hierarchy_scenarios` |
| Sales Manager: own and all reportees' records | `test_hierarchy_scenarios`, `test_access::test_hierarchy_visibility_flows_down_not_up_or_sideways` |
| Global Sales Head: entire organization | `test_hierarchy_scenarios` |
| Sales Manager accesses peer records: denied | `test_hierarchy_scenarios` (404), `test_opportunities::test_scope_by_role` |
| Product visibility assigned to a branch head | `test_product_visibility_flows_up_not_down_and_is_read_only` |
| Reporting manager of that head inherits it | same test, `test_access::test_profile_grant_flows_upwards_only` |
| Reportee of that head does not | same tests |
| Corporate User joins AI Delivery | `test_corporate_team_visibility` |
| Corporate User in several teams: combined | `test_corporate_team_visibility`, `test_access::test_corporate_teams_are_cumulative_and_removal_is_immediate` |
| Removed from a team: revoked unless another grant | same tests |
| Corporate User with no team: no sales data | `test_corporate_team_visibility` |
| Executive Management (all data) | `test_all_data_grant_is_read_only` |
| Record matching several rules appears once | `test_record_matching_several_rules_is_returned_once` (list, totals, pipeline) |
| Screen access without record visibility | `test_screen_access_without_record_visibility_and_vice_versa` |
| Record visibility without functional permission | same test |
| Additional read-only visibility can't modify | `test_product_visibility_...`, `test_all_data_grant_is_read_only`, `test_corporate_team_visibility` |
| Reporting manager changes: recalculated | `test_reporting_manager_change_is_recalculated`, `test_access::test_reporting_manager_change_is_recalculated` |
| Dashboard and transaction screen agree | `test_dashboard_and_list_agree`, `test_record_matching_several_rules_is_returned_once` |
| Administrator: full sales access by permission (2026-11-29) | `test_edit_all_permission_sees_and_edits_every_record` (no team; another role with only `opportunity.edit_all` keeps leads branch-only) |
| Profile with all values of a classification | `test_access_admin::test_profile_all_values_of_a_classification` (later values covered, read-only, removal immediate) |
| Hierarchy edited on the Sales Organization screen | `test_access_admin::test_org_members_add_update_remove` |

Also covered: reports, exports, search and record sub-paths (history, line items, contacts, attachments) follow the
same visibility (`test_reports_exports_and_search_follow_grants`, `test_record_detail_paths_follow_visibility`);
deactivated users and inactive profiles / teams / organizations grant nothing; every section 14 validation
(`test_access::test_user_validations`, `test_team_member_and_profile_validations`, `test_access_admin`).

PostgreSQL (checked 2026-11-28 on a throwaway local PostgreSQL 18 cluster, then deleted): `run_all.sql` + `seed_deployment.sql` on an empty database (45 tables, seed re-runnable); `add_user_access_visibility.sql` on the pre-change schema with sales teams and data (applies, re-runs, drops the retired columns and tables); then `scripts.rebuild_access` and an API run (organization, classification, profile, team, session) through asyncpg.

Seeded dev world (`scripts/seed_sqlite_dev.py`): one organization GLOBAL headed by arvind; four managers and their
salespeople; profiles DV001-DV005 as in section 7, with DV002 (IP Sales) on kevin; Corporate Teams AI Delivery
(ravi, john), ERP Delivery (john) and Finance (neha, all data); the Administrator (meera) has no grant.

### Outstanding

- Task / activity visibility phase (including tasks assigned to a Corporate Team).
- Owner pickers list Sales Users only: until the Administrator classifies users after the migration, they are
  empty. Classify users first.
- Since 2026-12-02 (user decision) owner pickers list everyone whose role may create that kind of record, whatever
  their user type (`GET /users?permission=...`), so a CRM Admin (a Corporate User) who creates records is an owner
  too: opportunity Owner field, Owner / Salesperson filters on the opportunity list and dashboards
  (`opportunity.create`), lead Owner (`lead.create`), Account Owner (`account.create`). Reporting-manager and
  Manager pickers still list Sales Users only (the reporting hierarchy is Sales Users).
