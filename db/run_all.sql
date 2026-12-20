-- Fresh-install schema. Run from the db/ folder:  psql -d <database> -f run_all.sql
-- Add each new tables/NN_*.sql here, in dependency order.
\ir tables/01_users_roles.sql
\ir tables/02_id_sequences.sql
\ir tables/03_notifications_audit.sql
\ir tables/04_attachments.sql
\ir tables/05_configuration.sql
\ir tables/06_sales_structure.sql
\ir tables/07_accounts_contacts.sql
\ir tables/08_leads_opportunities.sql
\ir tables/09_customer_orders.sql
\ir tables/10_targets.sql
\ir tables/11_activities_tasks.sql
\ir tables/12_access_control.sql
\ir tables/13_ownership_periods.sql
\ir tables/14_analysis_saved_views.sql
\ir tables/15_assistant.sql
\ir tables/16_mcp_oauth.sql
\ir tables/17_agents.sql
\ir tables/18_opportunity_changes.sql
\ir add_opportunities_vw.sql
