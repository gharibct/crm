-- Ownership history of accounts, leads and opportunities: "from <date> to <date>, <owner> owned this record".
-- One open period (to_date NULL) per record once its owner has changed; written by services/ownership.py from the
-- individual edit screens and the Bulk Ownership Transfer screen alike. Records never transferred have no rows: their
-- history is derived on read (created date -> today, current owner, earlier audited owner changes).
CREATE TABLE IF NOT EXISTS ownership_periods (
    id          UUID PRIMARY KEY,
    entity_type TEXT NOT NULL,            -- account | lead | opportunity (schemas.enums.OwnedEntity)
    entity_id   UUID NOT NULL,            -- no FK: one table for three record types; deletes clean up in code
    owner_id    UUID NOT NULL REFERENCES users(id),
    from_date   DATE NOT NULL,
    to_date     DATE,                     -- NULL = current owner
    reason      TEXT,                     -- why ownership moved to this owner
    changed_by  UUID REFERENCES users(id),
    recorded_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ownership_periods_entity ON ownership_periods (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS ix_ownership_periods_owner_id ON ownership_periods (owner_id);
