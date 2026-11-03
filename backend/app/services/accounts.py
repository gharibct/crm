"""Account rules that other modules trigger: derived Lifecycle and Engagement
status, Last Interaction Date, Customer Value and the other system-derived Account
figures, and duplicate detection (docs/REQUIREMENTS.md, Accounts)."""

import re
from dataclasses import dataclass, field
from datetime import date
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.accounts import Account, Contact
from app.models.config import LookupValue, SubStage
from app.models.engagement import Activity
from app.models.initiative import SalesInitiative
from app.models.order import CustomerOrder
from app.schemas.enums import AccountStatus, EngagementStatus, LifecycleStatus, MainStatus, OrderStatus, StageType
from app.services.reference import ConfigSnapshot, add_months, get_settings

# Orders that count as confirmed business (Customer Value, order dates).
CONFIRMED_ORDER_STATUSES = (OrderStatus.OPEN.value, OrderStatus.COMPLETED.value)


def _stage_ids(stage_type: StageType):
    return select(SubStage.id).where(SubStage.stage_type == stage_type.value)


def open_initiative_conditions() -> list:
    """Not closed (won / lost) and not disposed. On-hold initiatives are still open."""
    return [SalesInitiative.sub_stage_id.in_(_stage_ids(StageType.OPEN)), SalesInitiative.disposition.is_(None)]


def pipeline_conditions() -> list:
    """Eligible for pipeline / forecast: open, active (not on hold) Opportunities."""
    return [
        SalesInitiative.main_status == MainStatus.OPPORTUNITY.value,
        *open_initiative_conditions(),
        SalesInitiative.on_hold.is_(False),
    ]


def won_conditions() -> list:
    return [SalesInitiative.sub_stage_id.in_(_stage_ids(StageType.WON))]


# --- Lifecycle ----------------------------------------------------------------


async def recalc_lifecycle(db: AsyncSession, account_id: UUID) -> str:
    """Customer > Opportunity > Lead > Prospect. Closed Won can never be undone
    (closed initiatives cannot reopen or change account), so Customer is sticky."""
    account = await db.get(Account, account_id)
    if account is None:
        return LifecycleStatus.PROSPECT.value

    async def any_(*conditions) -> bool:
        stmt = select(SalesInitiative.id).where(SalesInitiative.account_id == account_id, *conditions).limit(1)
        return (await db.execute(stmt)).first() is not None

    if account.verified_customer_since is not None or await any_(*won_conditions()):
        status_ = LifecycleStatus.CUSTOMER
    elif await any_(SalesInitiative.main_status == MainStatus.OPPORTUNITY.value, *open_initiative_conditions()):
        status_ = LifecycleStatus.OPPORTUNITY
    elif await any_(SalesInitiative.main_status == MainStatus.LEAD.value, *open_initiative_conditions()):
        status_ = LifecycleStatus.LEAD
    else:
        status_ = LifecycleStatus.PROSPECT
    account.lifecycle_status = status_.value
    await db.flush()
    return status_.value


# --- Engagement -----------------------------------------------------------------


async def refresh_last_interaction(db: AsyncSession, account_id: UUID) -> None:
    """Latest actual date of a qualifying interaction (activity type flagged as an
    interaction; internal meetings are not), then re-derive engagement."""
    account = await db.get(Account, account_id)
    if account is None:
        return
    latest = await db.scalar(
        select(func.max(Activity.activity_at)).where(
            Activity.account_id == account_id,
            Activity.type_id.in_(select(LookupValue.id).where(LookupValue.is_interaction.is_(True))),
        )
    )
    account.last_interaction_date = latest.date() if latest else None
    await recalc_engagement(db, account)


async def recalc_engagement(db: AsyncSession, account: Account, *, months: int | None = None, today: date | None = None) -> str:
    """Active = open order, or a qualifying interaction (else the creation date)
    within the inactivity threshold. An administratively Inactive account is never Active."""
    today = today or date.today()
    if months is None:
        months = (await get_settings(db)).engagement_inactivity_months
    if account.account_status == AccountStatus.INACTIVE.value:
        result = EngagementStatus.DORMANT
    else:
        has_open_order = (
            await db.execute(
                select(CustomerOrder.id).where(
                    CustomerOrder.account_id == account.id, CustomerOrder.status == OrderStatus.OPEN.value
                ).limit(1)
            )
        ).first() is not None
        reference = account.last_interaction_date or account.created_at.date()
        within = reference >= add_months(today, -months)
        result = EngagementStatus.ACTIVE if has_open_order or within else EngagementStatus.DORMANT
    account.engagement_status = result.value
    await db.flush()
    return result.value


async def recalc_all_engagement(db: AsyncSession, today: date | None = None) -> int:
    """Daily job: engagement changes with the passage of time alone."""
    months = (await get_settings(db)).engagement_inactivity_months
    changed = 0
    for account in (await db.execute(select(Account))).scalars():
        before = account.engagement_status
        if await recalc_engagement(db, account, months=months, today=today) != before:
            changed += 1
    return changed


# --- Derived figures (Account 360 and lists) ---------------------------------------------


@dataclass
class AccountFigures:
    customer_value: float = 0.0
    open_order_value: float = 0.0
    first_order_date: date | None = None
    last_order_date: date | None = None
    customer_since: date | None = None
    last_won_date: date | None = None
    open_pipeline: float = 0.0
    weighted_pipeline: float = 0.0
    open_opportunity_count: int = 0
    contact_count: int = 0
    order_value_by_fy: list[dict] = field(default_factory=list)


