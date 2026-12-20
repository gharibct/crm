-- Ask CRMpulse, the AI assistant (docs/AI_ASSISTANT.md): one row per question asked (or re-run), whatever its outcome.
-- The LLM never receives CRM data; this log holds what it returned (params) and what the backend resolved them to.
CREATE TABLE IF NOT EXISTS assistant_queries (
    id                UUID PRIMARY KEY,
    signed_in_user_id UUID NOT NULL REFERENCES users(id),
    acting_user_id    UUID NOT NULL REFERENCES users(id),  -- differs under Work as; the answer used this user's scope
    channel           TEXT NOT NULL,            -- AssistantChannel: web | email | mcp | agent
    question          TEXT,                     -- NULL when AI_LOG_QUESTIONS=false
    question_type     TEXT,                     -- AssistantQuestionType (channel mcp: the tool name; agent: AgentCall); NULL when it failed before routing
    params            JSONB,                    -- the validated LLM params (words)
    resolved          JSONB,                    -- resolved filters (ids + labels)
    status            TEXT NOT NULL,            -- AssistantStatus: answered | clarify | unsupported | no_access | no_data | failed
    error_code        TEXT,                     -- LLM_UNAVAILABLE | NOT_UNDERSTOOD | ...
    provider          TEXT,
    model             TEXT,
    llm_ms            INTEGER,
    total_ms          INTEGER,
    retried           BOOLEAN NOT NULL DEFAULT FALSE,
    feedback          TEXT,                     -- AssistantFeedback: up | down | NULL
    feedback_note     TEXT,
    created_at        TIMESTAMPTZ NOT NULL,
    updated_at        TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_assistant_queries_user_created ON assistant_queries (acting_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_assistant_queries_created ON assistant_queries (created_at DESC);
