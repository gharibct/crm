-- Sales Structure Management: geographies, regions and the common Sales Classification framework
-- (SBU, Practice, Offering, Product, Vertical, ...). Sales teams and geography / region Heads were retired
-- 2026-11-28: data visibility comes from 12_access_control.sql. Nothing here restricts what anyone may sell.

CREATE TABLE IF NOT EXISTS geographies (
    id          UUID PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT,
    is_active   BOOLEAN NOT NULL,
    created_by  UUID REFERENCES users(id),
    updated_by  UUID REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS regions (
    id           UUID PRIMARY KEY,
    code         TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    geography_id UUID NOT NULL REFERENCES geographies(id),
    description  TEXT,
    is_active    BOOLEAN NOT NULL,
    created_by   UUID REFERENCES users(id),
    updated_by   UUID REFERENCES users(id),
    created_at   TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_regions_geography ON regions (geography_id);

-- Account approvers of a region (decision 2026-12-11): the people who approve, send back and manage the accounts
-- of that region. Not a role: any active user may be named. A region without one falls back to account.approve.
CREATE TABLE IF NOT EXISTS region_account_approvers (
    id         UUID PRIMARY KEY,
    region_id  UUID NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (region_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_region_account_approvers_user ON region_account_approvers (user_id);

-- depends_on_id: a classification whose values filter this one's (optional; none seeded: Offering is
-- independent of Practice).
-- is_mandatory: required on every Sales Initiative (SBU).
CREATE TABLE IF NOT EXISTS classifications (
    id            UUID PRIMARY KEY,
    code          TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    description   TEXT,
    sort_order    INTEGER NOT NULL,
    is_mandatory  BOOLEAN NOT NULL,
    depends_on_id UUID REFERENCES classifications(id),
    is_active     BOOLEAN NOT NULL,
    -- Header | Opportunity Line Item (decision 2026-12-02); SBU, OFFERING and PRODUCT are always line-level.
    capture_level TEXT NOT NULL DEFAULT 'Header',
    -- CSV of the Type values its values may take, e.g. 'IP,3rd Party' (decision 2026-12-02); blank = no Type.
    type_options  TEXT
);

CREATE TABLE IF NOT EXISTS classification_values (
    id                UUID PRIMARY KEY,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    code              TEXT NOT NULL,
    name              TEXT NOT NULL,
    description       TEXT,
    sort_order        INTEGER NOT NULL,
    is_active         BOOLEAN NOT NULL,
    value_type        TEXT,  -- one of classifications.type_options
    UNIQUE (classification_id, code)
);

CREATE INDEX IF NOT EXISTS ix_classification_values_cls ON classification_values (classification_id, sort_order);

-- Value-level relationship: value_id applies to parent_value_id (a value of the classification
-- it depends on). A value with no links applies to every parent value.
CREATE TABLE IF NOT EXISTS classification_value_links (
    id              UUID PRIMARY KEY,
    value_id        UUID NOT NULL REFERENCES classification_values(id) ON DELETE CASCADE,
    parent_value_id UUID NOT NULL REFERENCES classification_values(id) ON DELETE CASCADE,
    UNIQUE (value_id, parent_value_id)
);

CREATE INDEX IF NOT EXISTS ix_classification_value_links_parent ON classification_value_links (parent_value_id);
