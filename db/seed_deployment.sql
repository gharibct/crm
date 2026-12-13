-- Minimum data a fresh CRM V1 deployment needs: roles (must match schemas.enums.RoleCode
-- and app/core/labels.py) and the baseline configuration an Administrator then adjusts
-- in Administration / Sales Structure. Generated from backend/scripts/baseline.py: keep
-- the two in step. Create the first Administrator user afterwards (INSERT into users,
-- then `python -m scripts.set_password <email>` for AUTH_TYPE=password, or sign in via
-- Entra once the email is pre-provisioned). Then add financial years, geographies,
-- regions and classification values, and set up Sales Organizations, Data Visibility
-- Profiles and Corporate Teams (docs/user-access-data-visibility.md).
-- Re-runnable: every INSERT skips rows that already exist.

INSERT INTO roles (id, code, name, description, is_active) VALUES
    (gen_random_uuid(), 'ADMIN', 'Administrator', 'Configuration, users, roles and access administration', TRUE),
    (gen_random_uuid(), 'SALES_HEAD', 'Country head', 'Sales leadership; plans any target and maintains all customer orders', TRUE),
    (gen_random_uuid(), 'SALES_MANAGER', 'Sales Heads', 'Manages a sales branch; reassigns records, approves accounts, plans reportees'' targets', TRUE),
    (gen_random_uuid(), 'SALESPERSON', 'Sales Manager', 'Owns accounts, leads and opportunities', TRUE),
    (gen_random_uuid(), 'PRESALES', 'Presales', 'Works on assigned tasks and logs activities', TRUE),
    (gen_random_uuid(), 'DELIVERY', 'Delivery', 'Works on assigned tasks and logs activities', TRUE),
    (gen_random_uuid(), 'FINANCE', 'Finance', 'Maintains customer orders; works on assigned tasks', TRUE),
    (gen_random_uuid(), 'LEGAL', 'Legal', 'Works on assigned tasks and logs activities', TRUE)
ON CONFLICT (code) DO NOTHING;

