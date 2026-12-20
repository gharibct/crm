-- AI agents (docs/AI_AGENTS.md): capture conversations and what they saved, the mailbox log, weekly pipeline snapshots
-- and the weekly review. Enums live in backend/app/schemas/enums.py.
CREATE TABLE IF NOT EXISTS agent_conversations (
    id              UUID PRIMARY KEY,
    agent           TEXT NOT NULL,                        -- capture
    user_id         UUID NOT NULL REFERENCES users(id),
    acting_user_id  UUID NOT NULL REFERENCES users(id),   -- differs under Work as; its scope and permissions apply
    channel         TEXT NOT NULL,                        -- email | web
    thread_key      TEXT,                                 -- Graph conversationId (email)
    status          TEXT NOT NULL,                        -- AgentConversationStatus
    messages        JSONB NOT NULL,                       -- the agent's message history; [] when AGENT_LOG_TEXT=false
    draft           JSONB NOT NULL,
    deferred        JSONB,                                -- the pending request_commit
    turns           INTEGER NOT NULL,
    expires_at      TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL,
    updated_at      TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_agent_conv_thread ON agent_conversations (channel, thread_key) WHERE thread_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_agent_conv_user ON agent_conversations (user_id, status);

-- What a confirmation created or changed.
CREATE TABLE IF NOT EXISTS agent_commits (
    id              UUID PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES agent_conversations(id),
    item_key        TEXT NOT NULL,
    entity          TEXT NOT NULL,
    action          TEXT NOT NULL,                        -- create | update | transition
    record_id       UUID NOT NULL,
    record_code     TEXT,
    created_at      TIMESTAMPTZ NOT NULL,
    updated_at      TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_agent_commits_conversation ON agent_commits (conversation_id);

-- Inbound mail: dedupe and the channel's audit trail. Never the message body.
CREATE TABLE IF NOT EXISTS mail_messages (
    id                  UUID PRIMARY KEY,
    internet_message_id TEXT NOT NULL UNIQUE,
    conversation_key    TEXT,
    sender              TEXT NOT NULL,
    user_id             UUID REFERENCES users(id),
    outcome             TEXT NOT NULL,                    -- MailOutcome
    received_at         TIMESTAMPTZ NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL,
    updated_at          TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS pipeline_snapshots (
    id                  UUID PRIMARY KEY,
    taken_on            DATE NOT NULL,
    opportunity_id      UUID NOT NULL REFERENCES opportunities(id),
    owner_id            UUID NOT NULL REFERENCES users(id),
    sub_stage_id        UUID NOT NULL,
    funnel              TEXT,
    probability         INTEGER,
    value_usd           NUMERIC(18,2),
    expected_close_date DATE,
    created_at          TIMESTAMPTZ NOT NULL,
    updated_at          TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pipeline_snapshot ON pipeline_snapshots (taken_on, opportunity_id);

CREATE TABLE IF NOT EXISTS agent_review_runs (
    id          UUID PRIMARY KEY,
    started_at  TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ,
    status      TEXT NOT NULL,                            -- ReviewRunStatus
    owner_id    UUID REFERENCES users(id),                -- "Run now" for one person; NULL = everyone
    owners      INTEGER,
    deals       INTEGER,
    model       TEXT,
    error       TEXT,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_deal_reviews (
    id             UUID PRIMARY KEY,
    run_id         UUID NOT NULL REFERENCES agent_review_runs(id),
    opportunity_id UUID NOT NULL REFERENCES opportunities(id),
    owner_id       UUID NOT NULL REFERENCES users(id),
    risk           TEXT NOT NULL,                         -- ReviewRisk
    reasons        JSONB NOT NULL,
    suggestions    JSONB NOT NULL,
    confidence     TEXT,
    status         TEXT NOT NULL,                         -- DealReviewStatus
    dismiss_reason TEXT,
    feedback       TEXT,                                  -- up | down | NULL
    created_at     TIMESTAMPTZ NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_deal_reviews_owner ON agent_deal_reviews (owner_id, run_id);

CREATE TABLE IF NOT EXISTS agent_commentaries (
    id         UUID PRIMARY KEY,
    run_id     UUID NOT NULL REFERENCES agent_review_runs(id),
    manager_id UUID NOT NULL REFERENCES users(id),
    headline   TEXT NOT NULL,
    sections   JSONB NOT NULL,
    inputs     JSONB NOT NULL,                            -- what the text was written from (the number check)
    fallback   BOOLEAN NOT NULL,                          -- template text: the model's failed the number check
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_agent_commentaries_manager ON agent_commentaries (manager_id, run_id);
