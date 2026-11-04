-- Minimum data a fresh CRM V1 deployment needs: roles (must match schemas.enums.RoleCode
-- and app/core/labels.py) and the baseline configuration an Administrator then adjusts
-- in Administration / Sales Structure. Generated from backend/scripts/baseline.py: keep
-- the two in step. Create the first Administrator user afterwards (INSERT into users,
-- then `python -m scripts.set_password <email>` for AUTH_TYPE=password, or sign in via
-- Entra once the email is pre-provisioned). Then add financial years, geographies,
-- regions, sales teams and classification values.
-- Re-runnable: every INSERT skips rows that already exist.

INSERT INTO roles (id, code, name, description) VALUES
    (gen_random_uuid(), 'ADMIN', 'Administrator', 'Configuration and full access'),
    (gen_random_uuid(), 'SALES_HEAD', 'Sales Head', 'Sales leadership; sees every Sales Initiative and plans any target'),
    (gen_random_uuid(), 'SALES_MANAGER', 'Sales Manager', 'Manages sales teams; sees and plans for their teams'),
    (gen_random_uuid(), 'SALESPERSON', 'Salesperson', 'Owns accounts and Sales Initiatives'),
    (gen_random_uuid(), 'PRESALES', 'Presales', 'Contributes to Sales Initiatives; works on assigned tasks'),
    (gen_random_uuid(), 'DELIVERY', 'Delivery', 'Contributes to Sales Initiatives; works on assigned tasks'),
    (gen_random_uuid(), 'FINANCE', 'Finance', 'Maintains customer orders; contributes to Sales Initiatives; works on assigned tasks'),
    (gen_random_uuid(), 'LEGAL', 'Legal', 'Contributes to Sales Initiatives; works on assigned tasks')
ON CONFLICT (code) DO NOTHING;

INSERT INTO currencies (id, code, symbol, rate_to_usd, is_active)
SELECT gen_random_uuid(), 'USD', '$', 1, TRUE
WHERE NOT EXISTS (SELECT 1 FROM currencies WHERE code = 'USD');

INSERT INTO sub_stages (id, main_status, name, description, sort_order, probability, stage_type, funnel_code, color,
                        close_date_required, business_category_required, line_items_required, is_active)
SELECT gen_random_uuid(), s.main_status, s.name, s.description, s.sort_order, s.probability, s.stage_type, s.funnel_code,
       s.color, s.close_date_required, FALSE, FALSE, TRUE
FROM (VALUES
    ('Prospect', 'Identified', 'Potential business engagement identified', 1, 5, 'open', NULL, '#cbd5e1', FALSE),
    ('Prospect', 'Initial Contact', 'Initial customer communication initiated', 2, 5, 'open', NULL, '#94a3b8', FALSE),
    ('Prospect', 'Engaged', 'Customer discussions have started', 3, 10, 'open', NULL, '#64748b', FALSE),
    ('Lead', 'Active Dialogue', 'Customer requirement is being explored', 4, 10, 'open', NULL, '#93c5fd', FALSE),
    ('Lead', 'Qualification', 'Business requirement and opportunity potential are being evaluated', 5, 15, 'open', NULL, '#60a5fa', FALSE),
    ('Lead', 'Qualified', 'Sufficient information exists to pursue an Opportunity', 6, 20, 'open', NULL, '#3b82f6', FALSE),
    ('Opportunity', 'Opportunity Identification', 'Credible business initiative identified', 7, 20, 'open', 'L3', '#a5b4fc', FALSE),
    ('Opportunity', 'Client Meeting / Scope Discussion', 'Customer requirements and scope are being discussed', 8, 25, 'open', 'L3', '#818cf8', FALSE),
    ('Opportunity', 'Solution Development', 'Solution or service approach is being developed', 9, 35, 'open', 'L3', '#6366f1', FALSE),
    ('Opportunity', 'Proposal Preparation', 'Proposal is being prepared', 10, 50, 'open', 'L2', '#a78bfa', TRUE),
    ('Opportunity', 'Proposal Submission', 'Proposal submitted to customer', 11, 60, 'open', 'L2', '#8b5cf6', FALSE),
    ('Opportunity', 'Commercial Negotiation', 'Commercial terms are being negotiated', 12, 75, 'open', 'L1', '#f59e0b', FALSE),
    ('Opportunity', 'Contract Finalization', 'Contract or order is being finalized', 13, 90, 'open', 'L1', '#d97706', FALSE),
    ('Opportunity', 'Closed Won', 'Business successfully secured', 14, 100, 'won', 'L0', '#10b981', FALSE),
    ('Opportunity', 'Closed Won – Extension', 'Extension of existing business secured', 15, 100, 'won', 'L0-X', '#059669', FALSE),
    ('Opportunity', 'Closed Lost', 'Business opportunity lost', 16, 0, 'lost', 'Lost', '#ef4444', FALSE)
) AS s(main_status, name, description, sort_order, probability, stage_type, funnel_code, color, close_date_required)
WHERE NOT EXISTS (SELECT 1 FROM sub_stages);

