-- Opportunities with their dimension values, contributors and stage history.

CREATE TABLE IF NOT EXISTS opportunities (
    id                        UUID PRIMARY KEY,
    code                      TEXT NOT NULL UNIQUE,
    name                      TEXT NOT NULL,
    account_id                UUID NOT NULL REFERENCES accounts(id),
    owner_id                  UUID NOT NULL REFERENCES users(id),
    org_unit_id               UUID NOT NULL REFERENCES org_units(id),
    value                     NUMERIC(18, 2) NOT NULL,
    currency                  TEXT NOT NULL,
    expected_close_date       DATE,
    stage_id                  UUID NOT NULL REFERENCES stages(id),
    probability               INTEGER NOT NULL,
    probability_overridden    BOOLEAN NOT NULL,
    probability_justification TEXT,
    description               TEXT,
    remarks                   TEXT,
    loss_reason_id            UUID REFERENCES lookup_values(id),
    loss_notes                TEXT,
    closed_date               DATE,
    lead_id                   UUID REFERENCES leads(id),
    sales_interest_id         UUID REFERENCES sales_interests(id),
    created_by                UUID NOT NULL REFERENCES users(id),
    created_at                TIMESTAMPTZ NOT NULL,
    updated_at                TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_opportunities_account ON opportunities (account_id);
CREATE INDEX IF NOT EXISTS ix_opportunities_owner ON opportunities (owner_id);
CREATE INDEX IF NOT EXISTS ix_opportunities_org_unit ON opportunities (org_unit_id);
CREATE INDEX IF NOT EXISTS ix_opportunities_stage ON opportunities (stage_id);
CREATE INDEX IF NOT EXISTS ix_opportunities_close ON opportunities (expected_close_date);
CREATE INDEX IF NOT EXISTS ix_opportunities_closed ON opportunities (closed_date) WHERE closed_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_opportunities_lead ON opportunities (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_opportunities_interest ON opportunities (sales_interest_id) WHERE sales_interest_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS opportunity_dimension_values (
    id             UUID PRIMARY KEY,
    opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    dimension_id   UUID NOT NULL REFERENCES dimensions(id),
    value_id       UUID NOT NULL REFERENCES dimension_values(id),
    UNIQUE (opportunity_id, dimension_id)
);

-- Dimension filters look opportunities up by (dimension, value).
CREATE INDEX IF NOT EXISTS ix_opp_dim_values_value ON opportunity_dimension_values (dimension_id, value_id);

CREATE TABLE IF NOT EXISTS opportunity_contributors (
    id               UUID PRIMARY KEY,
    opportunity_id   UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    user_id          UUID NOT NULL REFERENCES users(id),
    contributor_role TEXT NOT NULL,
    UNIQUE (opportunity_id, user_id)
);

CREATE INDEX IF NOT EXISTS ix_opp_contributors_user ON opportunity_contributors (user_id);

CREATE TABLE IF NOT EXISTS opportunity_stage_history (
    id             UUID PRIMARY KEY,
    opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    from_stage_id  UUID REFERENCES stages(id),
    to_stage_id    UUID NOT NULL REFERENCES stages(id),
    effective_date DATE NOT NULL,
    probability    INTEGER NOT NULL,
    note           TEXT,
    changed_by     UUID REFERENCES users(id),
    recorded_at    TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_opp_stage_history_opp ON opportunity_stage_history (opportunity_id, recorded_at);
