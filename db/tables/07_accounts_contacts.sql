-- Account Management and Contact Management.
-- lifecycle_status and engagement_status are system-derived (services/accounts.py)
-- and stored so lists can filter on them; nobody writes them through the API.

CREATE TABLE IF NOT EXISTS accounts (
    id                      UUID PRIMARY KEY,
    code                    TEXT NOT NULL UNIQUE,
    name                    TEXT NOT NULL,
    owner_id                UUID NOT NULL REFERENCES users(id),
    account_type_id         UUID REFERENCES lookup_values(id),
    parent_account_id       UUID REFERENCES accounts(id),
    hq                      TEXT,
    geography_id            UUID REFERENCES geographies(id),
    region_id               UUID REFERENCES regions(id),
    vertical_value_id       UUID REFERENCES classification_values(id),
    phone                   TEXT,
    website                 TEXT,
    currency                TEXT NOT NULL,
    billing_address         TEXT,
    description             TEXT,
    is_strategic            BOOLEAN NOT NULL,
    account_status          TEXT NOT NULL,  -- Fresh | Pending Approval | Sent Back | Approved | Inactive
    lifecycle_status        TEXT NOT NULL,  -- Prospect | Lead | Opportunity | Customer (derived)
    engagement_status       TEXT NOT NULL,  -- Active | Dormant (derived)
    last_interaction_date   DATE,           -- derived from qualifying activities
    verified_customer_since DATE,           -- verified historical customer (migration)
    is_hidden               BOOLEAN NOT NULL DEFAULT FALSE,  -- imported lead-company stubs: not shown in the app
    submitted_at            TIMESTAMPTZ,    -- approval workflow: last sent for approval
    review_remarks          TEXT,           -- approval workflow: the reviewer's last remark (why sent back)
    created_by              UUID NOT NULL REFERENCES users(id),
    created_at              TIMESTAMPTZ NOT NULL,
    updated_at              TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_accounts_owner ON accounts (owner_id);
CREATE INDEX IF NOT EXISTS ix_accounts_name ON accounts (lower(name));
CREATE INDEX IF NOT EXISTS ix_accounts_parent ON accounts (parent_account_id) WHERE parent_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_accounts_status ON accounts (account_status);
CREATE INDEX IF NOT EXISTS ix_accounts_geography ON accounts (geography_id);
CREATE INDEX IF NOT EXISTS ix_accounts_region ON accounts (region_id);

CREATE TABLE IF NOT EXISTS contacts (
    id              UUID PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    account_id      UUID NOT NULL REFERENCES accounts(id),
    first_name      TEXT NOT NULL,
    last_name       TEXT NOT NULL,
    designation     TEXT,
    department_id   UUID REFERENCES lookup_values(id),  -- DEPARTMENT list
    email           TEXT,
    mobile          TEXT,
    office_phone    TEXT,
    account_role_id UUID REFERENCES lookup_values(id),  -- the contact's role at Account level
    status          TEXT NOT NULL,                      -- Active | Inactive
    remarks         TEXT,
    created_by      UUID NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL,
    updated_at      TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_contacts_account ON contacts (account_id);
CREATE INDEX IF NOT EXISTS ix_contacts_department ON contacts (department_id) WHERE department_id IS NOT NULL;
-- Business Email is unique across contacts when provided.
CREATE UNIQUE INDEX IF NOT EXISTS ux_contacts_email ON contacts (lower(email)) WHERE email IS NOT NULL;
