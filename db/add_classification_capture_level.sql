-- Where a business classification is captured: on the opportunity header or on each opportunity line
-- (decision 2026-12-02). Replaces the hard-coded SBU / OFFERING / PRODUCT list. Idempotent: safe to re-run.
ALTER TABLE classifications ADD COLUMN IF NOT EXISTS capture_level TEXT NOT NULL DEFAULT 'Header';
UPDATE classifications SET capture_level = 'Opportunity Line Item' WHERE code IN ('SBU', 'OFFERING', 'PRODUCT');

CREATE TABLE IF NOT EXISTS opportunity_line_classification_values (
    id                UUID PRIMARY KEY,
    line_item_id      UUID NOT NULL REFERENCES opportunity_line_items(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    value_id          UUID NOT NULL REFERENCES classification_values(id),
    UNIQUE (line_item_id, classification_id)
);
CREATE INDEX IF NOT EXISTS ix_olcv_line ON opportunity_line_classification_values (line_item_id);
CREATE INDEX IF NOT EXISTS ix_olcv_value ON opportunity_line_classification_values (classification_id, value_id);
