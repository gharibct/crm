-- Admin-maintained configuration. Value sets (stage_type, lookup category) are
-- enforced by Pydantic enums. Configuration rows are deactivated, never deleted,
-- so historical records keep their references.

CREATE TABLE IF NOT EXISTS currencies (
    id           UUID PRIMARY KEY,
    code         TEXT NOT NULL UNIQUE,
    symbol       TEXT NOT NULL,
    rate_to_base NUMERIC(18, 6) NOT NULL,  -- 1 unit = rate_to_base units of the base currency
    is_active    BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS financial_years (
    id         UUID PRIMARY KEY,
    label      TEXT NOT NULL UNIQUE,
    start_date DATE NOT NULL,
    end_date   DATE NOT NULL,
    is_active  BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS stages (
    id          UUID PRIMARY KEY,
    name        TEXT NOT NULL,
    sort_order  INTEGER NOT NULL,
    probability INTEGER NOT NULL,
    stage_type  TEXT NOT NULL,  -- open | won | lost
    color       TEXT NOT NULL,
    is_active   BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    id                                UUID PRIMARY KEY,
    company_name                      TEXT NOT NULL,
    base_currency                     TEXT NOT NULL,
    close_date_required_from_stage_id UUID REFERENCES stages(id),
    current_fy_id                     UUID REFERENCES financial_years(id),
    probability_override_roles        TEXT,  -- comma-separated role codes
    planning_roles                    TEXT,  -- comma-separated role codes
    org_level_names                   TEXT,  -- comma-separated
    updated_at                        TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS lookup_values (
    id         UUID PRIMARY KEY,
    category   TEXT NOT NULL,  -- LOSS_REASON | ACTIVITY_TYPE | ACTIVITY_PURPOSE | LEAD_SOURCE | CONTRIBUTOR_ROLE
    label      TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    is_active  BOOLEAN NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_lookup_values_category ON lookup_values (category, sort_order);

CREATE TABLE IF NOT EXISTS dimensions (
    id           UUID PRIMARY KEY,
    name         TEXT NOT NULL UNIQUE,
    description  TEXT,
    sort_order   INTEGER NOT NULL,
    is_active    BOOLEAN NOT NULL,
    is_mandatory BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS dimension_values (
    id           UUID PRIMARY KEY,
    dimension_id UUID NOT NULL REFERENCES dimensions(id),
    label        TEXT NOT NULL,
    sort_order   INTEGER NOT NULL,
    is_active    BOOLEAN NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_dimension_values_dimension ON dimension_values (dimension_id, sort_order);
