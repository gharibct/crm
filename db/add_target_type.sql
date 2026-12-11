-- Sales vs Revenue targets and measures (decision 2026-12-11, docs/REQUIREMENTS.md "Sales Targets & Allocation").
-- Idempotent.
--  * targets.target_type: 'sales' | 'revenue'. Every existing target was planned against revenue, so it becomes
--    'revenue'. "One target per value per month" becomes one per TYPE per value per month.
--  * app_settings.l0x_mode: what L0-X means under the revenue measure ('later_year_and_extension' = extension
--    deals plus won revenue dated in a later financial year than the close; 'extension_only').

ALTER TABLE targets ADD COLUMN IF NOT EXISTS target_type TEXT NOT NULL DEFAULT 'revenue';

DROP INDEX IF EXISTS uq_targets_geography;
DROP INDEX IF EXISTS uq_targets_region;
DROP INDEX IF EXISTS uq_targets_salesperson;
DROP INDEX IF EXISTS uq_targets_class_value;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_geography ON targets (target_type, fy_id, month, geography_id)
    WHERE geography_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_region ON targets (target_type, fy_id, month, region_id)
    WHERE region_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_salesperson ON targets (target_type, fy_id, month, salesperson_id)
    WHERE salesperson_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_class_value ON targets (target_type, fy_id, month, classification_value_id)
    WHERE classification_value_id IS NOT NULL;

ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS l0x_mode TEXT NOT NULL DEFAULT 'later_year_and_extension';
