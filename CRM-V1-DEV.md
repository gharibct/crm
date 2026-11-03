# Claude Code — CRM V1 Final Requirements Implementation and System Cleanup

## Role

Act as a Senior Enterprise Solution Architect, Full-Stack Developer, Database Architect and Technical Refactoring Lead.

You are working on an **existing CRM application** that was developed using an earlier version of the CRM requirements.

The requirements have now been finalized.

**Authoritative requirements document:**
`docs/CRM_V1_Module_Functional_Requirements.docx`

Your responsibility is to transform the existing CRM application into a clean, consistent implementation of the finalized CRM V1 requirements.

This is a **requirements-driven application refactoring and migration exercise**, not a greenfield development project.

## 1. Mandatory Instructions

1. Read the entire finalized requirements document before making changes.
2. Inspect the existing application architecture, source code, database schema, API endpoints, navigation, configurations and existing tests.
3. Compare the existing implementation against the finalized requirements.
4. Identify functionality to retain, modify, merge, introduce or remove.
5. Reuse existing working functionality wherever it aligns with the finalized requirements.
6. Do not retain obsolete entities, screens, APIs or navigation simply for backward compatibility with the previous requirements.
7. Do not implement functionality that is explicitly outside CRM V1 scope.
8. Do not invent additional business requirements.
9. Where requirements are ambiguous or contradictory, document the issue and request clarification before making irreversible design decisions.
10. Maintain consistency between the frontend, backend, database, validations, security and reports.

**The finalized DOCX is the source of truth. The existing application is the implementation baseline, not the requirements authority.**

## 2. Target Functional Architecture

The finalized CRM V1 contains the following functional areas:

- Account Management and Account 360°
- Contact Management
- Unified Sales Management using Sales Initiative
- Sales Activities Management
- Task Management
- Customer Order Register
- Sales Structure Management
- Sales Targets & Allocation
- Sales Pipeline & Forecast
- Sales Performance Dashboards
- Sales Reports
- Administration & Configuration
- Audit & History

Implement the modules and their detailed business rules exactly as specified in the finalized document.

### Critical architectural change: Unified Sales Initiative

The new CRM must use **one Sales Initiative entity** covering:

- Prospect
- Lead
- Opportunity

These are Main Status values of the same Sales Initiative, not three independent business entities.

Each Main Status has configurable Sub-Stages.

Implement the documented qualification rules, forward and backward transitions, mandatory backward-transition justification, history, opportunity closure, hold and disposition, probability, funnel mapping, line items, ownership, team attribution and forecasting.

Closed Won and Closed Lost are terminal Opportunity Sub-Stages.

Support Sales Initiative duplication/splitting while preserving shared pre-split history and independent subsequent histories.

**Important:** The finalized requirements document takes precedence over the earlier implementation and prior discussions.

## 3. Existing Application Assessment

Before changing code, inspect the complete project.

Identify:

- Frontend framework and application structure
- Backend framework and API architecture
- Database technology and schema
- Existing entities and relationships
- Screens, forms, grids, components and routes
- Navigation menus and submenus
- API endpoints, services and repositories
- Validation rules
- Authentication and authorization
- Dashboard and reporting logic
- Lookup/master-data configuration
- Existing migration scripts
- Automated tests and build procedures

Do not assume a particular technology stack. Detect it from the repository.

Create an implementation assessment containing:

| Existing Component | Current Purpose | Final Requirement | Action | Impact |
|---|---|---|---|---|
| Component name | Existing behavior | Required behavior | Retain / Modify / Merge / Add / Remove | Dependencies |

Produce a complete gap analysis before implementation.

## 4. Obsolete Entity and Screen Removal

This is a mandatory part of the implementation.

The previous CRM may contain separate entities or screens for Prospect, Lead, Opportunity, Sales Interest and other functionality that is no longer required.

Identify all obsolete components based on the finalized requirements.

**Do not assume that every entity with an old name must be deleted. Inspect its actual usage and data relationships first.**

For each obsolete component, determine whether it should be:

- Merged into a retained entity
- Replaced by the new unified design
- Migrated into a new structure
- Removed completely

Cleanup must cover all application layers.

### Frontend cleanup

Remove obsolete:

- Screens and pages
- Navigation entries and menu items
- Routes
- Forms and dialogs
- Components used exclusively by removed modules
- State management code
- API client functions
- Validation logic
- Unused imports
- CSS and assets used exclusively by removed functionality
- Dead code and unused dependencies

Do not leave hidden obsolete screens or unreachable routes.

