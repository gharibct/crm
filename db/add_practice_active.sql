-- Practice is a header classification again (decision 2026-12-02; retired 2026-11-27): it shows under Business
-- Classification on opportunities and leads. Existing Practice values stay as they are. Idempotent: safe to re-run.
UPDATE classifications
SET is_active = TRUE,
    description = 'The practice (service line) the opportunity belongs to; captured on the header'
WHERE code = 'PRACTICE';
