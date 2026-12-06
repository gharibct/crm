-- User Access History (2026-12-04; docs/REQUIREMENTS.md, Administration). Idempotent: safe to re-run. Additive only.
-- Hand to the release owner: do not apply to a shared database without their go-ahead.
--
-- 1. users.last_seen_at: last request in a valid session (a session outlives its sign-in).
-- 2. Index for the sign-in log (user_activity_log rows auth.login / auth.logout / work_as.*), newest first.

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS ix_activity_action_time ON user_activity_log (action, created_at);

COMMIT;
