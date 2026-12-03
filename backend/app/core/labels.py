"""Names and descriptions of the seeded roles, in one place.

Roles are configuration (Role Management): the Administrator renames them, creates new ones and sets their
permissions there, and the UI shows roles.name. These values only seed a fresh database (scripts/baseline.py,
db/seed_deployment.sql). Role codes stay stable keys.
"""

from app.schemas.enums import RoleCode

ROLE_LABELS: dict[RoleCode, str] = {
    RoleCode.ADMIN: "Administrator",
    RoleCode.SALES_HEAD: "Country head",
    RoleCode.SALES_MANAGER: "Sales Heads",
    RoleCode.SALESPERSON: "Sales Manager",
    RoleCode.PRESALES: "Presales",
    RoleCode.DELIVERY: "Delivery",
    RoleCode.FINANCE: "Finance",
    RoleCode.LEGAL: "Legal",
}

# Functional access only: which records a user sees comes from the reporting hierarchy, Data Visibility
# Profiles and Corporate Teams (docs/user-access-data-visibility.md), never from the role.
ROLE_DESCRIPTIONS: dict[RoleCode, str] = {
    RoleCode.ADMIN: "Configuration, users, roles and access administration",
    RoleCode.SALES_HEAD: "Sales leadership; plans any target and maintains all customer orders",
    RoleCode.SALES_MANAGER: "Manages a sales branch; reassigns records, approves accounts, plans reportees' targets",
    RoleCode.SALESPERSON: "Owns accounts, leads and opportunities",
    RoleCode.PRESALES: "Works on assigned tasks and logs activities",
    RoleCode.DELIVERY: "Works on assigned tasks and logs activities",
    RoleCode.FINANCE: "Maintains customer orders; works on assigned tasks",
    RoleCode.LEGAL: "Works on assigned tasks and logs activities",
}
