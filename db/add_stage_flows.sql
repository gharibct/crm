-- Multiple stage flows (decision 2026-12-11). Idempotent; run after add_analysis_explorer.sql.
-- Today's open sub-stages become the "Standard" flow of their Main Status (the default), and every lead and
-- opportunity is put on it. Closing stages (won / lost) stay without a flow: every opportunity flow shares them.
CREATE TABLE IF NOT EXISTS stage_flows (
    id          UUID PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT,
    main_status TEXT NOT NULL,
    is_default  BOOLEAN NOT NULL,
    is_active   BOOLEAN NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_flows_default ON stage_flows (main_status) WHERE is_default;

ALTER TABLE sub_stages ADD COLUMN IF NOT EXISTS flow_id UUID REFERENCES stage_flows(id);
CREATE INDEX IF NOT EXISTS ix_sub_stages_flow_id ON sub_stages (flow_id);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS flow_id UUID REFERENCES stage_flows(id);
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS flow_id UUID REFERENCES stage_flows(id);

INSERT INTO stage_flows (id, code, name, description, main_status, is_default, is_active, created_at, updated_at)
SELECT gen_random_uuid(), v.code, 'Standard', 'The stages in use before stage flows (2026-12-11).', v.main_status,
       TRUE, TRUE, now(), now()
FROM (VALUES ('LEAD-STANDARD', 'Lead'), ('OPP-STANDARD', 'Opportunity')) AS v(code, main_status)
WHERE NOT EXISTS (SELECT 1 FROM stage_flows f WHERE f.main_status = v.main_status);

UPDATE sub_stages s SET flow_id = f.id
FROM stage_flows f
WHERE s.flow_id IS NULL AND s.stage_type = 'open' AND f.main_status = s.main_status AND f.is_default;

UPDATE leads SET flow_id = (SELECT id FROM stage_flows WHERE main_status = 'Lead' AND is_default) WHERE flow_id IS NULL;
UPDATE opportunities SET flow_id = (SELECT id FROM stage_flows WHERE main_status = 'Opportunity' AND is_default)
WHERE flow_id IS NULL;
