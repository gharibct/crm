"""Baseline rows every database needs: roles and default configuration (sub-stages
with probabilities and funnel codes, dropdown lists, classification definitions,
USD, settings). Mirrors db/seed_deployment.sql for the SQLite dev database and the
test fixtures. Returns the created ids by name."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.labels import ROLE_DESCRIPTIONS, ROLE_LABELS
from app.models.config import AppSettings, Currency, LookupValue, SubStage
from app.models.sales_structure import Classification
from app.models.users import Role
from app.schemas.enums import FunnelCode, LookupCategory, MainStatus, RoleCode, StageType

P, L, O = MainStatus.PROSPECT, MainStatus.LEAD, MainStatus.OPPORTUNITY
OPEN, WON, LOST = StageType.OPEN, StageType.WON, StageType.LOST

# (main status, name, purpose, probability, type, funnel code, colour, close date required from here)
SUB_STAGES = [
    (P, "Identified", "Potential business engagement identified", 5, OPEN, None, "#cbd5e1", False),
    (P, "Initial Contact", "Initial customer communication initiated", 5, OPEN, None, "#94a3b8", False),
    (P, "Engaged", "Customer discussions have started", 10, OPEN, None, "#64748b", False),
    (L, "Active Dialogue", "Customer requirement is being explored", 10, OPEN, None, "#93c5fd", False),
    (L, "Qualification", "Business requirement and opportunity potential are being evaluated", 15, OPEN, None, "#60a5fa", False),
    (L, "Qualified", "Sufficient information exists to pursue an Opportunity", 20, OPEN, None, "#3b82f6", False),
    (O, "Opportunity Identification", "Credible business initiative identified", 20, OPEN, FunnelCode.L3, "#a5b4fc", False),
    (O, "Client Meeting / Scope Discussion", "Customer requirements and scope are being discussed", 25, OPEN, FunnelCode.L3, "#818cf8", False),
    (O, "Solution Development", "Solution or service approach is being developed", 35, OPEN, FunnelCode.L3, "#6366f1", False),
    (O, "Proposal Preparation", "Proposal is being prepared", 50, OPEN, FunnelCode.L2, "#a78bfa", True),
    (O, "Proposal Submission", "Proposal submitted to customer", 60, OPEN, FunnelCode.L2, "#8b5cf6", False),
    (O, "Commercial Negotiation", "Commercial terms are being negotiated", 75, OPEN, FunnelCode.L1, "#f59e0b", False),
    (O, "Contract Finalization", "Contract or order is being finalized", 90, OPEN, FunnelCode.L1, "#d97706", False),
    (O, "Closed Won", "Business successfully secured", 100, WON, FunnelCode.L0, "#10b981", False),
    (O, "Closed Won – Extension", "Extension of existing business secured", 100, WON, FunnelCode.L0X, "#059669", False),
    (O, "Closed Lost", "Business opportunity lost", 0, LOST, FunnelCode.LOST, "#ef4444", False),
]

LOOKUPS: dict[LookupCategory, list[str]] = {
    LookupCategory.LOSS_REASON: ["Price / commercial", "Lost to competitor", "No budget", "No decision / deferred", "Scope mismatch"],
    LookupCategory.ACTIVITY_TYPE: [
        "Customer / Prospect Visit", "Phone Call", "Virtual Meeting", "Email", "Messaging", "Internal Meeting",
        "Event / Conference", "Other",
    ],
    LookupCategory.ACTIVITY_PURPOSE: [
        "Introduction", "Discovery / Requirements", "Solution Presentation", "Proposal Discussion", "Negotiation",
        "Relationship Building", "Follow-up", "Internal Review",
    ],
    LookupCategory.LEAD_SOURCE: ["Website", "Referral", "Event / Conference", "Partner", "Cold Outreach", "LinkedIn", "Inbound Call"],
    LookupCategory.LEAD_TYPE: ["Existing Account New Lead", "Green Field Lead"],
    LookupCategory.BUSINESS_CATEGORY: [
        "Existing Customer – Existing Business", "Existing Customer – New Business", "New Customer – New Business",
    ],
    LookupCategory.CONTRIBUTOR_ROLE: ["Presales Lead", "Solution Architect", "Delivery Lead", "Co-Seller", "Bid Manager", "Finance Reviewer"],
    LookupCategory.CONTACT_ROLE: ["Decision Maker", "Influencer", "Technical Evaluator", "Commercial Contact", "Primary Contact", "Other"],
    LookupCategory.ACCOUNT_TYPE: ["Government", "Private", "PSU"],
    LookupCategory.HOLD_REASON: ["Customer deferred", "Budget not available", "Other"],
    LookupCategory.SALES_ITEM_CATEGORY: ["Hardware", "Software Licenses", "Professional Services", "Support", "Subscriptions", "Other"],
    LookupCategory.REVENUE_STREAM: ["One-time", "Recurring"],
    LookupCategory.DEPARTMENT: ["IT", "Business", "Finance", "Procurement", "Operations", "Other"],
    LookupCategory.TASK_TEMPLATE: [
        "Prepare commercial proposal", "Credit check", "Contract redlines", "Solution architecture review",
        "Send meeting minutes", "Update BoQ", "Arrange reference call",
    ],
}
# Activity purpose suggested per sub-stage (SubStage.activity_purpose_id); mirrors seed_deployment.sql.
STAGE_PURPOSES = {
    "Identified": "Introduction", "Initial Contact": "Introduction", "Engaged": "Discovery / Requirements",
    "Active Dialogue": "Discovery / Requirements", "Qualification": "Discovery / Requirements",
    "Qualified": "Solution Presentation", "Opportunity Identification": "Discovery / Requirements",
    "Client Meeting / Scope Discussion": "Discovery / Requirements", "Solution Development": "Solution Presentation",
    "Proposal Preparation": "Proposal Discussion", "Proposal Submission": "Proposal Discussion",
    "Commercial Negotiation": "Negotiation", "Contract Finalization": "Negotiation",
    "Closed Won": "Relationship Building", "Closed Won – Extension": "Relationship Building",
}
# Contact roles an Approved account should have an Active contact in (review A6).
KEY_CONTACT_ROLES = {"Decision Maker"}
# Activity types that are not customer interactions (do not move Last Interaction Date).
NON_INTERACTION_TYPES = {"Internal Meeting"}

# (code, name, purpose, mandatory on initiatives, depends on)
CLASSIFICATIONS = [
    ("SBU", "SBU", "Classifies Sales Initiatives by Strategic Business Unit", True, None),
    ("PRACTICE", "Practice / Service Line", "Identifies the business practice or service line", False, None),
    ("OFFERING", "Offering", "Identifies the service or solution offering", False, "PRACTICE"),
    ("TECHNOLOGY", "Technology", "Identifies the associated technology", False, None),
    ("VERTICAL", "Vertical", "Identifies the customer industry or business vertical", False, None),
]


@dataclass
class Baseline:
    roles: dict[RoleCode, UUID] = field(default_factory=dict)
    stages: dict[str, UUID] = field(default_factory=dict)
    lookups: dict[tuple[LookupCategory, str], UUID] = field(default_factory=dict)
    classifications: dict[str, UUID] = field(default_factory=dict)
    settings_id: UUID | None = None


async def seed_baseline(db: AsyncSession, *, company_name: str = "My Company") -> Baseline:
    out = Baseline()
    for code in RoleCode:
        role = Role(id=uuid4(), code=code.value, name=ROLE_LABELS[code], description=ROLE_DESCRIPTIONS[code])
        db.add(role)
        out.roles[code] = role.id
    for category, labels in LOOKUPS.items():
        for order, label in enumerate(labels, start=1):
            row = LookupValue(
                id=uuid4(), category=category.value, label=label, description=None, sort_order=order,
                is_interaction=category == LookupCategory.ACTIVITY_TYPE and label not in NON_INTERACTION_TYPES,
                is_key_role=category == LookupCategory.CONTACT_ROLE and label in KEY_CONTACT_ROLES,
                is_active=True,
            )
            db.add(row)
            out.lookups[(category, label)] = row.id
    for order, (status, name, purpose, probability, kind, funnel, color, close_required) in enumerate(SUB_STAGES, start=1):
        stage = SubStage(
            id=uuid4(), main_status=status.value, name=name, description=purpose, sort_order=order,
            probability=probability, stage_type=kind.value, funnel_code=funnel.value if funnel else None, color=color,
            close_date_required=close_required, business_category_required=False, line_items_required=False,
            activity_purpose_id=out.lookups.get((LookupCategory.ACTIVITY_PURPOSE, STAGE_PURPOSES.get(name, ""))),
            is_active=True,
        )
        db.add(stage)
        out.stages[name] = stage.id
    for order, (code, name, purpose, mandatory, depends_on) in enumerate(CLASSIFICATIONS, start=1):
        cls = Classification(
            id=uuid4(), code=code, name=name, description=purpose, sort_order=order, is_mandatory=mandatory,
            depends_on_id=out.classifications.get(depends_on) if depends_on else None, is_active=True,
        )
        db.add(cls)
        out.classifications[code] = cls.id
        await db.flush()
    db.add(Currency(id=uuid4(), code="USD", symbol="$", rate_to_usd=1.0, is_active=True))
    await db.flush()
    settings = AppSettings(
        id=uuid4(),
        company_name=company_name,
        current_fy_id=None,
        probability_override_roles=[RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER, RoleCode.SALESPERSON],
        planning_roles=[RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER],
        engagement_inactivity_months=6,
        account_stale_days=60,
        updated_at=datetime.now(UTC),
    )
    db.add(settings)
    await db.flush()
    out.settings_id = settings.id
    return out
