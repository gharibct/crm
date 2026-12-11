-- Sales Insights (/analysis) for every role (decision 2026-12-11, after add_analysis_explorer.sql).
-- Idempotent. Each user still sees only the records their visibility allows; Role Management can take it away again.
INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, 'analysis.view'
FROM roles r
ON CONFLICT (role_id, permission_code) DO NOTHING;
