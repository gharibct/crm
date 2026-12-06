-- User access and data visibility (docs/user-access-data-visibility.md).
-- Roles grant functions (role_permissions; codes listed in backend/app/core/permissions.py).
-- Data visibility comes from the reporting hierarchy inside a Sales Organization, Data Visibility
-- Profiles and Corporate Teams. The access_* tables are a system-generated flattening of those rules
-- (services/access.py rebuilds them in the same transaction as every access-relevant change);
-- no API writes them directly.

CREATE TABLE IF NOT EXISTS role_permissions (
    id              UUID PRIMARY KEY,
    role_id         UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_code TEXT NOT NULL,
    UNIQUE (role_id, permission_code)
);

CREATE TABLE IF NOT EXISTS sales_organizations (
    id           UUID PRIMARY KEY,
    code         TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    description  TEXT,
    -- One designated Sales Head per organization; a user heads at most one.
    head_user_id UUID UNIQUE REFERENCES users(id),
    is_active    BOOLEAN NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS visibility_profiles (
    id                   UUID PRIMARY KEY,
    code                 TEXT NOT NULL UNIQUE,
    name                 TEXT NOT NULL,
    description          TEXT,
    hierarchy_visibility BOOLEAN NOT NULL,
    all_data             BOOLEAN NOT NULL,
    -- Every geography (and so every region), including ones added later.
    all_geographies      BOOLEAN NOT NULL DEFAULT FALSE,
    is_active            BOOLEAN NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL,
    updated_at           TIMESTAMPTZ NOT NULL
);

-- Additional visibility = Sales Structure values: any classification's values (SBU, Practice, Service Offerings,
-- Products, Vertical, ...), geographies and regions. Each grant is read-only and cumulative.
CREATE TABLE IF NOT EXISTS visibility_profile_values (
    id         UUID PRIMARY KEY,
    profile_id UUID NOT NULL REFERENCES visibility_profiles(id) ON DELETE CASCADE,
    value_id   UUID NOT NULL REFERENCES classification_values(id),
    UNIQUE (profile_id, value_id)
);
CREATE INDEX IF NOT EXISTS ix_visibility_profile_values_value_id ON visibility_profile_values (value_id);

-- "All values" of a classification (e.g. every Product, including values added later).
CREATE TABLE IF NOT EXISTS visibility_profile_classifications (
    id                UUID PRIMARY KEY,
    profile_id        UUID NOT NULL REFERENCES visibility_profiles(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    UNIQUE (profile_id, classification_id)
);
CREATE INDEX IF NOT EXISTS ix_visibility_profile_classifications_classification_id
    ON visibility_profile_classifications (classification_id);

-- Geographies (every region in them included) and single regions.
CREATE TABLE IF NOT EXISTS visibility_profile_geographies (
    id           UUID PRIMARY KEY,
    profile_id   UUID NOT NULL REFERENCES visibility_profiles(id) ON DELETE CASCADE,
    geography_id UUID NOT NULL REFERENCES geographies(id),
    UNIQUE (profile_id, geography_id)
);
CREATE INDEX IF NOT EXISTS ix_visibility_profile_geographies_geography_id ON visibility_profile_geographies (geography_id);

CREATE TABLE IF NOT EXISTS visibility_profile_regions (
    id         UUID PRIMARY KEY,
    profile_id UUID NOT NULL REFERENCES visibility_profiles(id) ON DELETE CASCADE,
    region_id  UUID NOT NULL REFERENCES regions(id),
    UNIQUE (profile_id, region_id)
);
CREATE INDEX IF NOT EXISTS ix_visibility_profile_regions_region_id ON visibility_profile_regions (region_id);

CREATE TABLE IF NOT EXISTS corporate_teams (
    id                    UUID PRIMARY KEY,
    code                  TEXT NOT NULL UNIQUE,
    name                  TEXT NOT NULL,
    description           TEXT,
    visibility_profile_id UUID REFERENCES visibility_profiles(id),
    is_active             BOOLEAN NOT NULL,
    created_at            TIMESTAMPTZ NOT NULL,
    updated_at            TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_corporate_teams_profile_id ON corporate_teams (visibility_profile_id);

CREATE TABLE IF NOT EXISTS corporate_team_members (
    id      UUID PRIMARY KEY,
    team_id UUID NOT NULL REFERENCES corporate_teams(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id),
    UNIQUE (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_corporate_team_members_user_id ON corporate_team_members (user_id);

-- User classification and hierarchy. Declared here (not in 01) because they reference tables above.
-- user_type: SALES | CORPORATE (schemas.enums.UserType); NULL = not yet classified (own records only).
ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS sales_org_id UUID REFERENCES sales_organizations(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS reports_to_id UUID REFERENCES users(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS visibility_profile_id UUID REFERENCES visibility_profiles(id);
CREATE INDEX IF NOT EXISTS ix_users_sales_org_id ON users (sales_org_id);
CREATE INDEX IF NOT EXISTS ix_users_reports_to_id ON users (reports_to_id);
CREATE INDEX IF NOT EXISTS ix_users_visibility_profile_id ON users (visibility_profile_id);

-- Flattened effective access (system-generated).
-- The user plus every direct and indirect reportee: records they own are visible (and editable,
-- subject to role permissions).
CREATE TABLE IF NOT EXISTS access_visible_owners (
    id       UUID PRIMARY KEY,
    user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE (user_id, owner_id)
);
CREATE INDEX IF NOT EXISTS ix_access_visible_owners_owner_id ON access_visible_owners (owner_id);

-- Read-only grant on records carrying a value. sales_org_id NULL = any organization (Corporate Teams);
-- otherwise only records owned by users of that organization (Sales Users, flowing upwards).
CREATE TABLE IF NOT EXISTS access_value_grants (
    id           UUID PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    value_id     UUID NOT NULL REFERENCES classification_values(id) ON DELETE CASCADE,
    sales_org_id UUID REFERENCES sales_organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_access_value_grants_user_id ON access_value_grants (user_id, value_id);

-- Read-only grant on records carrying any value of a classification; expanded to its current values per request.
CREATE TABLE IF NOT EXISTS access_classification_grants (
    id                UUID PRIMARY KEY,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id) ON DELETE CASCADE,
    sales_org_id      UUID REFERENCES sales_organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_access_classification_grants_user_id ON access_classification_grants (user_id);

-- Read-only grant on records of a geography (geography_id NULL = every geography) or a region.
CREATE TABLE IF NOT EXISTS access_geography_grants (
    id           UUID PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    geography_id UUID REFERENCES geographies(id) ON DELETE CASCADE,
    sales_org_id UUID REFERENCES sales_organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_access_geography_grants_user_id ON access_geography_grants (user_id);

CREATE TABLE IF NOT EXISTS access_region_grants (
    id           UUID PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    region_id    UUID NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    sales_org_id UUID REFERENCES sales_organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_access_region_grants_user_id ON access_region_grants (user_id);

-- Read-only grant on all sales records (of one organization, or any when sales_org_id is NULL).
CREATE TABLE IF NOT EXISTS access_all_data (
    id           UUID PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sales_org_id UUID REFERENCES sales_organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_access_all_data_user_id ON access_all_data (user_id);
