-- Geographies and regions from docs/regions.xlsx. Idempotent: safe to re-run; existing
-- rows are updated in place (heads are left untouched), missing ones are inserted.
-- Does not delete or re-point any existing geography / region or the accounts using them.
-- IDs and timestamps are normally filled in code, so they are supplied here explicitly.

BEGIN;

INSERT INTO geographies (id, code, name, is_active, created_at, updated_at)
SELECT gen_random_uuid(), v.code, v.name, TRUE, now(), now()
FROM (VALUES ('APAC', 'APAC'), ('US', 'US'), ('MEA', 'MEA')) AS v(code, name)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, is_active = TRUE, updated_at = now();

INSERT INTO regions (id, code, name, geography_id, is_active, created_at, updated_at)
SELECT gen_random_uuid(), v.code, v.name, g.id, TRUE, now(), now()
FROM (VALUES
    ('APAC', 'BRUNEI',    'BRUNEI'),
    ('APAC', 'SINGAPORE', 'SINGAPORE'),
    ('APAC', 'INDIA',     'INDIA'),
    ('US',   'US',        'US'),
    ('MEA',  'UAE',       'UAE'),
    ('MEA',  'QATAR',     'QATAR'),
    ('MEA',  'UK',        'UK'),
    ('MEA',  'OMAN',      'OMAN'),
    ('MEA',  'SAUDI',     'SAUDI')
) AS v(geo_code, code, name)
JOIN geographies g ON g.code = v.geo_code
ON CONFLICT (code) DO UPDATE
    SET name = EXCLUDED.name, geography_id = EXCLUDED.geography_id, is_active = TRUE, updated_at = now();

COMMIT;
