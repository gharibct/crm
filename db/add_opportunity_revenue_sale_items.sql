-- Opportunity Revenue tab and Sale Items tab (docs/REQUIREMENTS.md, Opportunities, decision 2026-11-29).
-- Idempotent: safe to re-run. Additive except that revenue rows of a removed line now stay (as "All") instead of
-- being deleted with it.
--
-- 1. opportunity_revenue_terms becomes the opportunity's revenue projection: opportunity_id (back-filled from the
--    line), line optional (ON DELETE SET NULL), description, revenue type (REVENUE_STREAM list), period type
--    (Month / Quarter), status (Projected / Confirmed / Recognized). Existing rows: Month, status Recognized when a
--    recognized amount exists, else Projected; type from the milestone when it names a revenue stream, else the
--    line's stream; description from the line.
-- 2. New table opportunity_sale_items.
-- 3. The SALES_ITEM_CATEGORY list (Hardware, Software Licenses, ...) is in use again as the Sale item types.
-- Hand to the release owner: do not apply to a shared database without their go-ahead.

BEGIN;

ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS opportunity_id UUID REFERENCES opportunities(id) ON DELETE CASCADE;
ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS revenue_type_id UUID REFERENCES lookup_values(id);
ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS period_type TEXT;
ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS status TEXT;

UPDATE opportunity_revenue_terms t SET opportunity_id = l.opportunity_id
FROM opportunity_line_items l WHERE l.id = t.line_item_id AND t.opportunity_id IS NULL;

-- Milestone__c is mostly the revenue type (Implementation Services, T & M Based, AMC Support, ...). When it names a
-- revenue stream, that is the type and the description is the line's; otherwise the milestone is the description
-- and the type is the line's stream. Description first, while revenue_type_id is still empty.
CREATE TEMP TABLE revenue_milestone_type AS
SELECT t.id AS term_id, (
    SELECT lv.id FROM lookup_values lv WHERE lv.category = 'REVENUE_STREAM' AND lower(lv.label) = lower(CASE
        WHEN upper(trim(t.milestone)) IN ('T', 'T & M', 'T & M BASED') THEN 'T&M'
        WHEN upper(trim(t.milestone)) IN ('SAAS', 'SAAS REVENUE STREAMS') THEN 'SaaS'
        WHEN upper(trim(t.milestone)) = 'PAYROLL' THEN 'Managed Services'
        ELSE trim(t.milestone) END) LIMIT 1) AS type_id
FROM opportunity_revenue_terms t WHERE t.revenue_type_id IS NULL;

UPDATE opportunity_revenue_terms t SET
    description = CASE WHEN m.type_id IS NOT NULL
        THEN (SELECT l.description FROM opportunity_line_items l WHERE l.id = t.line_item_id)
        ELSE COALESCE(NULLIF(t.milestone, ''), (SELECT l.description FROM opportunity_line_items l WHERE l.id = t.line_item_id)) END,
    revenue_type_id = COALESCE(m.type_id, (SELECT l.revenue_stream_id FROM opportunity_line_items l WHERE l.id = t.line_item_id))
FROM revenue_milestone_type m WHERE m.term_id = t.id;

DROP TABLE revenue_milestone_type;

UPDATE opportunity_revenue_terms SET period_type = 'Month' WHERE period_type IS NULL;
UPDATE opportunity_revenue_terms
SET status = CASE WHEN COALESCE(recognized_amount, 0) > 0 THEN 'Recognized' ELSE 'Projected' END
WHERE status IS NULL;

ALTER TABLE opportunity_revenue_terms ALTER COLUMN opportunity_id SET NOT NULL;
ALTER TABLE opportunity_revenue_terms ALTER COLUMN period_type SET NOT NULL;
ALTER TABLE opportunity_revenue_terms ALTER COLUMN status SET NOT NULL;
ALTER TABLE opportunity_revenue_terms ALTER COLUMN line_item_id DROP NOT NULL;

-- The line link no longer deletes the row: a removed line's revenue stays on the opportunity ("All").
DO $$
DECLARE fk TEXT;
BEGIN
    SELECT tc.constraint_name INTO fk
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage k ON k.constraint_name = tc.constraint_name
    WHERE tc.table_name = 'opportunity_revenue_terms' AND tc.constraint_type = 'FOREIGN KEY' AND k.column_name = 'line_item_id';
    IF fk IS NOT NULL THEN
        EXECUTE format('ALTER TABLE opportunity_revenue_terms DROP CONSTRAINT %I', fk);
    END IF;
END $$;
ALTER TABLE opportunity_revenue_terms ADD CONSTRAINT opportunity_revenue_terms_line_item_id_fkey
    FOREIGN KEY (line_item_id) REFERENCES opportunity_line_items(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_opportunity_revenue_terms_opportunity_id ON opportunity_revenue_terms (opportunity_id);

CREATE TABLE IF NOT EXISTS opportunity_sale_items (
    id             UUID PRIMARY KEY,
    opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    line_item_id   UUID REFERENCES opportunity_line_items(id) ON DELETE SET NULL,
    sr_no          INTEGER NOT NULL,
    item_type_id   UUID NOT NULL REFERENCES lookup_values(id),
    quantity       NUMERIC(18, 2),
    unit_price     NUMERIC(18, 2),
    value          NUMERIC(18, 2) NOT NULL,
    remarks        TEXT
);
CREATE INDEX IF NOT EXISTS ix_opportunity_sale_items_opportunity_id ON opportunity_sale_items (opportunity_id);
CREATE INDEX IF NOT EXISTS ix_opportunity_sale_items_line ON opportunity_sale_items (line_item_id);

COMMIT;
