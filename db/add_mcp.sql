-- CRMpulse MCP server, the Claude connector (docs/MCP_SERVER.md). Idempotent. Run from the db/ folder on an existing
-- database (after add_assistant_settings.sql):
--   psql -v ON_ERROR_STOP=1 -d <database> -f add_mcp.sql
-- Everything stays off: the Administration switch defaults to false and no role is given the "Ask CRMpulse > Use from
-- Claude" permission (assistant.mcp); grant it in Role Management.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS mcp_enabled BOOLEAN NOT NULL DEFAULT FALSE;
\ir tables/16_mcp_oauth.sql
