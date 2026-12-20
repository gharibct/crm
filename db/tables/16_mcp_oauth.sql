-- CRMpulse MCP server, the Claude connector (docs/MCP_SERVER.md): CRMpulse is its own OAuth 2.1 authorization server.
-- Codes and tokens are random strings; only their SHA-256 hashes are stored.
CREATE TABLE IF NOT EXISTS mcp_oauth_clients (      -- created by dynamic client registration (RFC 7591)
    id            UUID PRIMARY KEY,
    client_id     TEXT NOT NULL UNIQUE,
    client_name   TEXT,                             -- what the client calls itself: shown, never trusted
    redirect_uris JSONB NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL,
    updated_at    TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_oauth_codes (        -- authorization codes: one use, 5 minutes
    id             UUID PRIMARY KEY,
    code_hash      TEXT NOT NULL UNIQUE,
    client_id      TEXT NOT NULL,
    user_id        UUID NOT NULL REFERENCES users(id),
    redirect_uri   TEXT NOT NULL,
    code_challenge TEXT NOT NULL,                   -- PKCE S256
    resource       TEXT NOT NULL,
    scope          TEXT,
    expires_at     TIMESTAMPTZ NOT NULL,
    used_at        TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_oauth_grants (       -- one per user + client connection; revocable
    id                 UUID PRIMARY KEY,
    client_id          TEXT NOT NULL,
    user_id            UUID NOT NULL REFERENCES users(id),
    access_hash        TEXT NOT NULL UNIQUE,
    access_expires_at  TIMESTAMPTZ NOT NULL,
    refresh_hash       TEXT NOT NULL UNIQUE,        -- replaced at every refresh: the old one stops working at once
    refresh_expires_at TIMESTAMPTZ NOT NULL,
    last_used_at       TIMESTAMPTZ,
    revoked_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL,
    updated_at         TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_mcp_grants_user ON mcp_oauth_grants (user_id);
