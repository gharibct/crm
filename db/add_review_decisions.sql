-- Review decisions of 2026-11-04 (docs/REQUIREMENTS.md). Idempotent; safe to run more than once.
--   1. customer_orders.variance_reason: why an initiative's orders differ from its won value (O1).
--   2. tasks: Description and Remarks merge into Details (T5). Existing remarks are appended to the
--      description, then the remarks column is dropped.
--   3. app_settings.account_stale_days (A1, default 60).
--   4. lookup_values.is_key_role, set on Decision Maker (A6).
--   5. contacts.department becomes contacts.department_id on a new DEPARTMENT list (C1). Text that matches
--      a list value (case-insensitive) is linked; any other text becomes Other, and the original wording is
--      appended to the contact's remarks so nothing is lost.
-- Run after add_activity_task_drawers.sql (that script inserts lookup rows without is_key_role). Fresh installs get the same from tables/*.sql.

ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS variance_reason TEXT;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'tasks' AND column_name = 'remarks') THEN
        UPDATE tasks
        SET description = CASE
            WHEN description IS NULL OR btrim(description) = '' THEN remarks
            ELSE description || E'\n\n' || remarks
        END
        WHERE remarks IS NOT NULL AND btrim(remarks) <> '';
        ALTER TABLE tasks DROP COLUMN remarks;
    END IF;
END $$;

ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS account_stale_days INTEGER;
UPDATE app_settings SET account_stale_days = 60 WHERE account_stale_days IS NULL;
ALTER TABLE app_settings ALTER COLUMN account_stale_days SET NOT NULL;

ALTER TABLE lookup_values ADD COLUMN IF NOT EXISTS is_key_role BOOLEAN;
UPDATE lookup_values SET is_key_role = (category = 'CONTACT_ROLE' AND label = 'Decision Maker') WHERE is_key_role IS NULL;
ALTER TABLE lookup_values ALTER COLUMN is_key_role SET NOT NULL;

INSERT INTO lookup_values (id, category, label, description, sort_order, is_interaction, is_key_role, is_active)
SELECT gen_random_uuid(), 'DEPARTMENT', v.label, NULL, v.sort_order, FALSE, FALSE, TRUE
FROM (VALUES ('IT', 1), ('Business', 2), ('Finance', 3), ('Procurement', 4), ('Operations', 5), ('Other', 6)) AS v(label, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM lookup_values WHERE category = 'DEPARTMENT');

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES lookup_values(id);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'contacts' AND column_name = 'department') THEN
        UPDATE contacts c
        SET department_id = l.id
        FROM lookup_values l
        WHERE l.category = 'DEPARTMENT' AND lower(l.label) = lower(btrim(c.department)) AND c.department_id IS NULL;

        UPDATE contacts c
        SET department_id = (SELECT id FROM lookup_values WHERE category = 'DEPARTMENT' AND label = 'Other'),
            remarks = CASE WHEN c.remarks IS NULL OR btrim(c.remarks) = '' THEN 'Department: ' || btrim(c.department)
                           ELSE c.remarks || E'\n' || 'Department: ' || btrim(c.department) END
        WHERE c.department_id IS NULL AND c.department IS NOT NULL AND btrim(c.department) <> '';

        ALTER TABLE contacts DROP COLUMN department;
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS ix_contacts_department ON contacts (department_id) WHERE department_id IS NOT NULL;
