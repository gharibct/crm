-- Saved views of Sales Insights and Lead Insights (decision 2026-12-11): a user's named set of filters (output, group
-- by and every filter, as the page's query string parameters). Private to their owner; the page URL itself can be shared.
CREATE TABLE IF NOT EXISTS analysis_saved_views (
    id         UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page       TEXT NOT NULL DEFAULT 'sales',   -- 'sales' = Sales Insights, 'leads' = Lead Insights
    name       TEXT NOT NULL,
    filters    JSONB NOT NULL,           -- {"output": "sales_value", "fy": ["<id>"], ...}
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_saved_views_user_page_name ON analysis_saved_views (user_id, page, lower(name));
