-- Data Visibility Profiles cover every Sales Structure dimension (2026-12-04): any classification's values (the
-- profile tables already allow it), geographies and regions, each with an "All" option. Idempotent.
-- Apply to existing databases; fresh installs get the same from tables/12_access_control.sql.

ALTER TABLE visibility_profiles ADD COLUMN IF NOT EXISTS all_geographies BOOLEAN NOT NULL DEFAULT FALSE;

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
