-- Bulk ownership transfer and ownership history (2026-12-04; docs/REQUIREMENTS.md, "Ownership transfer").
-- Idempotent: safe to re-run. Additive only. Hand to the release owner: do not apply to a shared database without
-- their go-ahead.
--
-- 1. ownership_periods: "from date - to date, X owned this record" for accounts, leads and opportunities.
-- 2. New role permission ownership.bulk_transfer (Bulk Ownership Transfer screen), granted to ADMIN and SALES_HEAD.

BEGIN;

CREATE TABLE IF NOT EXISTS ownership_periods (
    id          UUID PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id   UUID NOT NULL,
    owner_id    UUID NOT NULL REFERENCES users(id),
    from_date   DATE NOT NULL,
    to_date     DATE,
    reason      TEXT,
    changed_by  UUID REFERENCES users(id),
    recorded_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ownership_periods_entity ON ownership_periods (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS ix_ownership_periods_owner_id ON ownership_periods (owner_id);

INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, 'ownership.bulk_transfer'
FROM roles r
WHERE r.code IN ('ADMIN', 'SALES_HEAD')
  AND NOT EXISTS (
    SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission_code = 'ownership.bulk_transfer'
);

COMMIT;
