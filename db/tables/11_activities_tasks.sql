-- Sales Activities (primary context Account, Lead or Opportunity) and Tasks.

CREATE TABLE IF NOT EXISTS activities (
    id                 UUID PRIMARY KEY,
    code               TEXT NOT NULL UNIQUE,
    type_id            UUID NOT NULL REFERENCES lookup_values(id),
    purpose_id         UUID REFERENCES lookup_values(id),
    subject            TEXT NOT NULL,
    context_type       TEXT NOT NULL,  -- account | lead | opportunity
    account_id         UUID NOT NULL REFERENCES accounts(id),  -- derived from the lead / opportunity
    lead_id            UUID REFERENCES leads(id),
    opportunity_id     UUID REFERENCES opportunities(id),
    activity_at        TIMESTAMPTZ NOT NULL,
    owner_id           UUID NOT NULL REFERENCES users(id),
    notes              TEXT,
    follow_up_required BOOLEAN NOT NULL,
    created_by         UUID NOT NULL REFERENCES users(id),
    created_at         TIMESTAMPTZ NOT NULL,
    updated_at         TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_activities_account ON activities (account_id, activity_at);
CREATE INDEX IF NOT EXISTS ix_activities_lead ON activities (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_activities_opportunity ON activities (opportunity_id) WHERE opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_activities_owner ON activities (owner_id);
CREATE INDEX IF NOT EXISTS ix_activities_at ON activities (activity_at);

CREATE TABLE IF NOT EXISTS activity_contacts (
    id          UUID PRIMARY KEY,
    activity_id UUID NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    contact_id  UUID NOT NULL REFERENCES contacts(id),
    UNIQUE (activity_id, contact_id)
);

CREATE INDEX IF NOT EXISTS ix_activity_contacts_contact ON activity_contacts (contact_id);

CREATE TABLE IF NOT EXISTS tasks (
    id                 UUID PRIMARY KEY,
    code               TEXT NOT NULL UNIQUE,
    title              TEXT NOT NULL,
    description        TEXT,
    account_id         UUID REFERENCES accounts(id),
    lead_id            UUID REFERENCES leads(id),
    opportunity_id     UUID REFERENCES opportunities(id),
    source_activity_id UUID REFERENCES activities(id),
    parent_task_id     UUID REFERENCES tasks(id),
    assignee_id        UUID NOT NULL REFERENCES users(id),
    assigned_by        UUID NOT NULL REFERENCES users(id),
    due_date           DATE NOT NULL,
    status             TEXT NOT NULL,  -- Not Started | In Progress | Completed | Cancelled
    completed_at       TIMESTAMPTZ,
    closing_note       TEXT,           -- outcome (optional) when Completed, reason (required) when Cancelled
    created_by         UUID NOT NULL REFERENCES users(id),
    updated_by         UUID NOT NULL REFERENCES users(id),
    created_at         TIMESTAMPTZ NOT NULL,
    updated_at         TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_tasks_assignee ON tasks (assignee_id, status);
CREATE INDEX IF NOT EXISTS ix_tasks_assigned_by ON tasks (assigned_by);
CREATE INDEX IF NOT EXISTS ix_tasks_due ON tasks (due_date);
CREATE INDEX IF NOT EXISTS ix_tasks_account ON tasks (account_id) WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_tasks_lead ON tasks (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_tasks_opportunity ON tasks (opportunity_id) WHERE opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_tasks_activity ON tasks (source_activity_id) WHERE source_activity_id IS NOT NULL;
