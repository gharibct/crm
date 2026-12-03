-- Revenue-based pipeline (docs/REQUIREMENTS.md, Opportunities: Revenue tab, decision 2026-12-02).
-- Idempotent: safe to re-run.
--
-- 1. opportunity_revenue_terms.system_generated / auto_sync: the system revenue row made when an opportunity is
--    created, and whether it still follows the opportunity's value and expected close date.
-- 2. The "Recurring" revenue type is retired (rows that already use it keep showing it).
--
-- After applying, add the system row to open opportunities that have no revenue rows:
--     cd backend && python -m scripts.backfill_system_revenue
-- Hand to the release owner: do not apply to a shared database without their go-ahead.

BEGIN;

ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS system_generated BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS auto_sync BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE lookup_values SET is_active = FALSE WHERE category = 'REVENUE_STREAM' AND label = 'Recurring' AND is_active;

COMMIT;