-- Functional permissions of the seeded roles (backend/app/core/permissions.py DEFAULT_ROLE_PERMISSIONS).
-- Roles are configuration after deployment (Role Management); this only seeds a fresh database.
INSERT INTO role_permissions (id, role_id, permission_code)
SELECT gen_random_uuid(), r.id, v.permission_code
FROM (VALUES
    ('ADMIN', 'account.approve'),
    ('ADMIN', 'analysis.view'),
    ('ADMIN', 'lead_analysis.view'),
    ('ADMIN', 'assistant.ask'),
    ('ADMIN', 'account.create'),
    ('ADMIN', 'account.delete'),
    ('ADMIN', 'account.edit'),
    ('ADMIN', 'account.edit_all'),
    ('ADMIN', 'account.view'),
    ('ADMIN', 'activity.create'),
    ('ADMIN', 'activity.edit_any'),
    ('ADMIN', 'activity.view'),
    ('ADMIN', 'admin.config'),
    ('ADMIN', 'admin.corporate_teams'),
    ('ADMIN', 'admin.history'),
    ('ADMIN', 'admin.roles'),
    ('ADMIN', 'admin.sales_org'),
    ('ADMIN', 'admin.users'),
    ('ADMIN', 'admin.visibility_profiles'),
    ('ADMIN', 'attachment.delete_any'),
    ('ADMIN', 'contact.create'),
    ('ADMIN', 'contact.delete'),
    ('ADMIN', 'contact.edit'),
    ('ADMIN', 'contact.view'),
    ('ADMIN', 'home.view'),
    ('ADMIN', 'lead.convert'),
    ('ADMIN', 'lead.create'),
    ('ADMIN', 'lead.delete'),
    ('ADMIN', 'lead.edit'),
    ('ADMIN', 'lead.edit_all'),
    ('ADMIN', 'lead.reassign'),
    ('ADMIN', 'lead.view'),
    ('ADMIN', 'opportunity.create'),
    ('ADMIN', 'opportunity.delete'),
    ('ADMIN', 'opportunity.edit'),
    ('ADMIN', 'opportunity.edit_all'),
    ('ADMIN', 'opportunity.override_probability'),
    ('ADMIN', 'opportunity.reassign'),
    ('ADMIN', 'opportunity.view'),
    ('ADMIN', 'order.create'),
    ('ADMIN', 'order.edit'),
    ('ADMIN', 'order.view'),
    ('ADMIN', 'order.view_all'),
    ('ADMIN', 'performance.view'),
    ('ADMIN', 'ownership.bulk_transfer'),
    ('ADMIN', 'pipeline.view'),
    ('ADMIN', 'report.export'),
    ('ADMIN', 'report.view'),
    ('ADMIN', 'sales_structure.edit'),
    ('ADMIN', 'sales_structure.view'),
    ('ADMIN', 'target.plan'),
    ('ADMIN', 'target.plan_all'),
    ('ADMIN', 'target.view'),
    ('ADMIN', 'task.create'),
    ('ADMIN', 'task.delete'),
    ('ADMIN', 'task.view'),
    ('SALES_HEAD', 'account.create'),
    ('SALES_HEAD', 'account.edit'),
    ('SALES_HEAD', 'account.edit_all'),
    ('SALES_HEAD', 'account.view'),
    ('SALES_HEAD', 'activity.create'),
    ('SALES_HEAD', 'activity.view'),
    ('SALES_HEAD', 'attachment.delete_any'),
    ('SALES_HEAD', 'contact.create'),
    ('SALES_HEAD', 'contact.edit'),
    ('SALES_HEAD', 'contact.view'),
    ('SALES_HEAD', 'home.view'),
    ('SALES_HEAD', 'lead.convert'),
    ('SALES_HEAD', 'lead.create'),
    ('SALES_HEAD', 'lead.edit'),
    ('SALES_HEAD', 'analysis.view'),
    ('SALES_HEAD', 'lead_analysis.view'),
    ('SALES_HEAD', 'assistant.ask'),
    ('SALES_HEAD', 'lead.reassign'),
    ('SALES_HEAD', 'lead.view'),
    ('SALES_HEAD', 'opportunity.create'),
    ('SALES_HEAD', 'opportunity.edit'),
    ('SALES_HEAD', 'opportunity.override_probability'),
    ('SALES_HEAD', 'opportunity.reassign'),
    ('SALES_HEAD', 'opportunity.view'),
    ('SALES_HEAD', 'order.create'),
    ('SALES_HEAD', 'order.edit'),
    ('SALES_HEAD', 'order.view'),
    ('SALES_HEAD', 'order.view_all'),
    ('SALES_HEAD', 'performance.view'),
    ('SALES_HEAD', 'ownership.bulk_transfer'),
    ('SALES_HEAD', 'pipeline.view'),
    ('SALES_HEAD', 'report.export'),
    ('SALES_HEAD', 'report.view'),
    ('SALES_HEAD', 'sales_structure.view'),
    ('SALES_HEAD', 'target.plan'),
    ('SALES_HEAD', 'target.plan_all'),
    ('SALES_HEAD', 'target.view'),
    ('SALES_HEAD', 'task.create'),
    ('SALES_HEAD', 'task.view'),
    ('SALES_MANAGER', 'account.create'),
    ('SALES_MANAGER', 'account.edit'),
    ('SALES_MANAGER', 'account.view'),
    ('SALES_MANAGER', 'activity.create'),
    ('SALES_MANAGER', 'activity.view'),
    ('SALES_MANAGER', 'contact.create'),
    ('SALES_MANAGER', 'contact.edit'),
    ('SALES_MANAGER', 'contact.view'),
    ('SALES_MANAGER', 'home.view'),
    ('SALES_MANAGER', 'lead.convert'),
    ('SALES_MANAGER', 'lead.create'),
    ('SALES_MANAGER', 'lead.edit'),
    ('SALES_MANAGER', 'lead.reassign'),
    ('SALES_MANAGER', 'lead.view'),
    ('SALES_MANAGER', 'opportunity.create'),
    ('SALES_MANAGER', 'opportunity.edit'),
    ('SALES_MANAGER', 'opportunity.override_probability'),
    ('SALES_MANAGER', 'opportunity.reassign'),
    ('SALES_MANAGER', 'opportunity.view'),
    ('SALES_MANAGER', 'order.create'),
    ('SALES_MANAGER', 'order.edit'),
    ('SALES_MANAGER', 'order.view'),
    ('SALES_MANAGER', 'analysis.view'),
    ('SALES_MANAGER', 'lead_analysis.view'),
    ('SALES_MANAGER', 'assistant.ask'),
    ('SALES_MANAGER', 'performance.view'),
    ('SALES_MANAGER', 'pipeline.view'),
    ('SALES_MANAGER', 'report.export'),
    ('SALES_MANAGER', 'report.view'),
    ('SALES_MANAGER', 'target.plan'),
    ('SALES_MANAGER', 'target.view'),
    ('SALES_MANAGER', 'task.create'),
    ('SALES_MANAGER', 'task.view'),
    ('SALESPERSON', 'account.create'),
    ('SALESPERSON', 'account.edit'),
    ('SALESPERSON', 'account.view'),
    ('SALESPERSON', 'activity.create'),
    ('SALESPERSON', 'activity.view'),
    ('SALESPERSON', 'contact.create'),
    ('SALESPERSON', 'contact.edit'),
    ('SALESPERSON', 'contact.view'),
    ('SALESPERSON', 'home.view'),
    ('SALESPERSON', 'analysis.view'),
    ('SALESPERSON', 'lead_analysis.view'),
    ('SALESPERSON', 'assistant.ask'),
    ('SALESPERSON', 'lead.convert'),
    ('SALESPERSON', 'lead.create'),
    ('SALESPERSON', 'lead.edit'),
    ('SALESPERSON', 'lead.view'),
    ('SALESPERSON', 'opportunity.create'),
    ('SALESPERSON', 'opportunity.edit'),
    ('SALESPERSON', 'opportunity.override_probability'),
    ('SALESPERSON', 'opportunity.view'),
    ('SALESPERSON', 'order.create'),
    ('SALESPERSON', 'order.edit'),
    ('SALESPERSON', 'order.view'),
    ('SALESPERSON', 'performance.view'),
    ('SALESPERSON', 'pipeline.view'),
    ('SALESPERSON', 'report.export'),
    ('SALESPERSON', 'report.view'),
    ('SALESPERSON', 'task.create'),
    ('SALESPERSON', 'task.view'),
    ('PRESALES', 'account.view'),
    ('PRESALES', 'activity.create'),
    ('PRESALES', 'activity.view'),
    ('PRESALES', 'contact.create'),
    ('PRESALES', 'contact.edit'),
    ('PRESALES', 'contact.view'),
    ('PRESALES', 'lead.view'),
    ('PRESALES', 'analysis.view'),
    ('PRESALES', 'lead_analysis.view'),
    ('PRESALES', 'opportunity.view'),
    ('PRESALES', 'task.create'),
    ('PRESALES', 'task.view'),
    ('DELIVERY', 'account.view'),
    ('DELIVERY', 'activity.create'),
    ('DELIVERY', 'activity.view'),
    ('DELIVERY', 'contact.create'),
    ('DELIVERY', 'contact.edit'),
    ('DELIVERY', 'contact.view'),
    ('DELIVERY', 'lead.view'),
    ('DELIVERY', 'analysis.view'),
    ('DELIVERY', 'lead_analysis.view'),
    ('DELIVERY', 'opportunity.view'),
    ('DELIVERY', 'task.create'),
    ('DELIVERY', 'task.view'),
    ('LEGAL', 'account.view'),
    ('LEGAL', 'activity.create'),
    ('LEGAL', 'activity.view'),
    ('LEGAL', 'contact.create'),
    ('LEGAL', 'contact.edit'),
    ('LEGAL', 'contact.view'),
    ('LEGAL', 'lead.view'),
    ('LEGAL', 'analysis.view'),
    ('LEGAL', 'lead_analysis.view'),
    ('LEGAL', 'opportunity.view'),
    ('LEGAL', 'task.create'),
    ('LEGAL', 'task.view'),
    ('FINANCE', 'account.view'),
    ('FINANCE', 'activity.create'),
    ('FINANCE', 'activity.view'),
    ('FINANCE', 'contact.create'),
    ('FINANCE', 'contact.edit'),
    ('FINANCE', 'contact.view'),
    ('FINANCE', 'lead.view'),
    ('FINANCE', 'analysis.view'),
    ('FINANCE', 'lead_analysis.view'),
    ('FINANCE', 'opportunity.view'),
    ('FINANCE', 'order.create'),
    ('FINANCE', 'order.edit'),
    ('FINANCE', 'order.view'),
    ('FINANCE', 'order.view_all'),
    ('FINANCE', 'performance.view'),
    ('FINANCE', 'pipeline.view'),
    ('FINANCE', 'report.export'),
    ('FINANCE', 'report.view'),
    ('FINANCE', 'task.create'),
    ('FINANCE', 'task.view')
) AS v(role_code, permission_code)
JOIN roles r ON r.code = v.role_code
ON CONFLICT (role_id, permission_code) DO NOTHING;

