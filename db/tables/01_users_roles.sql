-- Roles and users. Ids and timestamps are filled in code (CRUDBase.create), not by DB defaults.
-- Value sets (role codes, statuses) are enforced by Pydantic enums, not CHECK constraints.

CREATE TABLE IF NOT EXISTS roles (
    id          UUID PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT,
    is_active   BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id            UUID PRIMARY KEY,
    ldap_username TEXT NOT NULL UNIQUE,
    full_name     TEXT NOT NULL,
    job_title     TEXT,
    email         TEXT NOT NULL UNIQUE,
    role_id       UUID NOT NULL REFERENCES roles(id),
    is_active     BOOLEAN NOT NULL,
    password_hash TEXT,
    entra_oid     TEXT,
    last_login_at TIMESTAMPTZ,
    last_seen_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL,
    updated_at    TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_users_role_id ON users (role_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_entra_oid ON users (entra_oid) WHERE entra_oid IS NOT NULL;
-- user_type, sales_org_id, reports_to_id, visibility_profile_id are added in 12_access_control.sql
-- (they reference tables created there).
