-- Ask CRMpulse, the AI assistant (docs/AI_ASSISTANT.md). Idempotent. Run from the db/ folder on an existing database:
--   psql -d <database> -f tables/15_assistant.sql
--   psql -d <database> -f add_assistant_settings.sql
-- The Administration switch (off by default) and the "Ask CRMpulse > Use" permission for the seeded sales roles
-- (Role Management can take it away or give it to other roles).
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS assistant_enabled BOOLEAN NOT NULL DEFAULT FALSE;

INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, 'assistant.ask'
FROM roles r
WHERE r.code IN ('ADMIN', 'SALES_HEAD', 'SALES_MANAGER', 'SALESPERSON')
ON CONFLICT (role_id, permission_code) DO NOTHING;
