-- Minimum data a fresh deployment needs: roles (must match schemas.enums.RoleCode
-- and app/core/labels.py) and a baseline configuration an Administrator then
-- adjusts in the Administration screen. Create the first Administrator user
-- afterwards (INSERT into users, then `python -m scripts.set_password <email>` for
-- AUTH_TYPE=password, or sign in via Entra once the email is pre-provisioned).
-- Re-runnable: every INSERT skips rows that already exist.

INSERT INTO roles (id, code, name, description) VALUES
    (gen_random_uuid(), 'ADMIN',         'Administrator', 'Configuration and full access'),
    (gen_random_uuid(), 'SALES_HEAD',    'Sales Head',    'Sales leadership; sees the whole pipeline and plans any target'),
    (gen_random_uuid(), 'SALES_MANAGER', 'Sales Manager', 'Manages sales org units; sees and plans for their teams'),
    (gen_random_uuid(), 'SALESPERSON',   'Salesperson',   'Owns leads, interests and opportunities'),
    (gen_random_uuid(), 'PRESALES',      'Presales',      'Contributes to opportunities; works on assigned tasks'),
    (gen_random_uuid(), 'DELIVERY',      'Delivery',      'Contributes to opportunities; works on assigned tasks'),
    (gen_random_uuid(), 'FINANCE',       'Finance',       'Contributes to opportunities; works on assigned tasks'),
    (gen_random_uuid(), 'LEGAL',         'Legal',         'Contributes to opportunities; works on assigned tasks')
ON CONFLICT (code) DO NOTHING;

INSERT INTO currencies (id, code, symbol, rate_to_base, is_active)
SELECT gen_random_uuid(), 'INR', '₹', 1, TRUE
WHERE NOT EXISTS (SELECT 1 FROM currencies);

INSERT INTO stages (id, name, sort_order, probability, stage_type, color, is_active)
SELECT gen_random_uuid(), s.name, s.sort_order, s.probability, s.stage_type, s.color, TRUE
FROM (VALUES
    ('Prospecting',   1,  10, 'open', '#94a3b8'),
    ('Qualification', 2,  20, 'open', '#60a5fa'),
    ('Solutioning',   3,  40, 'open', '#818cf8'),
    ('Proposal',      4,  60, 'open', '#a78bfa'),
    ('Negotiation',   5,  80, 'open', '#f59e0b'),
    ('Closed Won',    6, 100, 'won',  '#10b981'),
    ('Closed Lost',   7,   0, 'lost', '#ef4444')
) AS s(name, sort_order, probability, stage_type, color)
WHERE NOT EXISTS (SELECT 1 FROM stages);

INSERT INTO lookup_values (id, category, label, sort_order, is_active)
SELECT gen_random_uuid(), v.category, v.label, v.sort_order, TRUE
FROM (VALUES
    ('LOSS_REASON', 'Price / commercial', 1), ('LOSS_REASON', 'Lost to competitor', 2), ('LOSS_REASON', 'No budget', 3),
    ('LOSS_REASON', 'No decision / deferred', 4), ('LOSS_REASON', 'Scope mismatch', 5),
    ('ACTIVITY_TYPE', 'Customer Visit', 1), ('ACTIVITY_TYPE', 'Phone Call', 2), ('ACTIVITY_TYPE', 'Virtual Meeting', 3),
    ('ACTIVITY_TYPE', 'Email', 4), ('ACTIVITY_TYPE', 'Messaging', 5), ('ACTIVITY_TYPE', 'Internal Meeting', 6),
    ('ACTIVITY_TYPE', 'Event/Conference', 7), ('ACTIVITY_TYPE', 'Other', 8),
    ('ACTIVITY_PURPOSE', 'Introduction', 1), ('ACTIVITY_PURPOSE', 'Discovery / Requirements', 2),
    ('ACTIVITY_PURPOSE', 'Solution Presentation', 3), ('ACTIVITY_PURPOSE', 'Proposal Discussion', 4),
    ('ACTIVITY_PURPOSE', 'Negotiation', 5), ('ACTIVITY_PURPOSE', 'Relationship Building', 6),
    ('ACTIVITY_PURPOSE', 'Follow-up', 7), ('ACTIVITY_PURPOSE', 'Internal Review', 8),
    ('LEAD_SOURCE', 'Website', 1), ('LEAD_SOURCE', 'Referral', 2), ('LEAD_SOURCE', 'Event / Conference', 3),
    ('LEAD_SOURCE', 'Partner', 4), ('LEAD_SOURCE', 'Cold Outreach', 5), ('LEAD_SOURCE', 'LinkedIn', 6),
    ('LEAD_SOURCE', 'Inbound Call', 7),
    ('CONTRIBUTOR_ROLE', 'Presales Lead', 1), ('CONTRIBUTOR_ROLE', 'Solution Architect', 2),
    ('CONTRIBUTOR_ROLE', 'Delivery Lead', 3), ('CONTRIBUTOR_ROLE', 'Co-Seller', 4), ('CONTRIBUTOR_ROLE', 'Bid Manager', 5),
    ('CONTRIBUTOR_ROLE', 'Finance Reviewer', 6)
) AS v(category, label, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM lookup_values);

INSERT INTO app_settings (
    id, company_name, base_currency, close_date_required_from_stage_id, current_fy_id,
    probability_override_roles, planning_roles, org_level_names, updated_at
)
SELECT gen_random_uuid(), 'My Company', 'INR', (SELECT id FROM stages WHERE name = 'Proposal' LIMIT 1), NULL,
       'ADMIN,SALES_HEAD,SALES_MANAGER', 'ADMIN,SALES_HEAD,SALES_MANAGER', 'Company,Geography Unit,Sales Team', now()
WHERE NOT EXISTS (SELECT 1 FROM app_settings);
