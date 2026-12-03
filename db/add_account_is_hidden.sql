-- Accounts created from Salesforce lead companies are kept but not shown in the app.
-- Idempotent. Existing rows are flagged by `python -m scripts.import_salesforce hide-lead-accounts`
-- (reads import_ledger.csv); fresh installs get the column from tables/07_accounts_contacts.sql.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT FALSE;
