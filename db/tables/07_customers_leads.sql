-- Accounts, contacts, leads and sales interests.

CREATE TABLE IF NOT EXISTS accounts (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL,
    industry   TEXT,
    geography  TEXT,
    owner_id   UUID NOT NULL REFERENCES users(id),
    email      TEXT,
    phone      TEXT,
    city       TEXT,
    remarks    TEXT,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_accounts_owner ON accounts (owner_id);
CREATE INDEX IF NOT EXISTS ix_accounts_name ON accounts (lower(name));

CREATE TABLE IF NOT EXISTS contacts (
    id          UUID PRIMARY KEY,
    account_id  UUID NOT NULL REFERENCES accounts(id),
    name        TEXT NOT NULL,
    designation TEXT,
    email       TEXT,
    phone       TEXT,
    remarks     TEXT,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_contacts_account ON contacts (account_id);

CREATE TABLE IF NOT EXISTS leads (
    id                   UUID PRIMARY KEY,
    name                 TEXT NOT NULL,
    company              TEXT NOT NULL,
    designation          TEXT,
    email                TEXT,
    phone                TEXT,
    source_id            UUID REFERENCES lookup_values(id),
    owner_id             UUID NOT NULL REFERENCES users(id),
    status               TEXT NOT NULL,
    notes                TEXT,
    remarks              TEXT,
    created_by           UUID NOT NULL REFERENCES users(id),
    converted_at         TIMESTAMPTZ,
    converted_account_id UUID REFERENCES accounts(id),
    converted_contact_id UUID REFERENCES contacts(id),
    created_at           TIMESTAMPTZ NOT NULL,
    updated_at           TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_leads_owner ON leads (owner_id);
CREATE INDEX IF NOT EXISTS ix_leads_status ON leads (status);
CREATE INDEX IF NOT EXISTS ix_leads_source ON leads (source_id);
CREATE INDEX IF NOT EXISTS ix_leads_converted_account ON leads (converted_account_id) WHERE converted_account_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sales_interests (
    id          UUID PRIMARY KEY,
    title       TEXT NOT NULL,
    account_id  UUID NOT NULL REFERENCES accounts(id),
    owner_id    UUID NOT NULL REFERENCES users(id),
    description TEXT,
    status      TEXT NOT NULL,
    remarks     TEXT,
    created_by  UUID NOT NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_sales_interests_account ON sales_interests (account_id);
CREATE INDEX IF NOT EXISTS ix_sales_interests_owner ON sales_interests (owner_id);

CREATE TABLE IF NOT EXISTS sales_interest_history (
    id          UUID PRIMARY KEY,
    interest_id UUID NOT NULL REFERENCES sales_interests(id) ON DELETE CASCADE,
    text        TEXT NOT NULL,
    created_by  UUID REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_sales_interest_history_interest ON sales_interest_history (interest_id, created_at);
