-- Basic Customer Order Register. Draft orders are created automatically when an
-- opportunity is Closed Won; Historical orders are registered manually. Order value
-- is independent of the opportunity's estimated value.

CREATE TABLE IF NOT EXISTS customer_orders (
    id                       UUID PRIMARY KEY,
    code                     TEXT NOT NULL UNIQUE,
    account_id               UUID NOT NULL REFERENCES accounts(id),
    opportunity_id           UUID REFERENCES opportunities(id),
    customer_reference       TEXT,
    order_date               DATE,
    order_value              NUMERIC(18, 2) NOT NULL,
    currency                 TEXT NOT NULL,
    exchange_rate            NUMERIC(18, 10) NOT NULL,
    order_value_usd          NUMERIC(18, 2) NOT NULL,
    status                   TEXT NOT NULL,  -- Draft | Open | Completed | Cancelled
    order_type               TEXT NOT NULL,  -- Current | Historical
    expected_completion_date DATE,
    actual_completion_date   DATE,
    salesperson_id           UUID REFERENCES users(id),
    cancellation_reason      TEXT,
    variance_reason          TEXT,           -- why the opportunity's orders differ from the won value
    remarks                  TEXT,
    created_by               UUID NOT NULL REFERENCES users(id),
    created_at               TIMESTAMPTZ NOT NULL,
    updated_at               TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_orders_account ON customer_orders (account_id, status);
CREATE INDEX IF NOT EXISTS ix_orders_opportunity ON customer_orders (opportunity_id) WHERE opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_orders_salesperson ON customer_orders (salesperson_id);
