-- Activities (one polymorphic context each) and tasks. No FK on context_id: the
-- context is one of opportunities / accounts / leads / sales_interests.

CREATE TABLE IF NOT EXISTS activities (
    id           UUID PRIMARY KEY,
    type_id      UUID NOT NULL REFERENCES lookup_values(id),
    purpose_id   UUID REFERENCES lookup_values(id),
    subject      TEXT NOT NULL,
    activity_at  TIMESTAMPTZ NOT NULL,
    context_type TEXT NOT NULL,  -- opportunity | account | lead | interest
    context_id   UUID NOT NULL,
    notes        TEXT,
    remarks      TEXT,
    created_by   UUID NOT NULL REFERENCES users(id),
    created_at   TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_activities_context ON activities (context_type, context_id);
CREATE INDEX IF NOT EXISTS ix_activities_created_by ON activities (created_by);
CREATE INDEX IF NOT EXISTS ix_activities_at ON activities (activity_at);

CREATE TABLE IF NOT EXISTS tasks (
    id           UUID PRIMARY KEY,
    title        TEXT NOT NULL,
    description  TEXT,
    assignee_id  UUID NOT NULL REFERENCES users(id),
    department   TEXT NOT NULL,
    due_date     DATE NOT NULL,
    priority     TEXT NOT NULL,
    status       TEXT NOT NULL,
    context_type TEXT,
    context_id   UUID,
    created_by   UUID NOT NULL REFERENCES users(id),
    completed_at TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_tasks_assignee ON tasks (assignee_id, status);
CREATE INDEX IF NOT EXISTS ix_tasks_created_by ON tasks (created_by);
CREATE INDEX IF NOT EXISTS ix_tasks_due ON tasks (due_date);
CREATE INDEX IF NOT EXISTS ix_tasks_context ON tasks (context_type, context_id) WHERE context_id IS NOT NULL;