INSERT INTO lookup_values (id, category, label, description, sort_order, is_interaction, is_key_role, is_active)
SELECT gen_random_uuid(), v.category, v.label, NULL, v.sort_order, v.is_interaction,
       v.category = 'CONTACT_ROLE' AND v.label = 'Decision Maker', TRUE
FROM (VALUES
    ('LOSS_REASON', 'Price / commercial', 1, FALSE),
    ('LOSS_REASON', 'Lost to competitor', 2, FALSE),
    ('LOSS_REASON', 'No budget', 3, FALSE),
    ('LOSS_REASON', 'No decision / deferred', 4, FALSE),
    ('LOSS_REASON', 'Scope mismatch', 5, FALSE),
    ('ACTIVITY_TYPE', 'Customer / Prospect Visit', 1, TRUE),
    ('ACTIVITY_TYPE', 'Phone Call', 2, TRUE),
    ('ACTIVITY_TYPE', 'Virtual Meeting', 3, TRUE),
    ('ACTIVITY_TYPE', 'Email', 4, TRUE),
    ('ACTIVITY_TYPE', 'Messaging', 5, TRUE),
    ('ACTIVITY_TYPE', 'Internal Meeting', 6, FALSE),
    ('ACTIVITY_TYPE', 'Event / Conference', 7, TRUE),
    ('ACTIVITY_TYPE', 'Other', 8, TRUE),
    ('ACTIVITY_PURPOSE', 'Introduction', 1, FALSE),
    ('ACTIVITY_PURPOSE', 'Discovery / Requirements', 2, FALSE),
    ('ACTIVITY_PURPOSE', 'Solution Presentation', 3, FALSE),
    ('ACTIVITY_PURPOSE', 'Proposal Discussion', 4, FALSE),
    ('ACTIVITY_PURPOSE', 'Negotiation', 5, FALSE),
    ('ACTIVITY_PURPOSE', 'Relationship Building', 6, FALSE),
    ('ACTIVITY_PURPOSE', 'Follow-up', 7, FALSE),
    ('ACTIVITY_PURPOSE', 'Internal Review', 8, FALSE),
    ('LEAD_SOURCE', 'Website', 1, FALSE),
    ('LEAD_SOURCE', 'Referral', 2, FALSE),
    ('LEAD_SOURCE', 'Event / Conference', 3, FALSE),
    ('LEAD_SOURCE', 'Partner', 4, FALSE),
    ('LEAD_SOURCE', 'Cold Outreach', 5, FALSE),
    ('LEAD_SOURCE', 'LinkedIn', 6, FALSE),
    ('LEAD_SOURCE', 'Inbound Call', 7, FALSE),
    ('LEAD_TYPE', 'Existing Account New Lead', 1, FALSE),
    ('LEAD_TYPE', 'Green Field Lead', 2, FALSE),
    ('BUSINESS_CATEGORY', 'Existing Customer – Existing Business', 1, FALSE),
    ('BUSINESS_CATEGORY', 'Existing Customer – New Business', 2, FALSE),
    ('BUSINESS_CATEGORY', 'New Customer – New Business', 3, FALSE),
    ('CONTRIBUTOR_ROLE', 'Presales Lead', 1, FALSE),
    ('CONTRIBUTOR_ROLE', 'Solution Architect', 2, FALSE),
    ('CONTRIBUTOR_ROLE', 'Delivery Lead', 3, FALSE),
    ('CONTRIBUTOR_ROLE', 'Co-Seller', 4, FALSE),
    ('CONTRIBUTOR_ROLE', 'Bid Manager', 5, FALSE),
    ('CONTRIBUTOR_ROLE', 'Finance Reviewer', 6, FALSE),
    ('CONTACT_ROLE', 'Decision Maker', 1, FALSE),
    ('CONTACT_ROLE', 'Influencer', 2, FALSE),
    ('CONTACT_ROLE', 'Technical Evaluator', 3, FALSE),
    ('CONTACT_ROLE', 'Commercial Contact', 4, FALSE),
    ('CONTACT_ROLE', 'Primary Contact', 5, FALSE),
    ('CONTACT_ROLE', 'Other', 6, FALSE),
    ('ACCOUNT_TYPE', 'Government', 1, FALSE),
    ('ACCOUNT_TYPE', 'Private', 2, FALSE),
    ('ACCOUNT_TYPE', 'PSU', 3, FALSE),
    ('HOLD_REASON', 'Customer deferred', 1, FALSE),
    ('HOLD_REASON', 'Budget not available', 2, FALSE),
    ('HOLD_REASON', 'Other', 3, FALSE),
    ('SALES_ITEM_CATEGORY', 'Hardware', 1, FALSE),
    ('SALES_ITEM_CATEGORY', 'Software Licenses', 2, FALSE),
    ('SALES_ITEM_CATEGORY', 'Professional Services', 3, FALSE),
    ('SALES_ITEM_CATEGORY', 'Support', 4, FALSE),
    ('SALES_ITEM_CATEGORY', 'Subscriptions', 5, FALSE),
    ('SALES_ITEM_CATEGORY', 'Other', 6, FALSE),
    ('REVENUE_STREAM', 'One-time', 1, FALSE),
    ('REVENUE_STREAM', 'Recurring', 2, FALSE),
    ('DEPARTMENT', 'IT', 1, FALSE),
    ('DEPARTMENT', 'Business', 2, FALSE),
    ('DEPARTMENT', 'Finance', 3, FALSE),
    ('DEPARTMENT', 'Procurement', 4, FALSE),
    ('DEPARTMENT', 'Operations', 5, FALSE),
    ('DEPARTMENT', 'Other', 6, FALSE)
) AS v(category, label, sort_order, is_interaction)
WHERE NOT EXISTS (SELECT 1 FROM lookup_values);

