-- Classification Type (decision 2026-12-02): a classification can list the Type values its values may take (CSV,
-- e.g. 'IP,3rd Party') and each value then records one. Master data only (Sales Structure). Product: IP or 3rd Party;
-- the 12 IP products (scripts/cleanup_products.py) are marked IP, other products stay blank until edited.
-- Idempotent: safe to re-run.
ALTER TABLE classifications ADD COLUMN IF NOT EXISTS type_options TEXT;
ALTER TABLE classification_values ADD COLUMN IF NOT EXISTS value_type TEXT;

UPDATE classifications SET type_options = 'IP,3rd Party' WHERE code = 'PRODUCT' AND type_options IS NULL;

UPDATE classification_values v
SET value_type = 'IP'
FROM classifications c
WHERE c.id = v.classification_id AND c.code = 'PRODUCT' AND v.value_type IS NULL
  AND lower(regexp_replace(v.name, '[^a-zA-Z0-9]', '', 'g')) IN ('dropthought', 'dtworks', 'cuetrans', 'fueltrans', 'procure360', 'predictiveanalyticsrisk', 'geodatafy', 'midas360', 'radar360', 'retina360', 'rt360', 'epay');
