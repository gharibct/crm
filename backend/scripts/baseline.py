"""Baseline rows every database needs: roles and default configuration (stages,
dropdown lists, base currency, settings). Mirrors db/seed_deployment.sql for the
SQLite dev database and the test fixtures. Returns the created ids by name."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.labels import ROLE_DESCRIPTIONS, ROLE_LABELS
from app.models.config import AppSettings, Currency, LookupValue, Stage
from app.models.users import Role
from app.schemas.enums import LookupCategory, RoleCode, StageType

STAGES = [
    ("Prospecting", 10, StageType.OPEN, "#94a3b8"),
    ("Qualification", 20, StageType.OPEN, "#60a5fa"),
    ("Solutioning", 40, StageType.OPEN, "#818cf8"),
    ("Proposal", 60, StageType.OPEN, "#a78bfa"),
    ("Negotiation", 80, StageType.OPEN, "#f59e0b"),
    ("Closed Won", 100, StageType.WON, "#10b981"),
    ("Closed Lost", 0, StageType.LOST, "#ef4444"),
]

LOOKUPS = {
    LookupCategory.LOSS_REASON: ["Price / commercial", "Lost to competitor", "No budget", "No decision / deferred", "Scope mismatch"],
    LookupCategory.ACTIVITY_TYPE: [
        "Customer Visit", "Phone Call", "Virtual Meeting", "Email", "Messaging", "Internal Meeting", "Event/Conference", "Other",
    ],
    LookupCategory.ACTIVITY_PURPOSE: [
        "Introduction", "Discovery / Requirements", "Solution Presentation", "Proposal Discussion", "Negotiation",
        "Relationship Building", "Follow-up", "Internal Review",
    ],
    LookupCategory.LEAD_SOURCE: ["Website", "Referral", "Event / Conference", "Partner", "Cold Outreach", "LinkedIn", "Inbound Call"],
    LookupCategory.CONTRIBUTOR_ROLE: [
        "Presales Lead", "Solution Architect", "Delivery Lead", "Co-Seller", "Bid Manager", "Finance Reviewer",
    ],
}


@dataclass
class Baseline:
    roles: dict[RoleCode, UUID] = field(default_factory=dict)
    stages: dict[str, UUID] = field(default_factory=dict)
    lookups: dict[tuple[LookupCategory, str], UUID] = field(default_factory=dict)
    settings_id: UUID | None = None


async def seed_baseline(db: AsyncSession, *, company_name: str = "My Company") -> Baseline:
    out = Baseline()
    for code in RoleCode:
        role = Role(id=uuid4(), code=code.value, name=ROLE_LABELS[code], description=ROLE_DESCRIPTIONS[code])
        db.add(role)
        out.roles[code] = role.id
    for order, (name, probability, kind, color) in enumerate(STAGES, start=1):
        stage = Stage(
            id=uuid4(), name=name, sort_order=order, probability=probability, stage_type=kind.value, color=color,
            is_active=True,
        )
        db.add(stage)
        out.stages[name] = stage.id
    for category, labels in LOOKUPS.items():
        for order, label in enumerate(labels, start=1):
            row = LookupValue(id=uuid4(), category=category.value, label=label, sort_order=order, is_active=True)
            db.add(row)
            out.lookups[(category, label)] = row.id
    db.add(Currency(id=uuid4(), code="INR", symbol="₹", rate_to_base=1.0, is_active=True))
    await db.flush()
    settings = AppSettings(
        id=uuid4(),
        company_name=company_name,
        base_currency="INR",
        close_date_required_from_stage_id=out.stages["Proposal"],
        current_fy_id=None,
        probability_override_roles=[RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER],
        planning_roles=[RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER],
        org_level_names=["Company", "Geography Unit", "Sales Team", "Sub-team"],
        updated_at=datetime.now(UTC),
    )
    db.add(settings)
    await db.flush()
    out.settings_id = settings.id
    return out
