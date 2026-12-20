-- Change history of the expected close date and line values (decision 2026-12-18). Idempotent.
-- Run on deployed databases; fresh installs get it from tables/18_opportunity_changes.sql.
CREATE TABLE IF NOT EXISTS opportunity_changes (
    id             UUID PRIMARY KEY,
    opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    field          TEXT NOT NULL,
    line_number    INTEGER,
    old_value      TEXT,
    new_value      TEXT,
    reason         TEXT,
    changed_by     UUID REFERENCES users(id),
    changed_at     TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_opportunity_changes_opp ON opportunity_changes (opportunity_id, changed_at);
