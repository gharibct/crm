-- Full sales access for the Administrator, and "all values" in Data Visibility Profiles
-- (docs/user-access-data-visibility.md, "Full access and all values", 2026-11-29). Idempotent: safe to re-run.
--
-- 1. New role permissions lead.edit_all / opportunity.edit_all ("See and edit all leads / opportunities, any
--    owner"), granted to the ADMIN role. Other roles get them only when ticked in Role Management.
-- 2. visibility_profile_classifications: a profile can grant every Service Offering / every Product, including
--    values added later; access_classification_grants is its system-generated flattening.
-- Additive only; no data is removed. Run after add_user_access_visibility.sql. Hand to the release owner: do not
-- apply to a shared database without their go-ahead.

BEGIN;

CREATE TABLE IF NOT EXISTS visibility_profile_classifications (
    id                UUID PRIMARY KEY,
    profile_id        UUID NOT NULL REFERENCES visibility_profiles(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    UNIQUE (profile_id, classification_id)
);
CREATE INDEX IF NOT EXISTS ix_visibility_profile_classifications_classification_id
    ON visibility_profile_classifications (classification_id);

CREATE TABLE IF NOT EXISTS access_classification_grants (
    id                UUID PRIMARY KEY,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id) ON DELETE CASCADE,
    sales_org_id      UUID REFERENCES sales_organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_access_classification_grants_user_id ON access_classification_grants (user_id);

INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, v.permission_code
FROM (VALUES ('lead.edit_all'), ('opportunity.edit_all')) AS v(permission_code)
JOIN roles r ON r.code = 'ADMIN'
WHERE NOT EXISTS (
    SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id AND rp.permission_code = v.permission_code
);

COMMIT;
