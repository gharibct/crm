-- Split the unified Sales Initiative into Leads and Opportunities (decision 2026-11-27), step 1 of 3: schema only.
-- Idempotent: safe to re-run. Nothing is dropped; the old sales_initiatives tables stay until step 3.
--   1. psql -d <database> -f add_split_leads_opportunities.sql          (this file, from the db/ folder)
--   2. python -m scripts.migrate_split_leads_opportunities [--commit]    (copies the data, dry run by default)
--   3. psql -d <database> -f drop_sales_initiatives.sql                 (only after step 2 is verified)

BEGIN;

\ir tables/08_leads_opportunities.sql

ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS opportunity_id UUID REFERENCES opportunities(id);
CREATE INDEX IF NOT EXISTS ix_orders_opportunity ON customer_orders (opportunity_id) WHERE opportunity_id IS NOT NULL;

ALTER TABLE activities ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES leads(id);
ALTER TABLE activities ADD COLUMN IF NOT EXISTS opportunity_id UUID REFERENCES opportunities(id);
CREATE INDEX IF NOT EXISTS ix_activities_lead ON activities (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_activities_opportunity ON activities (opportunity_id) WHERE opportunity_id IS NOT NULL;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES leads(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS opportunity_id UUID REFERENCES opportunities(id);
CREATE INDEX IF NOT EXISTS ix_tasks_lead ON tasks (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_tasks_opportunity ON tasks (opportunity_id) WHERE opportunity_id IS NOT NULL;

-- Opportunity line items (decision 2026-11-27): Product classification, Practice retired, revenue streams and
-- payment terms for the revenue schedule. Idempotent.
INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active)
SELECT gen_random_uuid(), 'PRODUCT', 'Product', 'What a Product line sells', 5, FALSE, NULL, TRUE
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'PRODUCT');
UPDATE classifications SET is_active = FALSE WHERE code = 'PRACTICE';
INSERT INTO lookup_values (id, category, label, description, sort_order, is_interaction, is_key_role, is_active)
SELECT gen_random_uuid(), v.category, v.label, NULL, v.sort_order, FALSE, FALSE, TRUE
FROM (VALUES
    ('REVENUE_STREAM', 'Implementation Services', 3),
    ('REVENUE_STREAM', 'Professional Services', 4),
    ('REVENUE_STREAM', 'Product License', 5),
    ('REVENUE_STREAM', 'AMC Support', 6),
    ('REVENUE_STREAM', 'Managed Services', 7),
    ('REVENUE_STREAM', 'Consulting', 8),
    ('REVENUE_STREAM', 'SaaS', 9),
    ('REVENUE_STREAM', 'Software', 10),
    ('REVENUE_STREAM', 'Hardware', 11),
    ('REVENUE_STREAM', 'Training', 12),
    ('REVENUE_STREAM', 'Subscription', 13),
    ('REVENUE_STREAM', 'Third Party Services', 14),
    ('REVENUE_STREAM', 'T&M', 15),
    ('PAYMENT_TERM', '30 Days', 1),
    ('PAYMENT_TERM', '45 Days', 2),
    ('PAYMENT_TERM', '60 Days', 3),
    ('PAYMENT_TERM', '90 Days', 4),
    ('PAYMENT_TERM', '30 Days Net', 5),
    ('PAYMENT_TERM', '45 Days Net', 6)
) AS v(category, label, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM lookup_values l WHERE l.category = v.category AND lower(l.label) = lower(v.label));

COMMIT;
