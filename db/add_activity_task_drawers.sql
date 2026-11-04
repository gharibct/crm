-- Log activity / Task drawers (decision 2026-11-04). Idempotent; safe to run more than once.
--   1. sub_stages.activity_purpose_id: the activity purpose suggested for an initiative in that sub-stage.
--   2. tasks.closing_note: the outcome of a completed task / the reason a task was cancelled.
--   3. TASK_TEMPLATE list: task titles offered as quick picks (Administration > Lists).
-- Run against each deployed database; fresh installs get the same from tables/*.sql and seed_deployment.sql.

ALTER TABLE sub_stages ADD COLUMN IF NOT EXISTS activity_purpose_id UUID REFERENCES lookup_values(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS closing_note TEXT;

-- Suggested purposes for the seeded sub-stages; only where none is set yet and both names still exist.
UPDATE sub_stages s
SET activity_purpose_id = l.id
FROM (VALUES
    ('Identified', 'Introduction'),
    ('Initial Contact', 'Introduction'),
    ('Engaged', 'Discovery / Requirements'),
    ('Active Dialogue', 'Discovery / Requirements'),
    ('Qualification', 'Discovery / Requirements'),
    ('Qualified', 'Solution Presentation'),
    ('Opportunity Identification', 'Discovery / Requirements'),
    ('Client Meeting / Scope Discussion', 'Discovery / Requirements'),
    ('Solution Development', 'Solution Presentation'),
    ('Proposal Preparation', 'Proposal Discussion'),
    ('Proposal Submission', 'Proposal Discussion'),
    ('Commercial Negotiation', 'Negotiation'),
    ('Contract Finalization', 'Negotiation'),
    ('Closed Won', 'Relationship Building'),
    ('Closed Won – Extension', 'Relationship Building')
) AS m(stage, purpose)
JOIN lookup_values l ON l.category = 'ACTIVITY_PURPOSE' AND l.label = m.purpose
WHERE s.name = m.stage AND s.activity_purpose_id IS NULL;

INSERT INTO lookup_values (id, category, label, description, sort_order, is_interaction, is_active)
SELECT gen_random_uuid(), 'TASK_TEMPLATE', v.label, NULL, v.sort_order, FALSE, TRUE
FROM (VALUES
    ('Prepare commercial proposal', 1),
    ('Credit check', 2),
    ('Contract redlines', 3),
    ('Solution architecture review', 4),
    ('Send meeting minutes', 5),
    ('Update BoQ', 6),
    ('Arrange reference call', 7)
) AS v(label, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM lookup_values WHERE category = 'TASK_TEMPLATE');