INSERT INTO currencies (id, code, symbol, rate_to_usd, is_active)
SELECT gen_random_uuid(), 'USD', '$', 1, TRUE
WHERE NOT EXISTS (SELECT 1 FROM currencies WHERE code = 'USD');

INSERT INTO sub_stages (id, main_status, name, description, sort_order, probability, stage_type, funnel_code, color,
                        close_date_required, business_category_required, line_items_required, is_active)
SELECT gen_random_uuid(), s.main_status, s.name, s.description, s.sort_order, s.probability, s.stage_type, s.funnel_code,
       s.color, s.close_date_required, FALSE, FALSE, TRUE
FROM (VALUES
    ('Lead', 'Identified', 'Potential business engagement identified', 1, 5, 'open', NULL, '#cbd5e1', FALSE),
    ('Lead', 'Initial Contact', 'Initial customer communication initiated', 2, 5, 'open', NULL, '#94a3b8', FALSE),
    ('Lead', 'Engaged', 'Customer discussions have started', 3, 10, 'open', NULL, '#64748b', FALSE),
    ('Lead', 'Active Dialogue', 'Customer requirement is being explored', 4, 10, 'open', NULL, '#93c5fd', FALSE),
    ('Lead', 'Qualification', 'Business requirement and opportunity potential are being evaluated', 5, 15, 'open', NULL, '#60a5fa', FALSE),
    ('Lead', 'Qualified', 'Sufficient information exists to pursue an Opportunity', 6, 20, 'open', NULL, '#3b82f6', FALSE),
    ('Opportunity', 'Opportunity Identification', 'Credible business opportunity identified', 7, 20, 'open', 'L3', '#a5b4fc', FALSE),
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

-- One "Standard" stage flow per Main Status (the default) holding the open sub-stages; closing stages stay shared.
INSERT INTO stage_flows (id, code, name, description, main_status, is_default, is_active, created_at, updated_at)
SELECT gen_random_uuid(), v.code, 'Standard', NULL, v.main_status, TRUE, TRUE, now(), now()
FROM (VALUES ('LEAD-STANDARD', 'Lead'), ('OPP-STANDARD', 'Opportunity')) AS v(code, main_status)
WHERE NOT EXISTS (SELECT 1 FROM stage_flows f WHERE f.main_status = v.main_status);

UPDATE sub_stages s SET flow_id = f.id
FROM stage_flows f
WHERE s.flow_id IS NULL AND s.stage_type = 'open' AND f.main_status = s.main_status AND f.is_default;

INSERT INTO lookup_values (id, category, label, description, sort_order, is_interaction, is_key_role, is_active)
SELECT gen_random_uuid(), v.category, v.label, NULL, v.sort_order, v.is_interaction,
       v.category = 'CONTACT_ROLE' AND v.label = 'Decision Maker', TRUE
FROM (VALUES
    ('LOSS_REASON', 'Price / commercial', 1, FALSE),
    ('LOSS_REASON', 'Lost to competitor', 2, FALSE),
    ('LOSS_REASON', 'No budget', 3, FALSE),
    ('LOSS_REASON', 'No decision / deferred', 4, FALSE),
    ('LOSS_REASON', 'Scope mismatch', 5, FALSE),
    ('LOSS_REASON', 'Other', 6, FALSE),
    ('LOSS_REASON', 'No Decision / Non-Responsive', 7, FALSE),
    ('LOSS_REASON', 'No Budget / Lost Funding', 8, FALSE),
    ('LOSS_REASON', 'Technically Not Qualified', 9, FALSE),
    ('LOSS_REASON', 'Pricing Not L1', 10, FALSE),
    ('LOSS_REASON', 'Price', 11, FALSE),
    ('LOSS_REASON', 'Eligibility Criteria Not Met', 12, FALSE),
    ('LOSS_REASON', 'Proposal Cancelled', 13, FALSE),
    ('LOSS_REASON', 'Partner Problems', 14, FALSE),
    ('LOSS_REASON', 'Proposal on Hold', 15, FALSE),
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
    ('HOLD_REASON', 'No Immediate Requirements', 4, FALSE),
    ('HOLD_REASON', 'Slow Decision', 5, FALSE),
    ('HOLD_REASON', 'Low Priority', 6, FALSE),
    ('HOLD_REASON', 'Budget Constraints', 7, FALSE),
    ('SALES_ITEM_CATEGORY', 'Hardware', 1, FALSE),
    ('SALES_ITEM_CATEGORY', 'Software Licenses', 2, FALSE),
    ('SALES_ITEM_CATEGORY', 'Professional Services', 3, FALSE),
    ('SALES_ITEM_CATEGORY', 'Support', 4, FALSE),
    ('SALES_ITEM_CATEGORY', 'Subscriptions', 5, FALSE),
    ('SALES_ITEM_CATEGORY', 'Other', 6, FALSE),
    ('REVENUE_STREAM', 'One-time', 1, FALSE),
    ('REVENUE_STREAM', 'Implementation Services', 3, FALSE),
    ('REVENUE_STREAM', 'Professional Services', 4, FALSE),
    ('REVENUE_STREAM', 'Product License', 5, FALSE),
    ('REVENUE_STREAM', 'AMC Support', 6, FALSE),
    ('REVENUE_STREAM', 'Managed Services', 7, FALSE),
    ('REVENUE_STREAM', 'Consulting', 8, FALSE),
    ('REVENUE_STREAM', 'SaaS', 9, FALSE),
    ('REVENUE_STREAM', 'Software', 10, FALSE),
    ('REVENUE_STREAM', 'Hardware', 11, FALSE),
    ('REVENUE_STREAM', 'Training', 12, FALSE),
    ('REVENUE_STREAM', 'Subscription', 13, FALSE),
    ('REVENUE_STREAM', 'Third Party Services', 14, FALSE),
    ('REVENUE_STREAM', 'T&M', 15, FALSE),
    ('REVENUE_STREAM', 'System Generated', 16, FALSE),
    ('PAYMENT_TERM', '30 Days', 1, FALSE),
    ('PAYMENT_TERM', '45 Days', 2, FALSE),
    ('PAYMENT_TERM', '60 Days', 3, FALSE),
    ('PAYMENT_TERM', '90 Days', 4, FALSE),
    ('PAYMENT_TERM', '30 Days Net', 5, FALSE),
    ('PAYMENT_TERM', '45 Days Net', 6, FALSE),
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

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active, capture_level)
SELECT gen_random_uuid(), 'SBU', 'SBU', 'Strategic Business Unit: on each opportunity line, on the lead header', 1, TRUE, NULL, TRUE, 'Opportunity Line Item'
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'SBU');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active, capture_level)
SELECT gen_random_uuid(), 'PRACTICE', 'Practice', 'The practice (service line) of what is sold; captured on each opportunity line', 2, FALSE, NULL, TRUE, 'Opportunity Line Item'
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'PRACTICE');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active, capture_level)
SELECT gen_random_uuid(), 'OFFERING', 'Service Offerings', 'What a Services line sells', 3, FALSE, NULL, TRUE, 'Opportunity Line Item'
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'OFFERING');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active, capture_level, type_options)
SELECT gen_random_uuid(), 'PRODUCT', 'Product', 'What a Product line sells', 5, FALSE, NULL, TRUE, 'Opportunity Line Item', 'IP,3rd Party'
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'PRODUCT');

