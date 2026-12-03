-- Service Offerings no longer depends on Practice (decision 2026-11-23): any offering can be chosen with any
-- practice. Idempotent: safe to re-run. Existing initiatives keep their Practice and Offering values.

BEGIN;

DELETE FROM classification_value_links
WHERE value_id IN (SELECT v.id FROM classification_values v
                   JOIN classifications c ON c.id = v.classification_id
                   WHERE c.code = 'OFFERING');

UPDATE classifications SET depends_on_id = NULL WHERE code = 'OFFERING' AND depends_on_id IS NOT NULL;

COMMIT;
