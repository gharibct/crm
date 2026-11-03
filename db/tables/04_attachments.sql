-- Files attached to any entity, polymorphic by (entity_type, entity_id). No FK to
-- the owner: its endpoint module registers in services/attachments.py. The file
-- itself is on disk under DOCUMENT_STORAGE_DIR.

CREATE TABLE IF NOT EXISTS attachments (
    id          UUID PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id   UUID NOT NULL,
    file_name   TEXT NOT NULL,
    file_path   TEXT NOT NULL,
    file_size   BIGINT NOT NULL,
    uploaded_by UUID REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_attachments_entity ON attachments (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS ix_attachments_uploaded_by ON attachments (uploaded_by);