INSERT INTO classifications (id, code, name, description, sort_order, is_mandatory, depends_on_id, is_active, capture_level)
SELECT gen_random_uuid(), 'VERTICAL', 'Vertical', 'Identifies the customer industry or business vertical', 4, FALSE, NULL, TRUE, 'Header'
WHERE NOT EXISTS (SELECT 1 FROM classifications WHERE code = 'VERTICAL');

-- Company SBUs (SBU is mandatory on every Sales Initiative, so it needs values from day one).
-- Deployment data only: not mirrored in scripts/baseline.py, whose tests and demo seed create their own.
INSERT INTO classification_values (id, classification_id, code, name, description, sort_order, is_active)
SELECT gen_random_uuid(), c.id, v.code, v.name, NULL, v.sort_order, TRUE
FROM classifications c
CROSS JOIN (VALUES
    ('101', 'SBU-INDIA', 1),
    ('102', 'SBU-OMAN-1', 2),
    ('104', 'SBU-UAE', 3),
    ('136', 'SBU - DIGITAL CONSULTING', 4),
    ('209', 'SBU-BFSI', 5),
    ('210', 'SBU-TESTING', 6),
    ('231', 'SBU - RETINA', 7),
    ('232', 'SBU - FUEL TRANS', 8),
    ('236', 'SBU - KPO & BPO', 9)
) AS v(code, name, sort_order)
WHERE c.code = 'SBU'
ON CONFLICT (classification_id, code) DO NOTHING;

