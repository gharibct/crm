-- User access and data visibility (docs/user-access-data-visibility.md). Idempotent: safe to re-run.
--
-- Step 1 (additive): roles.is_active, the user classification columns, Sales Organizations, Data Visibility
-- Profiles, Corporate Teams, role permissions and the system-generated access_* tables.
-- Step 2: the seeded roles get the permissions that reproduce today's functional access.
-- Step 3 (REMOVES DATA, back up first): sales teams, the team stored on leads / opportunities, geography and
-- region Heads, and the role-list settings are dropped (decision 2026-11-28: the reporting hierarchy replaces them).
--
-- Existing users are NOT classified (decision 2026-11-28): until the Administrator sets their user type,
-- organization, reporting manager and profile, each user sees only records they own. The application rebuilds
-- the effective access (access_* tables) on the first access-relevant change; to build it right after the
-- migration, save any user in User Management or run `python -m scripts.rebuild_access` against this database.
-- Do not apply to a shared database without the release owner's go-ahead.

BEGIN;

ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE roles ALTER COLUMN is_active DROP DEFAULT;

\ir tables/12_access_control.sql

-- Functional permissions of the seeded roles (backend/app/core/permissions.py DEFAULT_ROLE_PERMISSIONS).
-- Roles are configuration after deployment (Role Management); this only seeds a fresh database.
INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, v.permission_code
FROM (VALUES
    ('ADMIN', 'account.approve'),
    ('ADMIN', 'account.create'),
    ('ADMIN', 'account.delete'),
    ('ADMIN', 'account.edit'),
    ('ADMIN', 'account.edit_all'),
    ('ADMIN', 'account.view'),
    ('ADMIN', 'activity.create'),
    ('ADMIN', 'activity.edit_any'),
    ('ADMIN', 'activity.view'),
    ('ADMIN', 'admin.config'),
    ('ADMIN', 'admin.corporate_teams'),
    ('ADMIN', 'admin.history'),
    ('ADMIN', 'admin.roles'),
    ('ADMIN', 'admin.sales_org'),
    ('ADMIN', 'admin.users'),
    ('ADMIN', 'admin.visibility_profiles'),
    ('ADMIN', 'attachment.delete_any'),
    ('ADMIN', 'contact.create'),
    ('ADMIN', 'contact.delete'),
    ('ADMIN', 'contact.edit'),
    ('ADMIN', 'contact.view'),
    ('ADMIN', 'home.view'),
    ('ADMIN', 'lead.convert'),
    ('ADMIN', 'lead.create'),
    ('ADMIN', 'lead.delete'),
    ('ADMIN', 'lead.edit'),
    ('ADMIN', 'lead.reassign'),
    ('ADMIN', 'lead.view'),
    ('ADMIN', 'opportunity.create'),
    ('ADMIN', 'opportunity.delete'),
    ('ADMIN', 'opportunity.edit'),
    ('ADMIN', 'opportunity.override_probability'),
    ('ADMIN', 'opportunity.reassign'),
    ('ADMIN', 'opportunity.view'),
    ('ADMIN', 'order.create'),
    ('ADMIN', 'order.edit'),
    ('ADMIN', 'order.view'),
    ('ADMIN', 'order.view_all'),
    ('ADMIN', 'performance.view'),
    ('ADMIN', 'pipeline.view'),
    ('ADMIN', 'report.export'),
    ('ADMIN', 'report.view'),
    ('ADMIN', 'sales_structure.edit'),
    ('ADMIN', 'sales_structure.view'),
    ('ADMIN', 'target.plan'),
    ('ADMIN', 'target.plan_all'),
    ('ADMIN', 'target.view'),
    ('ADMIN', 'task.create'),
    ('ADMIN', 'task.delete'),
    ('ADMIN', 'task.view'),
    ('SALES_HEAD', 'account.approve'),
    ('SALES_HEAD', 'account.create'),
    ('SALES_HEAD', 'account.edit'),
    ('SALES_HEAD', 'account.edit_all'),
    ('SALES_HEAD', 'account.view'),
    ('SALES_HEAD', 'activity.create'),
    ('SALES_HEAD', 'activity.view'),
    ('SALES_HEAD', 'attachment.delete_any'),
    ('SALES_HEAD', 'contact.create'),
    ('SALES_HEAD', 'contact.edit'),
    ('SALES_HEAD', 'contact.view'),
    ('SALES_HEAD', 'home.view'),
    ('SALES_HEAD', 'lead.convert'),
    ('SALES_HEAD', 'lead.create'),
    ('SALES_HEAD', 'lead.edit'),
    ('SALES_HEAD', 'lead.reassign'),
    ('SALES_HEAD', 'lead.view'),
    ('SALES_HEAD', 'opportunity.create'),
    ('SALES_HEAD', 'opportunity.edit'),
    ('SALES_HEAD', 'opportunity.override_probability'),
    ('SALES_HEAD', 'opportunity.reassign'),
    ('SALES_HEAD', 'opportunity.view'),
    ('SALES_HEAD', 'order.create'),
    ('SALES_HEAD', 'order.edit'),
    ('SALES_HEAD', 'order.view'),
    ('SALES_HEAD', 'order.view_all'),
    ('SALES_HEAD', 'performance.view'),
    ('SALES_HEAD', 'pipeline.view'),
    ('SALES_HEAD', 'report.export'),
    ('SALES_HEAD', 'report.view'),
    ('SALES_HEAD', 'sales_structure.view'),
    ('SALES_HEAD', 'target.plan'),
    ('SALES_HEAD', 'target.plan_all'),
    ('SALES_HEAD', 'target.view'),
    ('SALES_HEAD', 'task.create'),
    ('SALES_HEAD', 'task.view'),
    ('SALES_MANAGER', 'account.approve'),
    ('SALES_MANAGER', 'account.create'),
    ('SALES_MANAGER', 'account.edit'),
    ('SALES_MANAGER', 'account.view'),
    ('SALES_MANAGER', 'activity.create'),
    ('SALES_MANAGER', 'activity.view'),
    ('SALES_MANAGER', 'contact.create'),
    ('SALES_MANAGER', 'contact.edit'),
    ('SALES_MANAGER', 'contact.view'),
    ('SALES_MANAGER', 'home.view'),
    ('SALES_MANAGER', 'lead.convert'),
    ('SALES_MANAGER', 'lead.create'),
    ('SALES_MANAGER', 'lead.edit'),
    ('SALES_MANAGER', 'lead.reassign'),
    ('SALES_MANAGER', 'lead.view'),
    ('SALES_MANAGER', 'opportunity.create'),
    ('SALES_MANAGER', 'opportunity.edit'),
    ('SALES_MANAGER', 'opportunity.override_probability'),
    ('SALES_MANAGER', 'opportunity.reassign'),
    ('SALES_MANAGER', 'opportunity.view'),
    ('SALES_MANAGER', 'order.create'),
    ('SALES_MANAGER', 'order.edit'),
    ('SALES_MANAGER', 'order.view'),
    ('SALES_MANAGER', 'performance.view'),
    ('SALES_MANAGER', 'pipeline.view'),
    ('SALES_MANAGER', 'report.export'),
    ('SALES_MANAGER', 'report.view'),
    ('SALES_MANAGER', 'target.plan'),
    ('SALES_MANAGER', 'target.view'),
    ('SALES_MANAGER', 'task.create'),
    ('SALES_MANAGER', 'task.view'),
    ('SALESPERSON', 'account.create'),
    ('SALESPERSON', 'account.edit'),
    ('SALESPERSON', 'account.view'),
    ('SALESPERSON', 'activity.create'),
    ('SALESPERSON', 'activity.view'),
    ('SALESPERSON', 'contact.create'),
    ('SALESPERSON', 'contact.edit'),
    ('SALESPERSON', 'contact.view'),
    ('SALESPERSON', 'home.view'),
    ('SALESPERSON', 'lead.convert'),
    ('SALESPERSON', 'lead.create'),
    ('SALESPERSON', 'lead.edit'),
    ('SALESPERSON', 'lead.view'),
    ('SALESPERSON', 'opportunity.create'),
    ('SALESPERSON', 'opportunity.edit'),
    ('SALESPERSON', 'opportunity.override_probability'),
    ('SALESPERSON', 'opportunity.view'),
    ('SALESPERSON', 'order.create'),
    ('SALESPERSON', 'order.edit'),
    ('SALESPERSON', 'order.view'),
    ('SALESPERSON', 'performance.view'),
    ('SALESPERSON', 'pipeline.view'),
    ('SALESPERSON', 'report.export'),
    ('SALESPERSON', 'report.view'),
    ('SALESPERSON', 'task.create'),
    ('SALESPERSON', 'task.view'),
    ('PRESALES', 'account.view'),
    ('PRESALES', 'activity.create'),
    ('PRESALES', 'activity.view'),
    ('PRESALES', 'contact.create'),
    ('PRESALES', 'contact.edit'),
    ('PRESALES', 'contact.view'),
    ('PRESALES', 'lead.view'),
    ('PRESALES', 'opportunity.view'),
    ('PRESALES', 'task.create'),
    ('PRESALES', 'task.view'),
    ('DELIVERY', 'account.view'),
    ('DELIVERY', 'activity.create'),
    ('DELIVERY', 'activity.view'),
    ('DELIVERY', 'contact.create'),
    ('DELIVERY', 'contact.edit'),
    ('DELIVERY', 'contact.view'),
    ('DELIVERY', 'lead.view'),
    ('DELIVERY', 'opportunity.view'),
    ('DELIVERY', 'task.create'),
    ('DELIVERY', 'task.view'),
    ('LEGAL', 'account.view'),
    ('LEGAL', 'activity.create'),
    ('LEGAL', 'activity.view'),
    ('LEGAL', 'contact.create'),
    ('LEGAL', 'contact.edit'),
    ('LEGAL', 'contact.view'),
    ('LEGAL', 'lead.view'),
    ('LEGAL', 'opportunity.view'),
    ('LEGAL', 'task.create'),
    ('LEGAL', 'task.view'),
    ('FINANCE', 'account.view'),
    ('FINANCE', 'activity.create'),
    ('FINANCE', 'activity.view'),
    ('FINANCE', 'contact.create'),
    ('FINANCE', 'contact.edit'),
    ('FINANCE', 'contact.view'),
    ('FINANCE', 'lead.view'),
    ('FINANCE', 'opportunity.view'),
    ('FINANCE', 'order.create'),
    ('FINANCE', 'order.edit'),
    ('FINANCE', 'order.view'),
    ('FINANCE', 'order.view_all'),
    ('FINANCE', 'performance.view'),
    ('FINANCE', 'pipeline.view'),
    ('FINANCE', 'report.export'),
    ('FINANCE', 'report.view'),
    ('FINANCE', 'task.create'),
    ('FINANCE', 'task.view')
) AS v(role_code, permission_code)
JOIN roles r ON r.code = v.role_code
ON CONFLICT (role_id, permission_code) DO NOTHING;

-- Retired structures.
DROP INDEX IF EXISTS ix_lead_team;
DROP INDEX IF EXISTS ix_opp_team;
ALTER TABLE leads DROP COLUMN IF EXISTS sales_team_id;
ALTER TABLE opportunities DROP COLUMN IF EXISTS sales_team_id;
-- A database split before drop_sales_initiatives.sql ran still has the old table pointing at sales_teams.
ALTER TABLE IF EXISTS sales_initiatives DROP CONSTRAINT IF EXISTS sales_initiatives_sales_team_id_fkey;
DROP TABLE IF EXISTS sales_team_members;
DROP TABLE IF EXISTS sales_teams;
DROP INDEX IF EXISTS ix_geographies_head;
DROP INDEX IF EXISTS ix_regions_head;
ALTER TABLE geographies DROP COLUMN IF EXISTS head_id;
ALTER TABLE regions DROP COLUMN IF EXISTS head_id;
ALTER TABLE app_settings DROP COLUMN IF EXISTS probability_override_roles;
ALTER TABLE app_settings DROP COLUMN IF EXISTS planning_roles;

COMMIT;
