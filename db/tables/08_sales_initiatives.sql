-- Unified Sales Initiative (Prospect / Lead / Opportunity are Main Status values of
-- one entity) with classifications, contributors, contacts + roles, line items and
-- stage history.

CREATE TABLE IF NOT EXISTS sales_initiatives (
    id                        UUID PRIMARY KEY,
    code                      TEXT NOT NULL UNIQUE,
    name                      TEXT NOT NULL,
    account_id                UUID NOT NULL REFERENCES accounts(id),
    main_status               TEXT NOT NULL,  -- Prospect | Lead | Opportunity
    sub_stage_id              UUID NOT NULL REFERENCES sub_stages(id),
    stage_effective_date      DATE NOT NULL,  -- business-effective date of the current sub-stage (ageing)
    owner_id                  UUID NOT NULL REFERENCES users(id),
    sales_team_id             UUID REFERENCES sales_teams(id),
    geography_id              UUID REFERENCES geographies(id),
    region_id                 UUID REFERENCES regions(id),
    lead_type_id              UUID REFERENCES lookup_values(id),
    lead_source_id            UUID REFERENCES lookup_values(id),
    business_category_id      UUID REFERENCES lookup_values(id),
    currency                  TEXT NOT NULL,
    provisional_value         NUMERIC(18, 2),          -- used while there are no line items
    estimated_value           NUMERIC(18, 2) NOT NULL, -- sum of line items, else provisional value
    probability               INTEGER NOT NULL,
    probability_overridden    BOOLEAN NOT NULL,
    probability_justification TEXT,
    expected_close_date       DATE,
    actual_close_date         DATE,
    next_step                 TEXT,
    next_follow_up_date       DATE,
    description               TEXT,
    bant_budget               TEXT,
    bant_authority            TEXT,
    bant_need                 TEXT,  -- the specific business requirement (needed for Opportunity)
    bant_timeline             TEXT,
    qualification_remarks     TEXT,
    loss_reason_id            UUID REFERENCES lookup_values(id),
    closure_remarks           TEXT,
    on_hold                   BOOLEAN NOT NULL,
    hold_reason_id            UUID REFERENCES lookup_values(id),
    hold_remarks              TEXT,
    hold_resume_date          DATE,
    disposition               TEXT,  -- Unqualified | Not Interested (early-stage outcome)
    disposition_remarks       TEXT,
    disposition_date          DATE,
    origin_initiative_id      UUID REFERENCES sales_initiatives(id),
    origin_type               TEXT,  -- Split | Follow-on
    origin_at                 TIMESTAMPTZ,
    created_by                UUID NOT NULL REFERENCES users(id),
    updated_by                UUID NOT NULL REFERENCES users(id),
    created_at                TIMESTAMPTZ NOT NULL,
    updated_at                TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_si_account ON sales_initiatives (account_id);
CREATE INDEX IF NOT EXISTS ix_si_owner ON sales_initiatives (owner_id);
CREATE INDEX IF NOT EXISTS ix_si_team ON sales_initiatives (sales_team_id);
CREATE INDEX IF NOT EXISTS ix_si_status ON sales_initiatives (main_status, sub_stage_id);
CREATE INDEX IF NOT EXISTS ix_si_geography ON sales_initiatives (geography_id);
CREATE INDEX IF NOT EXISTS ix_si_region ON sales_initiatives (region_id);
CREATE INDEX IF NOT EXISTS ix_si_expected_close ON sales_initiatives (expected_close_date);
CREATE INDEX IF NOT EXISTS ix_si_actual_close ON sales_initiatives (actual_close_date) WHERE actual_close_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_si_origin ON sales_initiatives (origin_initiative_id) WHERE origin_initiative_id IS NOT NULL;

-- One value per classification per initiative.
CREATE TABLE IF NOT EXISTS initiative_classification_values (
    id                UUID PRIMARY KEY,
    initiative_id     UUID NOT NULL REFERENCES sales_initiatives(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    value_id          UUID NOT NULL REFERENCES classification_values(id),
    UNIQUE (initiative_id, classification_id)
);

CREATE INDEX IF NOT EXISTS ix_icv_value ON initiative_classification_values (classification_id, value_id);

-- Contributors never receive booking credit.
CREATE TABLE IF NOT EXISTS initiative_contributors (
    id            UUID PRIMARY KEY,
    initiative_id UUID NOT NULL REFERENCES sales_initiatives(id) ON DELETE CASCADE,
    user_id       UUID NOT NULL REFERENCES users(id),
    role_id       UUID NOT NULL REFERENCES lookup_values(id),
    UNIQUE (initiative_id, user_id)
);

CREATE INDEX IF NOT EXISTS ix_initiative_contributors_user ON initiative_contributors (user_id);

CREATE TABLE IF NOT EXISTS initiative_contacts (
    id            UUID PRIMARY KEY,
    initiative_id UUID NOT NULL REFERENCES sales_initiatives(id) ON DELETE CASCADE,
    contact_id    UUID NOT NULL REFERENCES contacts(id),
    UNIQUE (initiative_id, contact_id)
);

CREATE INDEX IF NOT EXISTS ix_initiative_contacts_contact ON initiative_contacts (contact_id);

-- A contact may hold several roles in the same initiative; roles are optional.
CREATE TABLE IF NOT EXISTS initiative_contact_roles (
    id                    UUID PRIMARY KEY,
    initiative_contact_id UUID NOT NULL REFERENCES initiative_contacts(id) ON DELETE CASCADE,
    role_id               UUID NOT NULL REFERENCES lookup_values(id),
    UNIQUE (initiative_contact_id, role_id)
);

CREATE TABLE IF NOT EXISTS initiative_line_items (
    id                  UUID PRIMARY KEY,
    initiative_id       UUID NOT NULL REFERENCES sales_initiatives(id) ON DELETE CASCADE,
    line_number         INTEGER NOT NULL,
    category_id         UUID NOT NULL REFERENCES lookup_values(id),
    description         TEXT NOT NULL,
    quantity            NUMERIC(18, 2),
    unit_price          NUMERIC(18, 2),
    line_value          NUMERIC(18, 2) NOT NULL,  -- quantity x unit price, or entered directly
    revenue_stream_id   UUID REFERENCES lookup_values(id),
    arr                 NUMERIC(18, 2),
    remarks             TEXT,
    UNIQUE (initiative_id, line_number)
);

-- Every Main Status / Sub-Stage change. A split initiative shows its origin's rows
-- recorded up to origin_at, then its own (nothing is copied).
CREATE TABLE IF NOT EXISTS initiative_history (
    id                UUID PRIMARY KEY,
    initiative_id     UUID NOT NULL REFERENCES sales_initiatives(id) ON DELETE CASCADE,
    from_main_status  TEXT,
    from_sub_stage_id UUID REFERENCES sub_stages(id),
    to_main_status    TEXT NOT NULL,
    to_sub_stage_id   UUID NOT NULL REFERENCES sub_stages(id),
    effective_date    DATE NOT NULL,
    probability       INTEGER NOT NULL,
    is_backward       BOOLEAN NOT NULL,
    remarks           TEXT,
    changed_by        UUID REFERENCES users(id),
    recorded_at       TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_initiative_history_si ON initiative_history (initiative_id, recorded_at);