async def account_figures(
    db: AsyncSession, cfg: ConfigSnapshot, accounts: list[Account], *, by_fy: bool = False
) -> dict[UUID, AccountFigures]:
    """All figures in USD. Customer Value = confirmed (Open + Completed) orders of
    any type; Draft and Cancelled are excluded. Pipeline uses the dashboard rules."""
    ids = [a.id for a in accounts]
    out = {a.id: AccountFigures() for a in accounts}
    if not ids:
        return out
    for o in (
        await db.execute(select(CustomerOrder).where(CustomerOrder.account_id.in_(ids)))
    ).scalars():
        fig = out[o.account_id]
        value = cfg.to_usd(o.order_value, o.currency)
        if o.status == OrderStatus.OPEN.value:
            fig.open_order_value += value
        if o.status in CONFIRMED_ORDER_STATUSES:
            fig.customer_value += value
            if o.order_date:
                fig.first_order_date = min(filter(None, (fig.first_order_date, o.order_date)))
                fig.last_order_date = max(filter(None, (fig.last_order_date, o.order_date)))
                if by_fy:
                    period = cfg.quarter_of(o.order_date)
                    fy = next((f for f in cfg.financial_years if f.start_date <= o.order_date <= f.end_date), None)
                    label = fy.label if fy else (period.label.split(" ", 1)[0] if period else "")
                    row = next((r for r in fig.order_value_by_fy if r["fy"] == label), None)
                    if row is None:
                        fig.order_value_by_fy.append(row := {"fy": label, "value": 0.0})
                    row["value"] += value
    won = set(cfg.stage_ids(StageType.WON))
    rows = await db.execute(select(SalesInitiative).where(
        SalesInitiative.account_id.in_(ids),
        or_(SalesInitiative.sub_stage_id.in_(won), and_(*pipeline_conditions())),
    ))
    for si in rows.scalars():
        fig = out[si.account_id]
        if si.sub_stage_id in won:
            fig.last_won_date = max(filter(None, (fig.last_won_date, si.actual_close_date)), default=None)
        else:
            value = cfg.to_usd(si.estimated_value, si.currency)
            fig.open_pipeline += value
            fig.weighted_pipeline += value * si.probability / 100
            fig.open_opportunity_count += 1
    counts = await db.execute(
        select(Contact.account_id, func.count()).where(Contact.account_id.in_(ids)).group_by(Contact.account_id)
    )
    for account_id, n in counts.tuples():
        out[account_id].contact_count = n
    for a in accounts:
        fig = out[a.id]
        fig.customer_since = a.verified_customer_since or fig.first_order_date
        fig.order_value_by_fy.sort(key=lambda r: r["fy"])
    return out


# --- Duplicate detection ------------------------------------------------------------

_SUFFIXES = {"ltd", "limited", "llc", "inc", "pvt", "private", "plc", "co", "company", "corp", "corporation", "group",
             "the", "and", "llp", "sa", "ag", "gmbh", "fze", "fzco", "wll", "saoc", "saog"}


def normalize_name(name: str) -> str:
    words = re.findall(r"[a-z0-9]+", name.lower())
    return " ".join(w for w in words if w not in _SUFFIXES)


def short_name(name: str) -> str:
    """Display name without legal / group suffixes, original casing kept: "Al Noor Retail
    Group LLC" -> "Al Noor Retail". Used for the suggested initiative name (decision
    2026-11-03, redesign). Only leading "The" and trailing suffix words go, so inner words
    stay; falls back to the full name if nothing would be left."""
    words = name.split()

    def bare(w: str) -> str:
        return re.sub(r"[^a-z0-9]", "", w.lower())

    while words and bare(words[-1]) in _SUFFIXES:
        words.pop()
    while words and bare(words[0]) == "the":
        words.pop(0)
    return " ".join(words).rstrip(",.&-– ") or name.strip()


def _domain(website: str | None) -> str | None:
    if not website:
        return None
    host = re.sub(r"^[a-z]+://", "", website.strip().lower()).split("/")[0]
    return host.removeprefix("www.") or None


def _digits(phone: str | None) -> str | None:
    digits = re.sub(r"\D", "", phone or "")
    return digits[-8:] if len(digits) >= 8 else None


async def find_duplicates(
    db: AsyncSession, *, name: str, website: str | None = None, phone: str | None = None, exclude_id: UUID | None = None
) -> list[tuple[Account, str]]:
    """Potential duplicates: same normalized name (or one contains the other),
    same website domain, or same phone number. Returns (account, reason)."""
    norm = normalize_name(name)
    tokens = [t for t in norm.split() if len(t) >= 3]
    domain, digits = _domain(website), _digits(phone)
    conditions = [func.lower(Account.name).like(f"%{t}%") for t in tokens[:3]]
    if domain:
        conditions.append(func.lower(Account.website).like(f"%{domain}%"))
    if digits:
        conditions.append(Account.phone.like(f"%{digits[-4:]}%"))
    if not conditions:
        return []
    stmt = select(Account).where(or_(*conditions))
    if exclude_id:
        stmt = stmt.where(Account.id != exclude_id)
    out = []
    for acc in (await db.execute(stmt.limit(200))).scalars():
        other = normalize_name(acc.name)
        if norm and other and (norm == other or (min(len(norm), len(other)) >= 4 and (norm in other or other in norm))):
            out.append((acc, "Similar name"))
        elif domain and _domain(acc.website) == domain:
            out.append((acc, "Same website"))
        elif digits and _digits(acc.phone) == digits:
            out.append((acc, "Same phone"))
    return out[:10]

