-- AI agents (docs/AI_AGENTS.md). Idempotent. Run from the db/ folder on an existing database (after add_mcp.sql):
--   psql -v ON_ERROR_STOP=1 -d <database> -f add_agents.sql
-- Everything stays off: the Administration switches default to false and no role is given the "AI agents" permissions
-- (agent.capture, agent.review); grant them in Role Management.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS capture_agent_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS review_agent_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS email_channel_enabled BOOLEAN NOT NULL DEFAULT FALSE;
\ir tables/17_agents.sql
