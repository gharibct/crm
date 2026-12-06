CREATE TABLE IF NOT EXISTS notifications (
    id           UUID PRIMARY KEY,
    recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type         TEXT NOT NULL,
    title        TEXT NOT NULL,
    body         TEXT,
    link         TEXT,
    entity_type  TEXT,
    entity_id    UUID,
    data         JSONB,
    actor_id     UUID REFERENCES users(id),
    dedupe_key   TEXT,
    read_at      TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_notifications_recipient ON notifications (recipient_id, created_at DESC);
-- Partial unique index: only scan-generated rows carry a dedupe_key, and a
-- repeated scan must not re-notify the same recipient.
CREATE UNIQUE INDEX IF NOT EXISTS ux_notifications_dedupe
    ON notifications (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_activity_log (
    id          UUID PRIMARY KEY,
    user_id     UUID REFERENCES users(id),
    action      TEXT NOT NULL,
    entity_type TEXT,
    entity_id   UUID,
    details     JSONB,
    ip_address  INET,
    created_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_activity_entity ON user_activity_log (entity_type, entity_id);
-- User Access History (sign-in log, newest first).
CREATE INDEX IF NOT EXISTS ix_activity_action_time ON user_activity_log (action, created_at);
