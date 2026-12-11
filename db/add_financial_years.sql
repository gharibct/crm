-- Adds FY25-26, FY26-27 and FY27-28 (April-March, same pattern as the dev seed) and makes FY26-27 the current
-- financial year when none is set. Without any financial year, Home / dashboards return 422 NO_FINANCIAL_YEAR.
-- Idempotent: safe to run more than once. Run against crmpulse_live by hand.

INSERT INTO financial_years (id, label, start_date, end_date, is_active)
SELECT gen_random_uuid(), v.label, v.start_date, v.end_date, TRUE
FROM (VALUES
    ('FY25-26', DATE '2025-04-01', DATE '2026-03-31'),
    ('FY26-27', DATE '2026-04-01', DATE '2027-03-31'),
    ('FY27-28', DATE '2027-04-01', DATE '2028-03-31')
) AS v(label, start_date, end_date)
WHERE NOT EXISTS (SELECT 1 FROM financial_years f WHERE f.label = v.label);

-- Only fills an empty current FY; never overrides one an administrator already chose.
UPDATE app_settings
SET current_fy_id = (SELECT id FROM financial_years WHERE label = 'FY26-27'),
    updated_at    = now()
WHERE current_fy_id IS NULL;

-- Check:
-- SELECT label, start_date, end_date FROM financial_years ORDER BY start_date;
-- SELECT current_fy_id FROM app_settings;
