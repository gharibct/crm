-- Fresh-install schema. Run from the db/ folder:  psql -d <database> -f run_all.sql
-- Add each new tables/NN_*.sql here, in dependency order.
\ir tables/01_users_roles.sql
\ir tables/02_id_sequences.sql
\ir tables/03_notifications_audit.sql
\ir tables/04_attachments.sql
\ir tables/05_configuration.sql
\ir tables/06_sales_org.sql
\ir tables/07_customers_leads.sql
\ir tables/08_opportunities.sql
\ir tables/09_targets.sql
\ir tables/10_activities_tasks.sql