-- Company practices / service lines. Deployment data only, like the SBUs above.
INSERT INTO classification_values (id, classification_id, code, name, description, sort_order, is_active)
SELECT gen_random_uuid(), c.id, v.code, v.name, NULL, v.sort_order, TRUE
FROM classifications c
CROSS JOIN (VALUES
    ('DE', 'Digital Engineering', 1),
    ('DA', 'Digital apps', 2),
    ('QE', 'Quality Engineering', 3),
    ('INT', 'Integration', 4),
    ('DATA', 'Data', 5),
    ('CIS', 'Cloud / Infra services', 6),
    ('P2P', 'P2P', 7),
    ('TEMENOS', 'Temenos', 8),
    ('EAM', 'EAM', 9)
) AS v(code, name, sort_order)
WHERE c.code = 'PRACTICE'
ON CONFLICT (classification_id, code) DO NOTHING;

-- Company service offerings (2026-11-23). Independent of Practice (decision 2026-11-23). Deployment data only.
INSERT INTO classification_values (id, classification_id, code, name, description, sort_order, is_active)
SELECT gen_random_uuid(), c.id, v.code, v.name, NULL, v.sort_order, TRUE
FROM classifications c
CROSS JOIN (VALUES
    ('STRATEGY', 'Strategy', 1),
    ('TECH_TRANSFORMATION', 'Tech transformation', 2),
    ('AI_DATA', 'AI & data', 3),
    ('CLOUD', 'Cloud', 4),
    ('CYBERSECURITY', 'Cybersecurity', 5),
    ('DIGITAL_ENGINEERING', 'Digital engineering', 6),
    ('ECOSYSTEM_PARTNERS', 'Ecosystem partners', 7),
    ('EMERGING_TECH', 'Emerging technologies', 8),
    ('ENTERPRISE_PLATFORMS', 'Enterprise platforms and systems', 9),
    ('HYPER_AUTOMATION', 'Hyper automation', 10),
    ('MANAGED_SERVICES', 'Managed services', 11),
    ('QUALITY_ENGINEERING', 'Quality engineering', 12),
    ('BANKING', 'Banking', 13),
    ('DIGITAL_PROCUREMENT', 'Digital procurement', 14),
    ('GCC', 'Global capability center', 15),
    ('KPO_BPO', 'KPO / BPO', 16),
    ('AI_TRAINING', 'AI training', 17),
    ('CONNECTED_EXPERIENCE', 'Connected experience services', 18),
    ('LOGISTICS_SCM', 'Logistics & supply chain', 19),
    ('SUSTAINABILITY', 'Sustainability', 20),
    ('ASSET_MANAGEMENT', 'Asset management', 21)
) AS v(code, name, sort_order)
WHERE c.code = 'OFFERING'
ON CONFLICT (classification_id, code) DO NOTHING;

