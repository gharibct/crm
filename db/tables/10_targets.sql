-- Sales Targets & Allocation: one row per Financial Year + month for exactly ONE dimension value:
-- a geography, a region, a salesperson or one classification value (docs/REQUIREMENTS.md, Targets).
-- Targets of different dimensions are independent and never combined or summed; there are no
-- sales team targets. One target per type per value per month. Quarter and annual targets are the sums of months.
-- target_type (Measure, decision 2026-12-11): 'sales' (whole value at the actual close date) or 'revenue'
-- (revenue rows at their revenue dates).

CREATE TABLE IF NOT EXISTS targets (
    id                      UUID PRIMARY KEY,
    code                    TEXT NOT NULL UNIQUE,
    fy_id                   UUID NOT NULL REFERENCES financial_years(id),
    month                   INTEGER NOT NULL,  -- 1..12, month of the FY (1 = its first month)
    target_type             TEXT NOT NULL DEFAULT 'revenue',  -- Measure: sales | revenue
    dimension               TEXT NOT NULL,     -- TargetDimension: geography | region | salesperson | classification
    geography_id            UUID REFERENCES geographies(id),
    region_id               UUID REFERENCES regions(id),
    salesperson_id          UUID REFERENCES users(id),
    classification_id       UUID REFERENCES classifications(id),
    classification_value_id UUID REFERENCES classification_values(id),
    target_value            NUMERIC(18, 2) NOT NULL,
    currency                TEXT NOT NULL,
    remarks                 TEXT,
    created_by              UUID NOT NULL REFERENCES users(id),
    updated_by              UUID NOT NULL REFERENCES users(id),
    created_at              TIMESTAMPTZ NOT NULL,
    updated_at              TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_targets_period ON targets (fy_id, month);
CREATE INDEX IF NOT EXISTS ix_targets_dimension ON targets (fy_id, dimension);
-- One target per type per value per month.
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_geography ON targets (target_type, fy_id, month, geography_id)
    WHERE geography_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_region ON targets (target_type, fy_id, month, region_id)
    WHERE region_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_salesperson ON targets (target_type, fy_id, month, salesperson_id)
    WHERE salesperson_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_type_class_value ON targets (target_type, fy_id, month, classification_value_id)
    WHERE classification_value_id IS NOT NULL;