-- Suggested purposes for the seeded sub-stages; only where none is set yet and both names still exist.
UPDATE sub_stages s
SET activity_purpose_id = l.id
FROM (VALUES
    ('Identified', 'Introduction'),
    ('Initial Contact', 'Introduction'),
    ('Engaged', 'Discovery / Requirements'),
    ('Active Dialogue', 'Discovery / Requirements'),
    ('Qualification', 'Discovery / Requirements'),
    ('Qualified', 'Solution Presentation'),
    ('Opportunity Identification', 'Discovery / Requirements'),
    ('Client Meeting / Scope Discussion', 'Discovery / Requirements'),
    ('Solution Development', 'Solution Presentation'),
    ('Proposal Preparation', 'Proposal Discussion'),
    ('Proposal Submission', 'Proposal Discussion'),
    ('Commercial Negotiation', 'Negotiation'),
    ('Contract Finalization', 'Negotiation'),
    ('Closed Won', 'Relationship Building'),
    ('Closed Won – Extension', 'Relationship Building')
) AS m(stage, purpose)
JOIN lookup_values l ON l.category = 'ACTIVITY_PURPOSE' AND l.label = m.purpose
WHERE s.name = m.stage AND s.activity_purpose_id IS NULL;

INSERT INTO lookup_values (id, category, label, description, sort_order, is_interaction, is_key_role, is_active)
SELECT gen_random_uuid(), 'TASK_TEMPLATE', v.label, NULL, v.sort_order, FALSE, FALSE, TRUE
FROM (VALUES
    ('Prepare commercial proposal', 1),
    ('Credit check', 2),
    ('Contract redlines', 3),
    ('Solution architecture review', 4),
    ('Send meeting minutes', 5),
    ('Update BoQ', 6),
    ('Arrange reference call', 7)
) AS v(label, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM lookup_values WHERE category = 'TASK_TEMPLATE');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active)
SELECT gen_random_uuid(), 'SBU', 'SBU', 'Classifies Sales Initiatives by Strategic Business Unit', 1, TRUE, NULL, TRUE
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'SBU');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active)
SELECT gen_random_uuid(), 'PRACTICE', 'Practice / Service Line', 'Identifies the business practice or service line', 2, FALSE, NULL, TRUE
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'PRACTICE');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active)
SELECT gen_random_uuid(), 'OFFERING', 'Offering', 'Identifies the service or solution offering', 3, FALSE, (SELECT id FROM classifications WHERE code = 'PRACTICE'), TRUE
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'OFFERING');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active)
SELECT gen_random_uuid(), 'TECHNOLOGY', 'Technology', 'Identifies the associated technology', 4, FALSE, NULL, TRUE
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'TECHNOLOGY');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active)
SELECT gen_random_uuid(), 'VERTICAL', 'Vertical', 'Identifies the customer industry or business vertical', 5, FALSE, NULL, TRUE
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'VERTICAL');

INSERT INTO app_settings (id, company_name, current_fy_id, probability_override_roles, planning_roles,
                          engagement_inactivity_months, account_stale_days, updated_at)
SELECT gen_random_uuid(), 'My Company', NULL, 'ADMIN,SALES_HEAD,SALES_MANAGER,SALESPERSON', 'ADMIN,SALES_HEAD,SALES_MANAGER', 6, 60, now()
WHERE NOT EXISTS (SELECT 1 FROM app_settings);
