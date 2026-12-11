-- Account approval by region (decision 2026-12-11). Idempotent.
-- Each region names one or more account approvers (Administration > Sales Structure > Regions). They approve, send
-- back and manage (owner, Strategic, status, approved identity fields) the accounts of their region. The role
-- permission account.approve now only means "fallback approver for a region with no approver": it stays with
-- Administrator and is taken from every other role here (Role Management can still grant it).
CREATE TABLE IF NOT EXISTS region_account_approvers (
    id         UUID PRIMARY KEY,
    region_id  UUID NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (region_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_region_account_approvers_user ON region_account_approvers (user_id);

DELETE FROM role_permissions rp
USING roles r
WHERE rp.role_id = r.id AND rp.permission_code = 'account.approve' AND r.code <> 'ADMIN';
