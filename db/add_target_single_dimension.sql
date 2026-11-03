-- Sales Targets become single-dimension (geography | region | salesperson | one classification value),
-- with no sales team targets and one target per value per quarter. Idempotent.
--
-- Refuses to run while any existing target combines dimensions, is a sales team target, has more than one
-- classification value, or duplicates another target for the same value and quarter: the error lists the
-- target codes. Revise or delete those targets (Sales Targets screen) and run the script again. Nothing is
-- deleted automatically.

DO $$
DECLARE
    offenders TEXT;
    has_link_table BOOLEAN := to_regclass('target_classification_values') IS NOT NULL;
    has_team_column BOOLEAN := EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_name = 'targets' AND column_name = 'sales_team_id');
BEGIN
    IF has_team_column AND has_link_table THEN
        SELECT string_agg(t.code, ', ' ORDER BY t.code) INTO offenders
        FROM targets t
        LEFT JOIN (SELECT target_id, COUNT(*) AS n FROM target_classification_values GROUP BY target_id) c
            ON c.target_id = t.id
        WHERE t.sales_team_id IS NOT NULL
           OR (CASE WHEN t.geography_id IS NOT NULL THEN 1 ELSE 0 END
             + CASE WHEN t.region_id IS NOT NULL THEN 1 ELSE 0 END
             + CASE WHEN t.salesperson_id IS NOT NULL THEN 1 ELSE 0 END
             + COALESCE(c.n, 0)) <> 1;
        IF offenders IS NOT NULL THEN
            RAISE EXCEPTION 'Targets that are sales team targets or not exactly one dimension: %. Fix them first.', offenders;
        END IF;
    END IF;
END $$;

ALTER TABLE targets ADD COLUMN IF NOT EXISTS dimension TEXT;
ALTER TABLE targets ADD COLUMN IF NOT EXISTS classification_id UUID REFERENCES classifications(id);
ALTER TABLE targets ADD COLUMN IF NOT EXISTS classification_value_id UUID REFERENCES classification_values(id);

DO $$
BEGIN
    IF to_regclass('target_classification_values') IS NOT NULL THEN
        UPDATE targets t
        SET classification_id = c.classification_id, classification_value_id = c.value_id
        FROM target_classification_values c
        WHERE c.target_id = t.id AND t.classification_value_id IS NULL;
    END IF;
END $$;

UPDATE targets SET dimension = CASE
        WHEN geography_id IS NOT NULL THEN 'geography'
        WHEN region_id IS NOT NULL THEN 'region'
        WHEN salesperson_id IS NOT NULL THEN 'salesperson'
        ELSE 'classification'
    END
WHERE dimension IS NULL;
ALTER TABLE targets ALTER COLUMN dimension SET NOT NULL;

-- Duplicates for the same value and quarter make the unique indexes below fail; list them first.
DO $$
DECLARE
    dupes TEXT;
BEGIN
    SELECT string_agg(code, ', ' ORDER BY code) INTO dupes FROM (
        SELECT t.code FROM targets t JOIN targets o ON o.id <> t.id AND o.fy_id = t.fy_id AND o.quarter = t.quarter
        WHERE (t.geography_id IS NOT NULL AND o.geography_id = t.geography_id)
           OR (t.region_id IS NOT NULL AND o.region_id = t.region_id)
           OR (t.salesperson_id IS NOT NULL AND o.salesperson_id = t.salesperson_id)
           OR (t.classification_value_id IS NOT NULL AND o.classification_value_id = t.classification_value_id)
    ) d;
    IF dupes IS NOT NULL THEN
        RAISE EXCEPTION 'Several targets for the same value and quarter: %. Keep one per value per quarter.', dupes;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_targets_dimension ON targets (fy_id, dimension);
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_geography ON targets (fy_id, quarter, geography_id) WHERE geography_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_region ON targets (fy_id, quarter, region_id) WHERE region_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_salesperson ON targets (fy_id, quarter, salesperson_id) WHERE salesperson_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_targets_class_value ON targets (fy_id, quarter, classification_value_id)
    WHERE classification_value_id IS NOT NULL;

DROP INDEX IF EXISTS ix_targets_salesperson;
DROP INDEX IF EXISTS ix_targets_team;
ALTER TABLE targets DROP COLUMN IF EXISTS sales_team_id;
DROP TABLE IF EXISTS target_classification_values;
