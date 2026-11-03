-- Counters behind human-readable codes (OPP-2026-0001), see services/code_generator.py.

CREATE TABLE IF NOT EXISTS id_sequences (
    id          UUID PRIMARY KEY,
    entity_code TEXT NOT NULL,
    period_key  TEXT NOT NULL,
    last_number INTEGER NOT NULL,
    UNIQUE (entity_code, period_key)
);