### Backend cleanup

Remove obsolete:

- API endpoints
- Controllers and routers
- Services
- Repository methods
- DTOs and schemas
- Validation logic
- Business rules
- Background jobs
- Configuration entries
- Unused imports and dependencies

Update all surviving endpoints to use the finalized entity relationships.

### Database cleanup

Identify obsolete:

- Tables
- Columns
- Foreign keys
- Indexes
- Views
- Stored procedures
- Functions
- Triggers
- Lookup values
- Seed data
- Reporting dependencies

Before removing anything, analyze references and prepare a migration.

## Important Clarification — No Historical Data

The existing CRM application is still under development. There is **no historical business data to preserve**.

Therefore, implement the finalized CRM V1 requirements using a **clean application and database structure**.

### Database Cleanup

1. Inspect the existing database schema.
2. Identify tables, relationships, columns, views, functions and constraints that are no longer required.
3. Drop obsolete business tables and related database objects.
4. Modify or recreate existing tables where necessary to match the finalized requirements.
5. Create missing tables, relationships, indexes and constraints.
6. Remove obsolete lookup values and seed data.
7. Recreate required master data and initial configuration.
8. Ensure the resulting database schema contains only entities required by the finalized CRM V1 architecture and its technical infrastructure.

There is no requirement to migrate or preserve old Prospect, Lead, Opportunity or Sales Interest business records.

Before destructive operations, verify that the database is the intended development database and that no shared or production data is present. Take a backup or schema snapshot and obtain approval for the destructive database reset.

### Application Cleanup

Completely remove obsolete:

- Frontend screens, components and routes
- Navigation menus and submenus
- Backend APIs, services and repositories
- Database tables and unused columns
- Old business rules and validations
- Unused configuration and lookup values
- Dead code, imports and dependencies
- Old reports and dashboard calculations

Do not retain obsolete code as commented-out blocks, unused components, hidden menus or legacy APIs.

### Unified Sales Initiative

Replace the previous separate Prospect, Lead, Opportunity and Sales Interest implementations with the finalized unified Sales Initiative architecture.

Prospect, Lead and Opportunity must be managed as Main Status values of the same Sales Initiative entity.

Do not maintain parallel legacy entities.

### Implementation Approach

1. Analyze the existing application against the finalized requirements.
2. Prepare the final entity and screen inventory.
3. Identify all obsolete components.
4. Refactor the database and application to the new architecture.
5. Implement missing requirements.
6. Remove obsolete code and database objects.
7. Execute tests and validate all modules.
8. Verify that the application contains no references to removed entities or screens.

Retain existing authentication, authorization, user management and other required technical infrastructure.

**Final expectation:** A clean CRM V1 application and database implementing only the finalized functional scope, without legacy business modules, redundant screens, obsolete APIs or unnecessary database objects.

Do not create compatibility layers or migration mechanisms for business data that does not exist.

## 6. Implement Finalized Business Rules

Implement the detailed requirements from the DOCX, including:

### Account Management

Account Status, automatically derived Lifecycle Status, Engagement Status, Account 360°, ownership, customer value, duplicate detection and audit.

### Contact Management

Single Account association, Contact Status, Contact Roles, interaction history and duplicate detection.

### Sales Management

Unified Sales Initiative, configurable Sub-Stages, progressive BANT qualification, classifications, line items, probability, funnel codes, ownership, team attribution, closure, hold, disposition, duplication and complete history.

### Activities and Tasks

Account/Sales Initiative context, configurable Activity Types and Purposes, optional Contacts, attachments, follow-up Tasks, cross-functional ownership, task lifecycle and overdue indicators.

Enforce the seven-day Activity edit/delete rule identified in the finalized module inventory.

### Customer Orders

Automatic Draft Order on Closed Won, multiple Orders per Opportunity, historical Orders, order status, actual order values, currency and customer value calculation.

Do not implement full ERP/Finance synchronization.

### Sales Structure

Sales Teams, multiple team memberships, Team Managers, Geography, Region, Heads and configurable Sales Classifications.

Sales Team membership must not restrict the salesperson's ability to sell across business geographies or classifications.

### Sales Targets

Quarterly target definitions, annual aggregation, flexible dimension combinations, target revisions, audit and target-versus-achievement calculations.

Prevent double-counting of overlapping target definitions in consolidated reports.

### Dashboards and Reports

Implement the two separate dashboards:

1. Sales Pipeline & Forecast Dashboard
2. Sales Performance Dashboard

