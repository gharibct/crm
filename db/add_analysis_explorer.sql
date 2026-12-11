-- Analysis Explorer (decision 2026-12-11). Idempotent; run after add_target_type.sql.
-- 1. Saved views (same as tables/14_analysis_saved_views.sql).
CREATE TABLE IF NOT EXISTS analysis_saved_views (
    id         UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    filters    JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_saved_views_user_name ON analysis_saved_views (user_id, lower(name));

-- 2. The new permission for the head roles (Role Management can grant it to any other role).
INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, 'analysis.view'
FROM roles r
WHERE r.code IN ('ADMIN', 'SALES_HEAD', 'SALES_MANAGER')
ON CONFLICT (role_id, permission_code) DO NOTHING;