-- Company verticals (decision 2026-11-23: only these twelve). Same codes and names as
-- backend/scripts/vertical_map.py, which maps Salesforce Industry values onto them. Deployment data only.
INSERT INTO classification_values (id, classification_id, code, name, description, sort_order, is_active)
SELECT gen_random_uuid(), c.id, v.code, v.name, NULL, v.sort_order, TRUE
FROM classifications c
CROSS JOIN (VALUES
    ('AUTOMOTIVE', 'Automotive', 1),
    ('BFS', 'Banking & financial services', 2),
    ('ENERGY', 'Energy', 3),
    ('HEALTHCARE', 'Healthcare', 4),
    ('INDUSTRIAL_MFG', 'Industrial & manufacturing', 5),
    ('LIFE_SCIENCE', 'Life science', 6),
    ('LOGISTICS', 'Logistics & supply chain', 7),
    ('PUBLIC_SERVICES', 'Public services', 8),
    ('RETAIL', 'Retail', 9),
    ('TELECOM', 'Telecom', 10),
    ('TRAVEL_HOSPITALITY', 'Travel & hospitality', 11),
    ('UTILITIES', 'Utilities', 12)
) AS v(code, name, sort_order)
WHERE c.code = 'VERTICAL'
ON CONFLICT (classification_id, code) DO NOTHING;

INSERT INTO app_settings (id, company_name, current_fy_id, engagement_inactivity_months, account_stale_days, updated_at)
SELECT gen_random_uuid(), 'My Company', NULL, 6, 60, now()
WHERE NOT EXISTS (SELECT 1 FROM app_settings);
