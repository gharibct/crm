-- Sales organization tree (unlimited depth) and unit membership. A user may be a
-- member of several units; membership never restricts what they may sell.

CREATE TABLE IF NOT EXISTS org_units (
    id          UUID PRIMARY KEY,
    name        TEXT NOT NULL,
    code        TEXT NOT NULL UNIQUE,
    parent_id   UUID REFERENCES org_units(id),
    description TEXT,
    is_active   BOOLEAN NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_org_units_parent ON org_units (parent_id);

CREATE TABLE IF NOT EXISTS org_unit_members (
    id          UUID PRIMARY KEY,
    org_unit_id UUID NOT NULL REFERENCES org_units(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id),
    member_role TEXT NOT NULL,  -- MANAGER | MEMBER
    UNIQUE (org_unit_id, user_id, member_role)
);

CREATE INDEX IF NOT EXISTS ix_org_unit_members_user ON org_unit_members (user_id);
