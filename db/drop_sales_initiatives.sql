-- Split into Leads and Opportunities, step 3 of 3: remove the old unified Sales Initiative tables and columns.
-- DESTRUCTIVE. Run only after scripts.migrate_split_leads_opportunities --commit reported matching counts and the
-- app has been checked on the new modules. Take a pg_dump first: until this runs, the old tables are the rollback.

BEGIN;

ALTER TABLE customer_orders DROP COLUMN IF EXISTS initiative_id;
ALTER TABLE activities DROP COLUMN IF EXISTS initiative_id;
ALTER TABLE tasks DROP COLUMN IF EXISTS initiative_id;

DROP TABLE IF EXISTS initiative_history, initiative_line_items, initiative_contact_roles, initiative_contacts,
    initiative_contributors, initiative_classification_values;
ALTER TABLE IF EXISTS sales_initiatives DROP CONSTRAINT IF EXISTS sales_initiatives_origin_initiative_id_fkey;
DROP TABLE IF EXISTS sales_initiatives;

COMMIT;
