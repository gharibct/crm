-- Admin-maintained configuration (Administration & Configuration module). Value
-- sets (main_status, stage_type, lookup category) are enforced by Pydantic enums.
-- Configuration rows are deactivated, never deleted, so history keeps its references.

-- Every figure is reported in USD (docs/REQUIREMENTS.md, Currency): 1 unit of
-- `code` = rate_to_usd US dollars. Static rates maintained by an Administrator.
CREATE TABLE IF NOT EXISTS currencies (
    id          UUID PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    symbol      TEXT NOT NULL,
    rate_to_usd NUMERIC(18, 6) NOT NULL,
    is_active   BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS financial_years (
    id         UUID PRIMARY KEY,
    label      TEXT NOT NULL UNIQUE,
    start_date DATE NOT NULL,
    end_date   DATE NOT NULL,
    is_active  BOOLEAN NOT NULL
);

-- Simple configurable lists: loss reasons, activity types / purposes, lead sources,
-- lead types, business categories, contributor roles, contact roles, account types,
-- hold reasons, sales item categories, revenue streams, task templates (titles offered as quick picks).
-- is_interaction is only meaningful for ACTIVITY_TYPE: whether an activity of that
-- type updates the Account's Last Interaction Date. is_key_role only for CONTACT_ROLE:
-- an Approved account without an Active contact in a key role has a coverage gap.
-- DEPARTMENT holds the contact departments.
CREATE TABLE IF NOT EXISTS lookup_values (
    id             UUID PRIMARY KEY,
    category       TEXT NOT NULL,
    label          TEXT NOT NULL,
    description    TEXT,
    sort_order     INTEGER NOT NULL,
    is_interaction BOOLEAN NOT NULL,
    is_key_role    BOOLEAN NOT NULL,
    is_active      BOOLEAN NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_lookup_values_category ON lookup_values (category, sort_order);

-- Configurable Sub-Stages of the Lead and Opportunity modules (main_status says which). stage_type open | won | lost;
-- only Opportunity sub-stages carry a funnel code. The *_required flags make a field
-- mandatory from this sub-stage onwards (later Opportunity sub-stages included).
-- activity_purpose_id: the ACTIVITY_PURPOSE suggested when logging an activity on an
-- lead or opportunity in this sub-stage (a suggestion only, never enforced).
-- Stage flows (decision 2026-12-11): named sets of open sub-stages for leads or opportunities. One default flow per
-- Main Status; a record may follow any active flow of its kind. Closing stages (Closed Won, Closed Won - Extension,
-- Closed Lost) belong to no flow: every opportunity flow shares them.
CREATE TABLE IF NOT EXISTS stage_flows (
    id          UUID PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT,
    main_status TEXT NOT NULL,            -- Lead | Opportunity
    is_default  BOOLEAN NOT NULL,
    is_active   BOOLEAN NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_flows_default ON stage_flows (main_status) WHERE is_default;

CREATE TABLE IF NOT EXISTS sub_stages (
    id                         UUID PRIMARY KEY,
    main_status                TEXT NOT NULL,  -- Lead | Opportunity (Prospect folded into Lead, 2026-11-27)
    flow_id                    UUID REFERENCES stage_flows(id),  -- open stages: their flow; closing stages: NULL (shared)
    name                       TEXT NOT NULL,
    description                TEXT,
    sort_order                 INTEGER NOT NULL,
    probability                INTEGER NOT NULL,
    stage_type                 TEXT NOT NULL,
    funnel_code                TEXT,           -- L3 | L2 | L1 | L0 | L0-X | Lost
    color                      TEXT NOT NULL,
    close_date_required        BOOLEAN NOT NULL,
    business_category_required BOOLEAN NOT NULL,
    line_items_required        BOOLEAN NOT NULL,
    activity_purpose_id        UUID REFERENCES lookup_values(id),
    is_active                  BOOLEAN NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_sub_stages_status ON sub_stages (main_status, sort_order);
CREATE INDEX IF NOT EXISTS ix_sub_stages_flow_id ON sub_stages (flow_id);

CREATE TABLE IF NOT EXISTS app_settings (
    id                          UUID PRIMARY KEY,
    company_name                TEXT NOT NULL,
    current_fy_id               UUID REFERENCES financial_years(id),
    engagement_inactivity_months INTEGER NOT NULL,
    account_stale_days          INTEGER NOT NULL,  -- "Need attention": no interaction for more than this
    l0x_mode                    TEXT NOT NULL DEFAULT 'later_year_and_extension',  -- L0xMode: L0-X under the revenue measure
    assistant_enabled           BOOLEAN NOT NULL DEFAULT FALSE,  -- Ask CRMpulse on for users (Administration -> AI assistant)
    mcp_enabled                 BOOLEAN NOT NULL DEFAULT FALSE,  -- Claude connector on (Administration -> AI assistant)
    capture_agent_enabled       BOOLEAN NOT NULL DEFAULT FALSE,  -- AI agents (docs/AI_AGENTS.md), same screen
    review_agent_enabled        BOOLEAN NOT NULL DEFAULT FALSE,
    email_channel_enabled       BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at                  TIMESTAMPTZ NOT NULL
);
