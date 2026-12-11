-- Read-only reporting view: one row per opportunity with every foreign-key id replaced by its readable value
-- (names, codes, labels). Only the opportunity's own primary key `id` is kept. Idempotent; safe to re-run.
-- Run it again after adding a column to `opportunities` (a view does not pick up new columns by itself).
-- Child data (line items, contacts, contributors, revenue, history) is not joined here: it would multiply the rows.

-- Dropped first: CREATE OR REPLACE cannot add a column in the middle of an existing view.
DROP VIEW IF EXISTS opportunities_vw;

CREATE VIEW opportunities_vw AS
SELECT
    o.id,
    o.code,
    o.legacy_code,
    o.name,
    a.code                       AS account_code,
    a.name                       AS account_name,
    l.code                       AS lead_code,
    ss.main_status               AS main_status,
    ss.name                      AS sub_stage,
    -- open | hold | won | lost. Hold is not a configured stage: it is an open stage with on_hold set. Opportunities
    -- of inactive owners are put on hold in the table itself (services.opportunities.park_for_inactive_owner).
    CASE WHEN o.on_hold AND ss.stage_type = 'open' THEN 'hold' ELSE ss.stage_type END AS stage_type,
    CASE WHEN o.on_hold AND ss.stage_type = 'open' THEN 'Hold' ELSE ss.funnel_code END AS funnel_code,
    o.stage_effective_date,
    ow.full_name                 AS owner_name,
    ow.email                     AS owner_email,
    ow.is_active                 AS owner_is_active,
    g.code                       AS geography_code,
    g.name                       AS geography,
    r.code                       AS region_code,
    r.name                       AS region,
    lt.label                     AS lead_type,
    ls.label                     AS lead_source,
    bc.label                     AS business_category,
    o.currency,
    o.provisional_value,
    o.estimated_value,
    o.exchange_rate,
    o.estimated_value_usd,
    o.probability,
    o.probability_overridden,
    o.probability_justification,
    o.expected_close_date,
    o.actual_close_date,
    o.next_step,
    o.next_follow_up_date,
    o.description,
    o.bant_budget,
    o.bant_authority,
    o.bant_need,
    o.bant_timeline,
    o.qualification_remarks,
    lr.label                     AS loss_reason,
    o.closure_remarks,
    o.on_hold,
    hr.label                     AS hold_reason,
    o.hold_remarks,
    o.hold_resume_date,
    oo.code                      AS origin_opportunity_code,
    o.origin_type,
    o.origin_at,
    cb.full_name                 AS created_by_name,
    ub.full_name                 AS updated_by_name,
    o.created_at,
    o.updated_at
FROM opportunities o
JOIN accounts a            ON a.id  = o.account_id
JOIN sub_stages ss         ON ss.id = o.sub_stage_id
JOIN users ow              ON ow.id = o.owner_id
JOIN users cb              ON cb.id = o.created_by
JOIN users ub              ON ub.id = o.updated_by
LEFT JOIN leads l          ON l.id  = o.lead_id
LEFT JOIN geographies g    ON g.id  = o.geography_id
LEFT JOIN regions r        ON r.id  = o.region_id
LEFT JOIN lookup_values lt ON lt.id = o.lead_type_id
LEFT JOIN lookup_values ls ON ls.id = o.lead_source_id
LEFT JOIN lookup_values bc ON bc.id = o.business_category_id
LEFT JOIN lookup_values lr ON lr.id = o.loss_reason_id
LEFT JOIN lookup_values hr ON hr.id = o.hold_reason_id
LEFT JOIN opportunities oo ON oo.id = o.origin_opportunity_id;
