-- One system revenue row per opportunity (docs/REQUIREMENTS.md, Opportunities: Revenue, decision 2026-12-03).
-- Adds the reserved revenue type "System Generated". Idempotent: safe to re-run.
--
-- After applying, fold the old system rows (one per line / per gap) into one row per opportunity, typed
-- System Generated, holding value - the rows people entered:
--     cd backend && python -m scripts.reconcile_revenue            # dry run: lists what would change
--     cd backend && python -m scripts.reconcile_revenue --apply
-- Hand to the release owner: do not apply to a shared database without their go-ahead.

BEGIN;

INSERT INTO lookup_values (id, category, label, description, sort_order, is_interaction, is_key_role, is_active)
SELECT gen_random_uuid(), 'REVENUE_STREAM', 'System Generated', NULL,
       COALESCE((SELECT MAX(sort_order) FROM lookup_values WHERE category = 'REVENUE_STREAM'), 0) + 1, FALSE, FALSE, TRUE
WHERE NOT EXISTS (
    SELECT 1 FROM lookup_values WHERE category = 'REVENUE_STREAM' AND lower(label) = 'system generated'
);

COMMIT;
