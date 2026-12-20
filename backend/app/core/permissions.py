"""Functional permissions catalog (docs/user-access-data-visibility.md, section 3).

Roles are configuration: the Administrator creates roles and ticks, per role, which of these permissions it has
(role_permissions). This catalog is the fixed list of what can be ticked: a code exists only where the backend
checks it. `<screen>.view` is the menu entry + screen + read access to that screen; the other codes are actions.

Permissions decide what a user may DO. Which records they may see is separate (services/access.py): having a
screen never grants access to every record on it, and a visibility grant never grants an action.

Add a permission here when you add a guarded screen or action, check it with deps.require_permission (or
Scope.can), and grant it to the seeded roles in DEFAULT_ROLE_PERMISSIONS so existing installs keep their access.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Permission:
    code: str
    label: str


@dataclass(frozen=True)
class PermissionGroup:
    """One screen (or admin area) in the Role Management matrix."""

    key: str
    label: str
    permissions: tuple[Permission, ...]


def _p(code: str, label: str) -> Permission:
    return Permission(code, label)


PERMISSION_GROUPS: tuple[PermissionGroup, ...] = (
    PermissionGroup("home", "Home", (_p("home.view", "View"),)),
    PermissionGroup("pipeline", "Pipeline & Forecast", (_p("pipeline.view", "View"),)),
    PermissionGroup("performance", "Sales Performance", (_p("performance.view", "View"),)),
    PermissionGroup("analysis", "Sales Insights", (_p("analysis.view", "View"),)),
    PermissionGroup("lead_analysis", "Lead Insights", (_p("lead_analysis.view", "View"),)),
    # Ask CRMpulse (docs/AI_ASSISTANT.md): each answer also needs the permission of the screen it comes from.
    PermissionGroup("assistant", "Ask CRMpulse (AI)", (_p("assistant.ask", "Use"), _p("assistant.mcp", "Use from Claude"))),
    # docs/AI_AGENTS.md: capture also needs the normal create / edit permission of each record it drafts.
    PermissionGroup(
        "agents",
        "AI agents",
        (_p("agent.capture", "Create and update records from text or email"), _p("agent.review", "Weekly review")),
    ),
    PermissionGroup(
        "leads",
        "Leads",
        (
            _p("lead.view", "View"),
            _p("lead.create", "Create"),
            _p("lead.edit", "Edit"),
            _p("lead.edit_all", "See and edit all leads (any owner)"),
            _p("lead.delete", "Delete"),
            _p("lead.convert", "Convert to opportunity"),
            _p("lead.reassign", "Reassign owner"),
        ),
    ),
    PermissionGroup(
        "opportunities",
        "Opportunities",
        (
            _p("opportunity.view", "View"),
            _p("opportunity.create", "Create"),
            _p("opportunity.edit", "Edit"),
            _p("opportunity.edit_all", "See and edit all opportunities (any owner)"),
            _p("opportunity.delete", "Delete"),
            _p("opportunity.reassign", "Reassign owner"),
            _p("opportunity.override_probability", "Override probability"),
        ),
    ),
    PermissionGroup(
        "activities",
        "Activities",
        (
            _p("activity.view", "View"),
            _p("activity.create", "Create"),
            _p("activity.edit_any", "Edit any activity (outside the edit window)"),
        ),
    ),
    PermissionGroup(
        "tasks",
        "Tasks",
        (_p("task.view", "View"), _p("task.create", "Create"), _p("task.delete", "Delete")),
    ),
    PermissionGroup(
        "accounts",
        "Accounts",
        (
            _p("account.view", "View"),
            _p("account.create", "Create"),
            _p("account.edit", "Edit accounts owned in own reporting branch"),
            _p("account.edit_all", "Edit any account"),
            _p("account.delete", "Delete"),
            _p("account.approve", "Approve accounts of a region with no account approver (fallback)"),
        ),
    ),
    PermissionGroup(
        "contacts",
        "Contacts",
        (_p("contact.view", "View"), _p("contact.create", "Create"), _p("contact.edit", "Edit"),
         _p("contact.delete", "Delete")),
    ),
    PermissionGroup(
        "orders",
        "Customer Orders",
        (
            _p("order.view", "View"),
            _p("order.create", "Create"),
            _p("order.edit", "Edit"),
            _p("order.view_all", "View and maintain all orders"),
        ),
    ),
    PermissionGroup(
        "targets",
        "Sales Targets",
        (
            _p("target.view", "View"),
            _p("target.plan", "Plan targets for reportees"),
            _p("target.plan_all", "Plan any target"),
        ),
    ),
    PermissionGroup(
        "ownership_transfer",
        "Bulk Ownership Transfer",
        (_p("ownership.bulk_transfer", "Transfer a salesperson's accounts, leads and opportunities in one go"),),
    ),
    PermissionGroup("reports", "Reports", (_p("report.view", "View"), _p("report.export", "Export"))),
    PermissionGroup(
        "attachments",
        "Attachments",
        (_p("attachment.delete_any", "Delete attachments uploaded by others"),),
    ),
    PermissionGroup(
        "sales_structure",
        "Sales Structure",
        (_p("sales_structure.view", "View"), _p("sales_structure.edit", "Edit")),
    ),
    PermissionGroup(
        "administration",
        "Administration",
        (
            _p("admin.config", "Configuration (stages, lists, years, settings)"),
            _p("admin.history", "Master data change history"),
        ),
    ),
    PermissionGroup("users", "User Management", (_p("admin.users", "View and maintain users"),)),
    PermissionGroup("roles", "Role Management", (_p("admin.roles", "View and maintain roles"),)),
    PermissionGroup(
        "sales_organizations", "Sales Organization", (_p("admin.sales_org", "View and maintain sales organizations"),)
    ),
    PermissionGroup(
        "corporate_teams", "Corporate Teams", (_p("admin.corporate_teams", "View and maintain corporate teams"),)
    ),
    PermissionGroup(
        "visibility_profiles",
        "Data Visibility Profiles",
        (_p("admin.visibility_profiles", "View and maintain data visibility profiles"),),
    ),
)

PERMISSIONS: frozenset[str] = frozenset(p.code for g in PERMISSION_GROUPS for p in g.permissions)


def unknown_permissions(codes: set[str] | frozenset[str]) -> set[str]:
    return set(codes) - PERMISSIONS


# Seeded roles keep today's functional access (docs/REQUIREMENTS.md, Roles / Menu by role). Data visibility is
# no longer part of a role: "Sales Head sees everything" now comes from heading the Sales Organization.
_SELLING_BASE = {
    "lead.view", "lead.create", "lead.edit", "lead.convert",
    "opportunity.view", "opportunity.create", "opportunity.edit", "opportunity.override_probability",
    "activity.view", "activity.create", "task.view", "task.create",
    "account.view", "account.create", "account.edit", "contact.view", "contact.create", "contact.edit",
    "home.view", "pipeline.view", "performance.view", "report.view", "report.export",
    "analysis.view",  # Sales Insights for every role, over the user's own visibility (decision 2026-12-11)
    "lead_analysis.view",  # Lead Insights, the same
    "assistant.ask",  # Ask CRMpulse for the seeded sales roles (docs/AI_ASSISTANT.md, section 5)
    # The responsible salesperson maintains their own orders (today's behaviour).
    "order.view", "order.create", "order.edit",
}  # fmt: skip
_CONTRIBUTOR_BASE = {
    "lead.view", "opportunity.view", "activity.view", "activity.create", "task.view", "task.create",
    "account.view", "contact.view", "contact.create", "contact.edit", "analysis.view", "lead_analysis.view",
}  # fmt: skip
_MANAGING = _SELLING_BASE | {
    # account.approve is only the fallback for regions with no account approver (decision 2026-12-11): Administrator.
    "lead.reassign", "opportunity.reassign",
    "order.view", "order.create", "order.edit", "target.view", "target.plan",
}  # fmt: skip

# The Claude connector (docs/MCP_SERVER.md, switch 3) and the agents (docs/AI_AGENTS.md, section 3) send CRM data to a
# model: no role has them until an administrator ticks them in Role Management.
_NEVER_BY_DEFAULT = {"assistant.mcp", "agent.capture", "agent.review"}

DEFAULT_ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "ADMIN": frozenset(PERMISSIONS - _NEVER_BY_DEFAULT),
    "SALES_HEAD": frozenset(_MANAGING | {"target.plan_all", "order.view_all", "attachment.delete_any", "account.edit_all",
                                         "sales_structure.view", "ownership.bulk_transfer"}),
    "SALES_MANAGER": frozenset(_MANAGING),
    "SALESPERSON": frozenset(_SELLING_BASE),
    "PRESALES": frozenset(_CONTRIBUTOR_BASE),
    "DELIVERY": frozenset(_CONTRIBUTOR_BASE),
    "LEGAL": frozenset(_CONTRIBUTOR_BASE),
    "FINANCE": frozenset(_CONTRIBUTOR_BASE | {"pipeline.view", "performance.view", "report.view", "report.export",
                                              "order.view", "order.create", "order.edit", "order.view_all"}),
}  # fmt: skip
