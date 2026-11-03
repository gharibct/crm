-- Sales targets (annual + quarterly, base currency) on any combination of org
-- unit / salesperson / dimension values. Overlapping targets are allowed.

CREATE TABLE IF NOT EXISTS targets (
    id                UUID PRIMARY KEY,
    name              TEXT NOT NULL,
    fy_id             UUID NOT NULL REFERENCES financial_years(id),
    status            TEXT NOT NULL,  -- Draft | Published
    annual            NUMERIC(18, 2) NOT NULL,
    q1                NUMERIC(18, 2) NOT NULL,
    q2                NUMERIC(18, 2) NOT NULL,
    q3                NUMERIC(18, 2) NOT NULL,
    q4                NUMERIC(18, 2) NOT NULL,
    org_unit_id       UUID REFERENCES org_units(id),
    include_sub_units BOOLEAN NOT NULL,
    salesperson_id    UUID REFERENCES users(id),
    notes             TEXT,
    created_by        UUID NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ NOT NULL,
    updated_at        TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_targets_fy ON targets (fy_id, status);
CREATE INDEX IF NOT EXISTS ix_targets_org_unit ON targets (org_unit_id) WHERE org_unit_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_targets_salesperson ON targets (salesperson_id) WHERE salesperson_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS target_dimension_values (
    id           UUID PRIMARY KEY,
    target_id    UUID NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    dimension_id UUID NOT NULL REFERENCES dimensions(id),
    value_id     UUID NOT NULL REFERENCES dimension_values(id),
    UNIQUE (target_id, dimension_id)
);
