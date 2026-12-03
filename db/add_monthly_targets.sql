-- Sales Targets move from quarterly to monthly (decision 2026-11-23): one target per value per FY month
-- (1..12, 1 = the FY's first month); quarter and annual targets are the sums of their months.
-- Idempotent: does nothing once `targets.month` exists.
--
-- DELETES every existing (quarterly) target. Agreed 2026-11-23: the deployed targets were test data only,
-- so they are not converted. Their audit rows stay in user_activity_log.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'targets' AND column_name = 'quarter') THEN
        DELETE FROM targets;
        DROP INDEX IF EXISTS ix_targets_period;
        DROP INDEX IF EXISTS uq_targets_geography;
        DROP INDEX IF EXISTS uq_targets_region;
        DROP INDEX IF EXISTS uq_targets_salesperson;
        DROP INDEX IF EXISTS uq_targets_class_value;
        ALTER TABLE targets RENAME COLUMN quarter TO month;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_targets_period ON targets (fy_id, month);
-- One target per value per month.
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_geography ON targets (fy_id, month, geography_id) WHERE geography_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_region ON targets (fy_id, month, region_id) WHERE region_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_salesperson ON targets (fy_id, month, salesperson_id) WHERE salesperson_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_class_value ON targets (fy_id, month, classification_value_id)
    WHERE classification_value_id IS NOT NULL;
