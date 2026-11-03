"""Display names of roles, in one place.

Role codes (RoleCode) and their API fields stay stable; only these labels are
shown to users and seeded as the role's name. Renaming a role means editing it
here, in frontend/src/lib/role-labels.ts, and the roles seed. Existing
databases need a one-off UPDATE of roles.name.
"""

from app.schemas.enums import RoleCode

ROLE_LABELS: dict[RoleCode, str] = {
    RoleCode.ADMIN: "Administrator",
    RoleCode.SALES_HEAD: "Sales Head",
    RoleCode.SALES_MANAGER: "Sales Manager",
    RoleCode.SALESPERSON: "Salesperson",
    RoleCode.PRESALES: "Presales",
    RoleCode.DELIVERY: "Delivery",
    RoleCode.FINANCE: "Finance",
    RoleCode.LEGAL: "Legal",
}

ROLE_DESCRIPTIONS: dict[RoleCode, str] = {
    RoleCode.ADMIN: "Configuration and full access",
    RoleCode.SALES_HEAD: "Sales leadership; sees every Sales Initiative and plans any target",
    RoleCode.SALES_MANAGER: "Manages sales teams; sees and plans for their teams",
    RoleCode.SALESPERSON: "Owns accounts and Sales Initiatives",
    RoleCode.PRESALES: "Contributes to Sales Initiatives; works on assigned tasks",
    RoleCode.DELIVERY: "Contributes to Sales Initiatives; works on assigned tasks",
    RoleCode.FINANCE: "Maintains customer orders; contributes to Sales Initiatives; works on assigned tasks",
    RoleCode.LEGAL: "Contributes to Sales Initiatives; works on assigned tasks",
}
