-- Lead Insights (/lead-insights, decision 2026-12-11). Idempotent; run after add_analysis_explorer.sql.
-- 1. Saved views belong to a page: the existing ones are Sales Insights ('sales'), Lead Insights uses 'leads'. Names are
--    unique per person and page.
ALTER TABLE analysis_saved_views ADD COLUMN IF NOT EXISTS page TEXT NOT NULL DEFAULT 'sales';
DROP INDEX IF EXISTS uq_analysis_saved_views_user_name;
CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_saved_views_user_page_name ON analysis_saved_views (user_id, page, lower(name));

-- 2. The new permission, for every role like Sales Insights (each person still sees only the leads their visibility
--    allows; Role Management can take it away from a role).
INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, 'lead_analysis.view'
FROM roles r
ON CONFLICT (role_id, permission_code) DO NOTHING;
