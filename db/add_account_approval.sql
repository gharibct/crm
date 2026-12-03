-- Account approval workflow (decision 2026-11-24): Fresh -> Pending Approval -> Approved, or Sent Back -> resubmitted.
-- Idempotent. account_status is free text (values enforced by the AccountStatus enum), so the two new statuses need
-- no schema change; existing Fresh accounts stay Fresh until their creator sends them for approval.
-- Fresh installs get the columns from tables/07_accounts_contacts.sql.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS review_remarks TEXT;