Implement the predefined reports, filters, drill-downs, Excel exports and KPI calculations specified in the requirements.

Use consistent financial calculations across screens, APIs and reports.

## 7. UI and Navigation Refactoring

The final application must present a clean CRM V1 navigation structure.

Use the finalized module inventory to determine the required navigation.

Consolidate previously separate Prospect, Lead and Opportunity navigation into the unified Sales Management experience.

Do not keep redundant menus simply because they existed previously.

Preserve reusable UI components, styling conventions and existing design-system elements where suitable.

Ensure:

- Consistent terminology
- Clear module grouping
- No duplicate screens
- No broken links
- No obsolete menu entries
- Correct access permissions
- Consistent list/detail navigation
- Working create/edit/view operations
- Correct filters and validations
- Proper loading, empty and error states

Do not redesign the entire UI unnecessarily. Prioritize functional correctness and structural cleanliness.

## 8. Code Quality and Architecture

Maintain the application's existing architectural conventions unless they are fundamentally incompatible with the finalized requirements.

Requirements:

- Reusable components
- Clear separation of concerns
- Consistent API contracts
- Centralized business validation
- Proper database constraints
- Strong typing where supported
- No hardcoded business lookup values that should be configurable
- No duplicate business logic
- No unused services or components
- No orphaned database references
- Proper exception handling
- Consistent audit logging

Avoid unnecessary abstraction and overengineering.

## 9. Security and Data Integrity

Preserve existing authentication and authorization mechanisms.

Do not weaken security during refactoring.

Ensure:

- Role-based access enforcement
- Backend authorization checks
- Server-side validation
- Secure attachment handling
- Audit history
- Data integrity
- Transactional consistency
- Proper handling of inactive master records
- No unauthorized modification of closed records

Do not remove authentication, security middleware or audit infrastructure merely because they are not explicitly described in the functional requirements document.

## 10. Testing and Verification

Create or update automated tests covering:

- Account lifecycle and status derivation
- Contact–Account relationships
- Sales Initiative creation and status transitions
- Qualification validation
- Opportunity probability and weighted value
- Sales Initiative line-item calculations
- Closed Won/Lost behavior
- Draft Order generation
- Customer Value calculations
- Activity and Task associations
- Sales Team attribution
- Target and achievement calculations
- Forecast eligibility
- Dashboard aggregations
- Access control
- Audit history
- Migration integrity

Also verify that removed modules cannot be accessed through old URLs or API endpoints.

Run available build, lint, type-check and test commands.

Report failures and fix implementation-related issues.

Do not claim a feature is complete unless it has been implemented and verified.

## 11. Required Deliverables


The cleanup report must identify:

- Entities removed or merged
- Database objects migrated or pending deletion
- Screens removed
- Routes removed
- APIs removed or modified
- Files deleted
- Reusable components retained
- Tests completed
- Outstanding issues

## 12. Execution Strategy

Do not attempt to rewrite the entire application in one operation.

Execute in controlled phases.

**Phase 1 — Discovery and Gap Analysis**

Read the finalized requirements, inspect the existing application and identify changes.

**Phase 2 — Target Architecture and Migration Planning**

Design the target entities, relationships, APIs, screens and migration strategy.

**Phase 3 — Core Entity Refactoring**

Implement the unified Sales Initiative and required Account, Contact and related entity changes.

**Phase 4 — Functional Module Implementation**

Update Activities, Tasks, Orders, Sales Structure, Targets and administrative configuration.

**Phase 5 — Dashboard and Reporting Implementation**

Update calculations, filters, dashboards and reports.

**Phase 6 — Application Cleanup**

Remove obsolete frontend and backend code after dependent functionality has been migrated and verified.

**Phase 7 — Database Cleanup**

Prepare destructive database cleanup migrations, validate prerequisites and obtain explicit approval before execution.

**Phase 8 — Final Verification**

Run tests, check navigation, validate data and produce final implementation documentation.

### Execution control

Start with Phase 1.

Complete the discovery and gap analysis before modifying source code.

Present:

1. Existing vs finalized module comparison
2. Entities to retain, merge, create or remove
3. Screens and navigation to remove
4. Database migration impact
5. Proposed implementation sequence
6. Ambiguities requiring business clarification

After Phase 1, proceed with the approved implementation plan in small, testable increments.

Do not ask for confirmation after every routine code change. Continue autonomously within the approved scope.

**Final objective:** Deliver one clean, maintainable CRM V1 application implementing the finalized requirements, without obsolete modules, duplicate business entities, unused screens, dead APIs or unnecessary database objects.