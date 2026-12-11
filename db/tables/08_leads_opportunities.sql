-- Leads and Opportunities: two separate modules (decision 2026-11-27, replaces the unified Sales Initiative).
-- A Lead is qualified and then Converted into a new, linked Opportunity; Prospect is the first Lead stage.
-- Each has its own classifications, contacts + roles and stage history. Only Opportunities have line items (what is
-- sold: SBU, Product / Services, offering or product, each with a revenue schedule), contributors, probability /
-- forecast, hold, closure and split / follow-on.

CREATE TABLE IF NOT EXISTS leads (
    id                        UUID PRIMARY KEY,
    code                      TEXT NOT NULL UNIQUE,  -- LD-YYYY-NNNN
    legacy_code               TEXT,                  -- the SI-YYYY-NNNN code before the split (searchable)
    name                      TEXT NOT NULL,
    account_id                UUID NOT NULL REFERENCES accounts(id),
    sub_stage_id              UUID NOT NULL REFERENCES sub_stages(id),  -- a Lead sub-stage
    flow_id                   UUID REFERENCES stage_flows(id),          -- its stage flow (NULL: the default)
    stage_effective_date      DATE NOT NULL,
    owner_id                  UUID NOT NULL REFERENCES users(id),
    geography_id              UUID REFERENCES geographies(id),
    region_id                 UUID REFERENCES regions(id),
    lead_type_id              UUID REFERENCES lookup_values(id),
    lead_source_id            UUID REFERENCES lookup_values(id),
    business_category_id      UUID REFERENCES lookup_values(id),
    currency                  TEXT NOT NULL,
    provisional_value         NUMERIC(18, 2),          -- used while there are no line items
    indicative_value          NUMERIC(18, 2) NOT NULL, -- the provisional value; indicative only, never pipeline
    exchange_rate             NUMERIC(18, 10) NOT NULL, -- 1 unit of currency = rate USD, fixed at creation
    indicative_value_usd      NUMERIC(18, 2) NOT NULL,  -- stored; screens and reports never convert
    next_step                 TEXT,
    next_follow_up_date       DATE,
    description               TEXT,
    bant_budget               TEXT,
    bant_authority            TEXT,
    bant_need                 TEXT,
    bant_timeline             TEXT,
    qualification_remarks     TEXT,
    status                    TEXT NOT NULL,  -- open | converted | disqualified
    disposition               TEXT,           -- Unqualified | Not Interested (when disqualified)
    disposition_remarks       TEXT,
    disposition_date          DATE,
    -- No FK: opportunities.lead_id points back here, and SQLite can't add an FK later. services/leads.convert sets
    -- both sides in one transaction.
    converted_opportunity_id  UUID,
    converted_at              TIMESTAMPTZ,
    created_by                UUID NOT NULL REFERENCES users(id),
    updated_by                UUID NOT NULL REFERENCES users(id),
    created_at                TIMESTAMPTZ NOT NULL,
    updated_at                TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_lead_account ON leads (account_id);
CREATE INDEX IF NOT EXISTS ix_lead_owner ON leads (owner_id);
CREATE INDEX IF NOT EXISTS ix_lead_status ON leads (status, sub_stage_id);
CREATE INDEX IF NOT EXISTS ix_lead_geography ON leads (geography_id);
CREATE INDEX IF NOT EXISTS ix_lead_region ON leads (region_id);
CREATE INDEX IF NOT EXISTS ix_lead_legacy_code ON leads (legacy_code) WHERE legacy_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_lead_converted ON leads (converted_opportunity_id) WHERE converted_opportunity_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lead_classification_values (
    id                UUID PRIMARY KEY,
    lead_id           UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    value_id          UUID NOT NULL REFERENCES classification_values(id),
    UNIQUE (lead_id, classification_id)
);

CREATE INDEX IF NOT EXISTS ix_lcv_value ON lead_classification_values (classification_id, value_id);

CREATE TABLE IF NOT EXISTS lead_contacts (
    id         UUID PRIMARY KEY,
    lead_id    UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES contacts(id),
    UNIQUE (lead_id, contact_id)
);

CREATE INDEX IF NOT EXISTS ix_lead_contacts_contact ON lead_contacts (contact_id);

CREATE TABLE IF NOT EXISTS lead_contact_roles (
    id              UUID PRIMARY KEY,
    lead_contact_id UUID NOT NULL REFERENCES lead_contacts(id) ON DELETE CASCADE,
    role_id         UUID NOT NULL REFERENCES lookup_values(id),
    UNIQUE (lead_contact_id, role_id)
);

-- Every Lead sub-stage change (and the Convert / Disqualify outcome is on the lead row itself).
CREATE TABLE IF NOT EXISTS lead_history (
    id                UUID PRIMARY KEY,
    lead_id           UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    from_sub_stage_id UUID REFERENCES sub_stages(id),
    to_sub_stage_id   UUID NOT NULL REFERENCES sub_stages(id),
    effective_date    DATE NOT NULL,
    is_backward       BOOLEAN NOT NULL,
    remarks           TEXT,
    changed_by        UUID REFERENCES users(id),
    recorded_at       TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_lead_history_lead ON lead_history (lead_id, recorded_at);

CREATE TABLE IF NOT EXISTS opportunities (
    id                        UUID PRIMARY KEY,
    code                      TEXT NOT NULL UNIQUE,  -- OP-YYYY-NNNN
    legacy_code               TEXT,                  -- the SI-YYYY-NNNN code before the split (searchable)
    name                      TEXT NOT NULL,
    account_id                UUID NOT NULL REFERENCES accounts(id),
    lead_id                   UUID REFERENCES leads(id),  -- the lead it was converted from
    sub_stage_id              UUID NOT NULL REFERENCES sub_stages(id),  -- an Opportunity sub-stage
    flow_id                   UUID REFERENCES stage_flows(id),          -- its stage flow (NULL: the default)
    stage_effective_date      DATE NOT NULL,
    owner_id                  UUID NOT NULL REFERENCES users(id),
    geography_id              UUID REFERENCES geographies(id),
    region_id                 UUID REFERENCES regions(id),
    lead_type_id              UUID REFERENCES lookup_values(id),
    lead_source_id            UUID REFERENCES lookup_values(id),
    business_category_id      UUID REFERENCES lookup_values(id),
    currency                  TEXT NOT NULL,
    provisional_value         NUMERIC(18, 2),
    estimated_value           NUMERIC(18, 2) NOT NULL,
    exchange_rate             NUMERIC(18, 10) NOT NULL, -- 1 unit of currency = rate USD, fixed at creation
    estimated_value_usd       NUMERIC(18, 2) NOT NULL,  -- stored; screens and reports never convert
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
    bant_need                 TEXT,
    bant_timeline             TEXT,
    qualification_remarks     TEXT,
    loss_reason_id            UUID REFERENCES lookup_values(id),
    closure_remarks           TEXT,
    po_number                 TEXT,  -- PO / Contract Number, mandatory on Closed Won
    po_attachment_id          UUID REFERENCES attachments(id),  -- PO / Contract file, mandatory on Closed Won
    on_hold                   BOOLEAN NOT NULL,
    hold_reason_id            UUID REFERENCES lookup_values(id),
    hold_remarks              TEXT,
    hold_resume_date          DATE,
    origin_opportunity_id     UUID REFERENCES opportunities(id),
    origin_type               TEXT,  -- Split | Follow-on
    origin_at                 TIMESTAMPTZ,
    created_by                UUID NOT NULL REFERENCES users(id),
    updated_by                UUID NOT NULL REFERENCES users(id),
    created_at                TIMESTAMPTZ NOT NULL,
    updated_at                TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_opp_account ON opportunities (account_id);
CREATE INDEX IF NOT EXISTS ix_opp_owner ON opportunities (owner_id);
CREATE INDEX IF NOT EXISTS ix_opp_stage ON opportunities (sub_stage_id);
CREATE INDEX IF NOT EXISTS ix_opp_geography ON opportunities (geography_id);
CREATE INDEX IF NOT EXISTS ix_opp_region ON opportunities (region_id);
CREATE INDEX IF NOT EXISTS ix_opp_po_attachment ON opportunities (po_attachment_id);
CREATE INDEX IF NOT EXISTS ix_opp_expected_close ON opportunities (expected_close_date);
CREATE INDEX IF NOT EXISTS ix_opp_actual_close ON opportunities (actual_close_date) WHERE actual_close_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_opp_origin ON opportunities (origin_opportunity_id) WHERE origin_opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_opp_lead ON opportunities (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_opp_legacy_code ON opportunities (legacy_code) WHERE legacy_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS opportunity_classification_values (
    id                UUID PRIMARY KEY,
    opportunity_id    UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    value_id          UUID NOT NULL REFERENCES classification_values(id),
    UNIQUE (opportunity_id, classification_id)
);

CREATE INDEX IF NOT EXISTS ix_ocv_value ON opportunity_classification_values (classification_id, value_id);

-- Contributors never receive booking credit.
CREATE TABLE IF NOT EXISTS opportunity_contributors (
    id             UUID PRIMARY KEY,
    opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    user_id        UUID NOT NULL REFERENCES users(id),
    role_id        UUID NOT NULL REFERENCES lookup_values(id),
    UNIQUE (opportunity_id, user_id)
);

CREATE INDEX IF NOT EXISTS ix_opportunity_contributors_user ON opportunity_contributors (user_id);

CREATE TABLE IF NOT EXISTS opportunity_contacts (
    id             UUID PRIMARY KEY,
    opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    contact_id     UUID NOT NULL REFERENCES contacts(id),
    UNIQUE (opportunity_id, contact_id)
);

CREATE INDEX IF NOT EXISTS ix_opportunity_contacts_contact ON opportunity_contacts (contact_id);

CREATE TABLE IF NOT EXISTS opportunity_contact_roles (
    id                     UUID PRIMARY KEY,
    opportunity_contact_id UUID NOT NULL REFERENCES opportunity_contacts(id) ON DELETE CASCADE,
    role_id                UUID NOT NULL REFERENCES lookup_values(id),
    UNIQUE (opportunity_contact_id, role_id)
);

-- What is sold (decision 2026-11-27): each line has its SBU and is Product or Services; a Services line names its
-- Service Offering, a Product line its Product (values of the SBU / OFFERING / PRODUCT classifications, which are
-- line-level, not header classifications). The opportunity value is the sum of its lines.
CREATE TABLE IF NOT EXISTS opportunity_line_items (
    id                UUID PRIMARY KEY,
    opportunity_id    UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    line_number       INTEGER NOT NULL,
    sbu_value_id      UUID NOT NULL REFERENCES classification_values(id),
    item_type         TEXT NOT NULL,  -- Product | Services
    offering_value_id UUID REFERENCES classification_values(id),  -- Services lines
    product_value_id  UUID REFERENCES classification_values(id),  -- Product lines
    description       TEXT NOT NULL,
    quantity          NUMERIC(18, 2),
    unit_price        NUMERIC(18, 2),
    line_value        NUMERIC(18, 2) NOT NULL,
    line_value_usd    NUMERIC(18, 2) NOT NULL,
    revenue_stream_id UUID REFERENCES lookup_values(id),
    arr               NUMERIC(18, 2),
    remarks           TEXT,
    -- Active | Dropped (schemas.enums.LineStatus, decision 2026-12-02): a dropped line is kept but never counts.
    status            TEXT NOT NULL DEFAULT 'Active',
    status_changed_at TIMESTAMPTZ,
    drop_reason_id    UUID REFERENCES lookup_values(id),  -- LOSS_REASON list
    drop_remarks      TEXT,
    UNIQUE (opportunity_id, line_number)
);

-- Values of line-level classifications other than SBU / OFFERING / PRODUCT (decision 2026-12-02): one per line per
-- classification (classifications.capture_level = 'Opportunity Line Item').
CREATE TABLE IF NOT EXISTS opportunity_line_classification_values (
    id                UUID PRIMARY KEY,
    line_item_id      UUID NOT NULL REFERENCES opportunity_line_items(id) ON DELETE CASCADE,
    classification_id UUID NOT NULL REFERENCES classifications(id),
    value_id          UUID NOT NULL REFERENCES classification_values(id),
    UNIQUE (line_item_id, classification_id)
);
CREATE INDEX IF NOT EXISTS ix_olcv_line ON opportunity_line_classification_values (line_item_id);
CREATE INDEX IF NOT EXISTS ix_olcv_value ON opportunity_line_classification_values (classification_id, value_id);

CREATE INDEX IF NOT EXISTS ix_oli_sbu ON opportunity_line_items (sbu_value_id);
CREATE INDEX IF NOT EXISTS ix_oli_offering ON opportunity_line_items (offering_value_id) WHERE offering_value_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_oli_product ON opportunity_line_items (product_value_id) WHERE product_value_id IS NOT NULL;

-- Revenue schedule of a line (Salesforce Revenue_Term__c): when its revenue is expected, in what amounts. The total
-- may differ from the line value (shown as unscheduled, never blocked).
-- Revenue projection (the Revenue tab; Salesforce Revenue_Term__c), decision 2026-11-29: per opportunity, for one
-- line or All (line_item_id NULL; a removed line's rows are deleted by the app, 2026-12-03). The period is a financial-year month or
-- quarter stored as its end date. Value sets (schemas.enums): period_type RevenuePeriod, status RevenueStatus.
-- milestone / payment_term_id / recognized_amount are kept from Salesforce and not edited.
CREATE TABLE IF NOT EXISTS opportunity_revenue_terms (
    id                UUID PRIMARY KEY,
    opportunity_id    UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    line_item_id      UUID REFERENCES opportunity_line_items(id) ON DELETE SET NULL,
    sr_no             INTEGER NOT NULL,
    description       TEXT,
    revenue_type_id   UUID REFERENCES lookup_values(id),  -- REVENUE_STREAM list
    period_type       TEXT NOT NULL,
    revenue_date      DATE NOT NULL,
    amount            NUMERIC(18, 2) NOT NULL,
    amount_usd        NUMERIC(18, 2) NOT NULL,
    status            TEXT NOT NULL,
    remarks           TEXT,
    milestone         TEXT,
    payment_term_id   UUID REFERENCES lookup_values(id),
    recognized_amount NUMERIC(18, 2),
    -- The row made when the opportunity is created (One-time, Projected, total value, expected close quarter);
    -- auto_sync: still follows the opportunity's value and expected close while it is the only row and unedited.
    system_generated  BOOLEAN NOT NULL DEFAULT FALSE,
    auto_sync         BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS ix_revenue_terms_line ON opportunity_revenue_terms (line_item_id, sr_no);
CREATE INDEX IF NOT EXISTS ix_revenue_terms_date ON opportunity_revenue_terms (revenue_date);
CREATE INDEX IF NOT EXISTS ix_opportunity_revenue_terms_opportunity_id ON opportunity_revenue_terms (opportunity_id);

-- Sale Items (decision 2026-11-29): what is actually delivered as per the order, from L1 (Commit) onwards; for one
-- line or All. Item type from the SALES_ITEM_CATEGORY list; quantity and price optional, value mandatory.
CREATE TABLE IF NOT EXISTS opportunity_sale_items (
    id             UUID PRIMARY KEY,
    opportunity_id UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    line_item_id   UUID REFERENCES opportunity_line_items(id) ON DELETE SET NULL,
    sr_no          INTEGER NOT NULL,
    item_type_id   UUID NOT NULL REFERENCES lookup_values(id),
    quantity       NUMERIC(18, 2),
    unit_price     NUMERIC(18, 2),
    value          NUMERIC(18, 2) NOT NULL,
    remarks        TEXT
);

CREATE INDEX IF NOT EXISTS ix_opportunity_sale_items_opportunity_id ON opportunity_sale_items (opportunity_id);
CREATE INDEX IF NOT EXISTS ix_opportunity_sale_items_line ON opportunity_sale_items (line_item_id);

-- Every Opportunity sub-stage change. A split opportunity shows its origin's rows recorded up to origin_at,
-- then its own (nothing is copied).
CREATE TABLE IF NOT EXISTS opportunity_history (
    id                UUID PRIMARY KEY,
    opportunity_id    UUID NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
    from_sub_stage_id UUID REFERENCES sub_stages(id),
    to_sub_stage_id   UUID NOT NULL REFERENCES sub_stages(id),
    effective_date    DATE NOT NULL,
    probability       INTEGER NOT NULL,
    is_backward       BOOLEAN NOT NULL,
    remarks           TEXT,
    changed_by        UUID REFERENCES users(id),
    recorded_at       TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_opportunity_history_opp ON opportunity_history (opportunity_id, recorded_at);
