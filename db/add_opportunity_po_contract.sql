-- PO / Contract Number and PO / Contract Attachment, captured on Closed Won (docs/REQUIREMENTS.md, Opportunities,
-- decision 2026-12-03). Both are mandatory for every new Closed Won; opportunities won before this stay without them.
-- Idempotent: safe to re-run.
-- Hand to the release owner: do not apply to a shared database without their go-ahead.

BEGIN;

ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS po_number TEXT;
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS po_attachment_id UUID REFERENCES attachments(id);
CREATE INDEX IF NOT EXISTS ix_opp_po_attachment ON opportunities (po_attachment_id);

COMMIT;
