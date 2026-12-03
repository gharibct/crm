-- CRM V1 reset for a DEVELOPMENT Postgres database built from the pre-V1 schema.
-- DESTRUCTIVE: drops every business table (there is no business data to keep, see
-- docs/V1-GAP-ANALYSIS.md) and recreates the V1 schema. Users, roles, notifications,
-- audit rows, attachments metadata and id sequences are kept.
-- Before running: confirm the target is a dev database, take a pg_dump, then
--   psql -d <database> -f reset_v1.sql && psql -d <database> -f seed_deployment.sql
-- Attachment files of dropped entities stay on disk under DOCUMENT_STORAGE_DIR;
-- delete the folders lead/, interest/, opportunity/ there by hand.

BEGIN;

DELETE FROM attachments WHERE entity_type IN ('lead', 'interest', 'opportunity', 'account', 'contact', 'activity', 'task');
DELETE FROM notifications WHERE entity_type IN ('lead', 'interest', 'opportunity', 'task');
DELETE FROM id_sequences;

-- Pre-V1 business tables (obsolete or re-shaped).
DROP TABLE IF EXISTS tasks, activities, target_dimension_values, targets,
    opportunity_stage_history, opportunity_contributors, opportunity_dimension_values, opportunities,
    sales_interest_history, sales_interests, leads, contacts, accounts,
    org_unit_members, org_units, dimension_values, dimensions,
    lookup_values, app_settings, stages, financial_years, currencies CASCADE;

\ir tables/05_configuration.sql
\ir tables/06_sales_structure.sql
\ir tables/07_accounts_contacts.sql
\ir tables/08_leads_opportunities.sql
\ir tables/09_customer_orders.sql
\ir tables/10_targets.sql
\ir tables/11_activities_tasks.sql

COMMIT;
