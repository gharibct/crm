-- Sales Structure Management: geographies, regions, flat sales teams and the common
-- Sales Classification framework (SBU, Practice, Offering, Technology, Vertical, ...).
-- Team membership and head assignments never restrict what anyone may sell.

CREATE TABLE IF NOT EXISTS geographies (
    id          UUID PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    head_id     UUID REFERENCES users(id),
    description TEXT,
    is_active   BOOLEAN NOT NULL,
    created_by  UUID REFERENCES users(id),
    updated_by  UUID REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_geographies_head ON geographies (head_id);

CREATE TABLE IF NOT EXISTS regions (
    id           UUID PRIMARY KEY,
    code         TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    geography_id UUID NOT NULL REFERENCES geographies(id),
    head_id      UUID REFERENCES users(id),
    description  TEXT,
    is_active    BOOLEAN NOT NULL,
    created_by   UUID REFERENCES users(id),
    updated_by   UUID REFERENCES users(id),
    created_at   TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_regions_geography ON regions (geography_id);
CREATE INDEX IF NOT EXISTS ix_regions_head ON regions (head_id);

-- Flat structure: no parent team.
CREATE TABLE IF NOT EXISTS sales_teams (
    id          UUID PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    manager_id  UUID NOT NULL REFERENCES users(id),
    description TEXT,
    is_active   BOOLEAN NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_sales_teams_manager ON sales_teams (manager_id);

CREATE TABLE IF NOT EXISTS sales_team_members (
    id      UUID PRIMARY KEY,
    team_id UUID NOT NULL REFERENCES sales_teams(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id),
    UNIQUE (team_id, user_id)
);

CREATE INDEX IF NOT EXISTS ix_sales_team_members_user ON sales_team_members (user_id);

-- depends_on_id: a classification whose values filter this one's (Offering -> Practice).
-- is_mandatory: required on every Sales Initiative (SBU).
CREATE TABLE IF NOT EXISTS classifications (
    id            UUID PRIMARY KEY,
    code          TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    description   TEXT,
    sort_order    INTEGER NOT NULL,
    is_mandatory  BOOLEAN NOT NULL,
    depends_on_id UUID REFERENCES classifications(id),
    is_active     BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS classification_values (
    id                UUID PRIMARY KEY,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    code              TEXT NOT NULL,
    name              TEXT NOT NULL,
    description       TEXT,
    sort_order        INTEGER NOT NULL,
    is_active         BOOLEAN NOT NULL,
    UNIQUE (classification_id, code)
);

CREATE INDEX IF NOT EXISTS ix_classification_values_cls ON classification_values (classification_id, sort_order);

-- Value-level relationship: value_id (e.g. an Offering) applies to parent_value_id
-- (e.g. a Practice). A value with no links applies to every parent value.
CREATE TABLE IF NOT EXISTS classification_value_links (
    id              UUID PRIMARY KEY,
    value_id        UUID NOT NULL REFERENCES classification_values(id) ON DELETE CASCADE,
    parent_value_id UUID NOT NULL REFERENCES classification_values(id) ON DELETE CASCADE,
    UNIQUE (value_id, parent_value_id)
);

CREATE INDEX IF NOT EXISTS ix_classification_value_links_parent ON classification_value_links (parent_value_id);
