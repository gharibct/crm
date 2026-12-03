-- Dropped opportunity lines and per-line disposition on Closed Won (docs/REQUIREMENTS.md, Opportunities, decision
-- 2026-12-02). Idempotent: safe to re-run. Additive: every existing line becomes Active.
--
-- A line that did not materialise is marked Dropped (kept for history, excluded from the opportunity value, roll-ups
-- and reports). Won / still-in-hunt are outcomes of Closed Won and are not stored on the line.
-- Hand to the release owner: do not apply to a shared database without their go-ahead.

BEGIN;

ALTER TABLE opportunity_line_items ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Active';
ALTER TABLE opportunity_line_items ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
ALTER TABLE opportunity_line_items ADD COLUMN IF NOT EXISTS drop_reason_id UUID REFERENCES lookup_values(id);
ALTER TABLE opportunity_line_items ADD COLUMN IF NOT EXISTS drop_remarks TEXT;

COMMIT;
