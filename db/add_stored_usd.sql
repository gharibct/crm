-- Stored exchange rate and USD values (decision 2026-12-08, docs/REQUIREMENTS.md "Currency"). Idempotent.
-- Order for an existing database: back up; run this; run the data backfill (migrated Salesforce databases:
-- scripts/backfill_stored_usd.py writes it); run add_opportunities_vw.sql; then deploy the new code.
-- Rows get the current Administration rate here; the backfill then replaces it with each deal's Salesforce figures.
BEGIN;

ALTER TABLE leads ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(18, 10);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS indicative_value_usd NUMERIC(18, 2);
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(18, 10);
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS estimated_value_usd NUMERIC(18, 2);
ALTER TABLE opportunity_line_items ADD COLUMN IF NOT EXISTS line_value_usd NUMERIC(18, 2);
ALTER TABLE opportunity_revenue_terms ADD COLUMN IF NOT EXISTS amount_usd NUMERIC(18, 2);
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(18, 10);
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS order_value_usd NUMERIC(18, 2);

UPDATE leads x SET exchange_rate = COALESCE((SELECT c.rate_to_usd FROM currencies c WHERE c.code = x.currency), 1)
 WHERE x.exchange_rate IS NULL;
UPDATE leads SET indicative_value_usd = ROUND(indicative_value * exchange_rate, 2) WHERE indicative_value_usd IS NULL;

UPDATE opportunities x SET exchange_rate = COALESCE((SELECT c.rate_to_usd FROM currencies c WHERE c.code = x.currency), 1)
 WHERE x.exchange_rate IS NULL;
UPDATE opportunities SET estimated_value_usd = ROUND(estimated_value * exchange_rate, 2) WHERE estimated_value_usd IS NULL;

UPDATE opportunity_line_items l SET line_value_usd = ROUND(l.line_value * o.exchange_rate, 2)
  FROM opportunities o WHERE o.id = l.opportunity_id AND l.line_value_usd IS NULL;
UPDATE opportunity_revenue_terms r SET amount_usd = ROUND(r.amount * o.exchange_rate, 2)
  FROM opportunities o WHERE o.id = r.opportunity_id AND r.amount_usd IS NULL;

UPDATE customer_orders x SET exchange_rate = COALESCE(
    (SELECT o.exchange_rate FROM opportunities o WHERE o.id = x.opportunity_id AND o.currency = x.currency),
    (SELECT c.rate_to_usd FROM currencies c WHERE c.code = x.currency), 1)
 WHERE x.exchange_rate IS NULL;
UPDATE customer_orders SET order_value_usd = ROUND(order_value * exchange_rate, 2) WHERE order_value_usd IS NULL;

-- Targets are always in USD.
UPDATE targets t SET target_value = ROUND(t.target_value * c.rate_to_usd, 2), currency = 'USD'
  FROM currencies c WHERE c.code = t.currency AND t.currency <> 'USD';

ALTER TABLE leads ALTER COLUMN exchange_rate SET NOT NULL, ALTER COLUMN indicative_value_usd SET NOT NULL;
ALTER TABLE opportunities ALTER COLUMN exchange_rate SET NOT NULL, ALTER COLUMN estimated_value_usd SET NOT NULL;
ALTER TABLE opportunity_line_items ALTER COLUMN line_value_usd SET NOT NULL;
ALTER TABLE opportunity_revenue_terms ALTER COLUMN amount_usd SET NOT NULL;
ALTER TABLE customer_orders ALTER COLUMN exchange_rate SET NOT NULL, ALTER COLUMN order_value_usd SET NOT NULL;

COMMIT;
