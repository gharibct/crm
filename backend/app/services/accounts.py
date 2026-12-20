"""Account rules that other modules trigger: derived Lifecycle and Engagement
status, Last Interaction Date, Customer Value and the other system-derived Account
figures, and duplicate detection (docs/REQUIREMENTS.md, Accounts)."""

import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.core.config import settings
from app.crud.audit import record_audit
from app.models.accounts import Account, Contact
from app.models.config import LookupValue, SubStage
from app.models.engagement import Activity
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.order import CustomerOrder
from app.models.sales_structure import RegionAccountApprover
from app.models.users import User
from app.schemas.accounts import AccountCreate, ContactCreate
from app.schemas.enums import (
    AccountStatus,
    ContactStatus,
    EngagementStatus,
    LeadStatus,
    LifecycleStatus,
    LookupCategory,
    OrderStatus,
    OrderType,
    StageType,
)
from app.services import access as access_svc
from app.services import notifications as notify_svc
from app.services.code_generator import generate_code
from app.services.reference import (
    ConfigSnapshot,
    add_months,
    check_currency,
    check_geo,
    get_settings,
    require_active_user,
    require_lookup,
    unprocessable,
)

# Orders that count as confirmed business (Customer Value, order dates).
CONFIRMED_ORDER_STATUSES = (OrderStatus.OPEN.value, OrderStatus.COMPLETED.value)


def _stage_ids(stage_type: StageType):
    return select(SubStage.id).where(SubStage.stage_type == stage_type.value)


def open_opportunity_conditions() -> list:
    """Live opportunities: not closed (won / lost) and not on hold. Hold is treated like a loss that can be undone
    (decision 2026-11-27): a held opportunity counts nowhere (open counts, pipeline, forecast, account lifecycle,
    home) until it is resumed."""
    return [Opportunity.sub_stage_id.in_(_stage_ids(StageType.OPEN)), Opportunity.on_hold.is_(False)]


def on_hold_conditions() -> list:
    """Parked opportunities: in an open stage but on hold. Only the On hold list filter shows them."""
    return [Opportunity.sub_stage_id.in_(_stage_ids(StageType.OPEN)), Opportunity.on_hold.is_(True)]


def pipeline_conditions() -> list:
    """Eligible for pipeline / forecast: open opportunities (never on hold). Leads never count."""
    return open_opportunity_conditions()


def open_lead_conditions() -> list:
    """Leads still being qualified (not Converted, not Disqualified)."""
    return [Lead.status == LeadStatus.OPEN.value]


def won_conditions() -> list:
    return [Opportunity.sub_stage_id.in_(_stage_ids(StageType.WON))]


# --- Lifecycle ----------------------------------------------------------------


async def recalc_lifecycle(db: AsyncSession, account_id: UUID) -> str:
    """Customer > Opportunity (any open opportunity) > Lead (any open lead) > Prospect. Closed Won can never be
    undone (closed opportunities cannot reopen or change account), so Customer is sticky."""
    account = await db.get(Account, account_id)
    if account is None:
        return LifecycleStatus.PROSPECT.value

    async def any_(model, *conditions) -> bool:
        stmt = select(model.id).where(model.account_id == account_id, *conditions).limit(1)
        return (await db.execute(stmt)).first() is not None

    if account.verified_customer_since is not None or await any_(Opportunity, *won_conditions()):
        status_ = LifecycleStatus.CUSTOMER
    elif await any_(Opportunity, *open_opportunity_conditions()):
        status_ = LifecycleStatus.OPPORTUNITY
    elif await any_(Lead, *open_lead_conditions()):
        status_ = LifecycleStatus.LEAD
    else:
        status_ = LifecycleStatus.PROSPECT
    account.lifecycle_status = status_.value
    await db.flush()
    return status_.value


# --- Engagement -----------------------------------------------------------------


def _interaction_conditions(now: datetime) -> list:
    """Qualifying interactions: a type flagged as an interaction (internal meetings are not, A9)
    and dated now or earlier, so a planned activity never sets a future date (review D6)."""
    return [
        Activity.type_id.in_(select(LookupValue.id).where(LookupValue.is_interaction.is_(True))),
        Activity.activity_at <= now,
    ]


async def refresh_last_interaction(db: AsyncSession, account_id: UUID) -> None:
    """Latest actual date of a qualifying interaction, then re-derive engagement."""
    account = await db.get(Account, account_id)
    if account is None:
        return
    latest = await db.scalar(
        select(func.max(Activity.activity_at)).where(Activity.account_id == account_id, *_interaction_conditions(datetime.now(UTC)))
    )
    account.last_interaction_date = latest.date() if latest else None
    await recalc_engagement(db, account)


async def refresh_all_last_interaction(db: AsyncSession, now: datetime | None = None) -> int:
    """Daily job: planned activities become interactions once their date has passed. One grouped
    query; returns how many accounts changed."""
    now = now or datetime.now(UTC)
    latest = dict((await db.execute(
        select(Activity.account_id, func.max(Activity.activity_at)).where(*_interaction_conditions(now))
        .group_by(Activity.account_id)
    )).tuples().all())
    changed = 0
    for account in (await db.execute(select(Account))).scalars():
        value = latest.get(account.id)
        new = value.date() if value else None
        if new != account.last_interaction_date:
            account.last_interaction_date = new
            changed += 1
    await db.flush()
    return changed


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


# --- Need attention and key-role coverage (decision 2026-11-04, review A1 / A6) -------------

ATTENTION_FRESH = "awaiting_approval"  # sent for approval (Pending Approval), not merely Fresh
ATTENTION_SENT_BACK = "sent_back"  # returned to its creator for rework
ATTENTION_WON_DRAFTS = "won_draft_orders"
ATTENTION_STALE = "no_recent_interaction"


def stale_cutoff(stale_days: int, today: date | None = None) -> date:
    """An interaction older than this date is more than `stale_days` ago."""
    return (today or date.today()) - timedelta(days=stale_days)


def _won_draft_condition(cfg: ConfigSnapshot):
    """A Closed Won opportunity whose current orders are all still Draft (at least one Draft, no
    Open or Completed): won business not yet counted in Customer Value."""
    def orders(*statuses: str):
        return select(CustomerOrder.id).where(
            CustomerOrder.opportunity_id == Opportunity.id, CustomerOrder.order_type == OrderType.CURRENT.value,
            CustomerOrder.status.in_(statuses),
        ).exists()
    won = select(Opportunity.account_id).where(
        Opportunity.sub_stage_id.in_(cfg.stage_ids(StageType.WON)),
        orders(OrderStatus.DRAFT.value),
        ~orders(OrderStatus.OPEN.value, OrderStatus.COMPLETED.value),
    )
    return Account.id.in_(won)


def _stale_condition(cutoff: date):
    """Approved, and the last qualifying interaction (else the creation date) is before the cutoff."""
    return and_(
        Account.account_status == AccountStatus.APPROVED.value,
        or_(
            Account.last_interaction_date < cutoff,
            and_(Account.last_interaction_date.is_(None), Account.created_at < datetime.combine(cutoff, time.min, UTC)),
        ),
    )


def _key_roles():
    return select(LookupValue.id).where(
        LookupValue.category == LookupCategory.CONTACT_ROLE.value, LookupValue.is_key_role.is_(True)
    )


def key_contact_accounts():
    """Accounts with an Active contact holding a key Contact Role."""
    return select(Contact.account_id).where(Contact.status == ContactStatus.ACTIVE.value, Contact.account_role_id.in_(_key_roles()))


def coverage_gap_condition():
    """Approved and no Active key-role contact. With no key role configured there is no gap
    (otherwise un-flagging every role would flag every account)."""
    return and_(
        _key_roles().exists(), Account.account_status == AccountStatus.APPROVED.value,
        Account.id.not_in(key_contact_accounts()),
    )


def days_since_interaction(account: Account, today: date | None = None) -> int:
    today = today or date.today()
    created = account.created_at if account.created_at.tzinfo else account.created_at.replace(tzinfo=UTC)
    return max((today - (account.last_interaction_date or created.date())).days, 0)


async def attention_details(
    db: AsyncSession, cfg: ConfigSnapshot, accounts: list[Account], stale_days: int, today: date | None = None
) -> dict[UUID, tuple[list[str], bool]]:
    """Per account (one page of rows): its attention reasons, shown as row flags, and whether it has a key contact."""
    ids = [a.id for a in accounts]
    if not ids:
        return {}
    won_drafts = set((await db.execute(select(Account.id).where(Account.id.in_(ids), _won_draft_condition(cfg)))).scalars())
    covered = set((await db.execute(key_contact_accounts().where(Contact.account_id.in_(ids)))).scalars())
    out: dict[UUID, tuple[list[str], bool]] = {}
    for a in accounts:
        reasons: list[str] = []
        if a.account_status != AccountStatus.INACTIVE.value:
            if a.account_status == AccountStatus.PENDING_APPROVAL.value:
                reasons.append(ATTENTION_FRESH)
            elif a.account_status == AccountStatus.SENT_BACK.value:
                reasons.append(ATTENTION_SENT_BACK)
            if a.id in won_drafts:
                reasons.append(ATTENTION_WON_DRAFTS)
            if a.account_status == AccountStatus.APPROVED.value and days_since_interaction(a, today) > stale_days:
                reasons.append(ATTENTION_STALE)
        out[a.id] = (reasons, a.id in covered)
    return out


# --- Approval workflow (decision 2026-11-24) ---------------------------------------------------
# The creator prepares the account (Fresh) and sends it when done; only then does it reach the approvers, so
# half-finished Fresh accounts never show up as "to approve". An approver (account.approve) approves it or
# sends it back with a remark; the creator reworks it and sends it again. Only Approved accounts can be used.

SUBMITTABLE = (AccountStatus.FRESH.value, AccountStatus.SENT_BACK.value)

# Who approves (decision 2026-12-11): the account approvers named on the account's region, not a role. They approve,
# send back and manage (owner, Strategic flag, Approved / Inactive, the identity fields of an approved account) the
# accounts of that region. A region with no approver, and an account with no region, fall back to the holders of
# account.approve (Administrator), so no account gets stuck.
FALLBACK_PERMISSION = "account.approve"


@dataclass(frozen=True)
class Approvers:
    by_region: dict[UUID, frozenset[UUID]]

    def of(self, region_id: UUID | None) -> frozenset[UUID]:
        return self.by_region.get(region_id, frozenset()) if region_id else frozenset()

    def may(self, scope: Scope, region_id: UUID | None) -> bool:
        named = self.of(region_id)
        return scope.user_id in named if named else scope.can(FALLBACK_PERMISSION)

    def regions_for(self, scope: Scope, region_ids: Iterable[UUID]) -> list[UUID]:
        return [r for r in region_ids if self.may(scope, r)]


async def load_approvers(db: AsyncSession) -> Approvers:
    """Every region's approvers (a small table, read once per request). Inactive users don't approve."""
    rows = (await db.execute(
        select(RegionAccountApprover.region_id, RegionAccountApprover.user_id)
        .join(User, User.id == RegionAccountApprover.user_id).where(User.is_active.is_(True))
    )).tuples().all()
    out: dict[UUID, set[UUID]] = {}
    for region_id, user_id in rows:
        out.setdefault(region_id, set()).add(user_id)
    return Approvers({k: frozenset(v) for k, v in out.items()})


def may_approve_directly(approvers: Approvers, scope: Scope, account: Account) -> bool:
    """An approver who created the account approves it without sending it first (decision 2026-12-11)."""
    return (account.account_status in SUBMITTABLE and account.region_id is not None
            and account.created_by == scope.user_id and approvers.may(scope, account.region_id))


def _workflow_error(account: Account, action: str) -> Exception:
    return unprocessable(
        f"This account is {account.account_status}: it can't be {action} now.", "ACCOUNT_STATUS_INVALID",
        status=account.account_status,
    )


async def submit_for_approval(db: AsyncSession, account: Account, actor_id: UUID) -> None:
    if account.account_status not in SUBMITTABLE:
        raise _workflow_error(account, "sent for approval")
    if account.region_id is None:  # the region decides who approves
        raise unprocessable("Set the account's region before sending it for approval.", "REGION_REQUIRED")
    account.account_status = AccountStatus.PENDING_APPROVAL.value
    account.submitted_at = datetime.now(UTC)
    account.updated_at = account.submitted_at
    await db.flush()
    # The region's approvers; the fallback approvers (account.approve) when it has none.
    recipients = sorted((await load_approvers(db)).of(account.region_id)) or sorted(
        await access_svc.users_with_permission(db, FALLBACK_PERMISSION))
    await notify_svc.notify_many(
        db, recipients, actor_id=actor_id, type="account_approval_requested",
        title=f"{account.code} is waiting for approval", body=account.name, link=f"/accounts/{account.id}",
        entity_type="account", entity_id=account.id,
        # One per submission: a resubmitted account notifies again.
        dedupe_key=f"account-approval:{account.id}:{account.submitted_at.isoformat()}",
    )


async def review(
    db: AsyncSession, account: Account, actor_id: UUID, *, approve: bool, remarks: str | None, direct: bool = False
) -> None:
    """Approve or send back a pending account; `direct`: an approver approving the account they created (Fresh /
    Sent Back), with no submission step."""
    allowed = SUBMITTABLE if direct and approve else (AccountStatus.PENDING_APPROVAL.value,)
    if account.account_status not in allowed:
        raise _workflow_error(account, "approved" if approve else "sent back")
    remarks = (remarks or "").strip() or None
    if not approve and not remarks:
        raise unprocessable("Say what needs to change before sending the account back.", "REMARKS_REQUIRED")
    account.account_status = (AccountStatus.APPROVED if approve else AccountStatus.SENT_BACK).value
    account.review_remarks = remarks
    account.updated_at = datetime.now(UTC)
    await recalc_engagement(db, account)
    verb = "approved" if approve else "sent back for rework"
    await notify_svc.notify_many(
        db, [account.created_by, account.owner_id], actor_id=actor_id,
        type="account_approved" if approve else "account_sent_back",
        title=f"{account.code} was {verb}", body=remarks or account.name, link=f"/accounts/{account.id}",
        entity_type="account", entity_id=account.id,
    )
    if settings.agents_enabled:  # drafts of the capture agent that wait for this account (docs/AI_AGENTS.md 6.2)
        from app.services.agents.capture import housekeeping

        await housekeeping.account_reviewed(db, account, approved=approve, remarks=remarks)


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
    open_order_count: int = 0
    won_this_fy: float = 0.0
    won_this_fy_count: int = 0
    current_fy: str = ""
    contact_count: int = 0
    order_value_by_fy: list[dict] = field(default_factory=list)


def derived_fy_label(d: date) -> str:
    """Review A3: a date outside every configured financial year is still labelled by its
    April-March financial year ("FY23-24" for 1 Jun 2023), never a calendar year."""
    start = d.year if d.month >= 4 else d.year - 1
    return f"FY{start % 100:02d}-{(start + 1) % 100:02d}"


def _fy_of(cfg: ConfigSnapshot, d: date) -> tuple[str, date]:
    """(label, start) of the financial year holding `d`: the configured one, else April-March.
    The start orders the by-year rows, since configured labels needn't sort as text."""
    fy = next((f for f in cfg.financial_years if f.start_date <= d <= f.end_date), None)
    if fy:
        return fy.label, fy.start_date
    start = d.year if d.month >= 4 else d.year - 1
    return derived_fy_label(d), date(start, 4, 1)


def _current_fy_window(cfg: ConfigSnapshot, today: date | None = None) -> tuple[str, date, date]:
    """The current financial year as the dashboards use it (Settings, else by date), with the
    April-March fallback when none is configured."""
    fy = cfg.current_fy
    if fy:
        return fy.label, fy.start_date, fy.end_date
    today = today or date.today()
    label, start = _fy_of(cfg, today)
    return label, start, date(start.year + 1, 3, 31)


async def account_figures(
    db: AsyncSession, cfg: ConfigSnapshot, accounts: list[Account], *, by_fy: bool = False
) -> dict[UUID, AccountFigures]:
    """All figures in USD. Customer Value = confirmed (Open + Completed) orders of
    any type; Draft and Cancelled are excluded. Pipeline uses the dashboard rules."""
    ids = [a.id for a in accounts]
    out = {a.id: AccountFigures() for a in accounts}
    if not ids:
        return out
    fy_label, fy_start, fy_end = _current_fy_window(cfg)
    fy_starts: dict[str, date] = {}
    for o in (
        await db.execute(select(CustomerOrder).where(CustomerOrder.account_id.in_(ids)))
    ).scalars():
        fig = out[o.account_id]
        value = float(o.order_value_usd or 0)
        if o.status == OrderStatus.OPEN.value:
            fig.open_order_value += value
            fig.open_order_count += 1
        if o.status in CONFIRMED_ORDER_STATUSES:
            fig.customer_value += value
            if o.order_date:
                fig.first_order_date = min(filter(None, (fig.first_order_date, o.order_date)))
                fig.last_order_date = max(filter(None, (fig.last_order_date, o.order_date)))
                if by_fy:
                    label, start = _fy_of(cfg, o.order_date)
                    fy_starts[label] = start
                    row = next((r for r in fig.order_value_by_fy if r["fy"] == label), None)
                    if row is None:
                        fig.order_value_by_fy.append(row := {"fy": label, "value": 0.0})
                    row["value"] += value
    won = set(cfg.stage_ids(StageType.WON))
    rows = await db.execute(select(Opportunity).where(
        Opportunity.account_id.in_(ids),
        or_(Opportunity.sub_stage_id.in_(won), and_(*pipeline_conditions())),
    ))
    for si in rows.scalars():
        fig = out[si.account_id]
        if si.sub_stage_id in won:
            fig.last_won_date = max(filter(None, (fig.last_won_date, si.actual_close_date)), default=None)
            if si.actual_close_date and fy_start <= si.actual_close_date <= fy_end:
                fig.won_this_fy += float(si.estimated_value_usd or 0)
                fig.won_this_fy_count += 1
        else:
            value = float(si.estimated_value_usd or 0)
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
        fig.current_fy = fy_label
        fig.order_value_by_fy.sort(key=lambda r: fy_starts[r["fy"]])
    return out


# --- List sorting -------------------------------------------------------------------

ACCOUNT_SORTS = ("name", "lifecycle", "owner", "open_pipeline", "customer_value", "last_interaction")


def account_order_by(cfg: ConfigSnapshot, sort: str, descending: bool) -> list:
    """ORDER BY for the Accounts register. The two money columns are derived (account_figures), so they
    are summed here with the same rules; paging needs the sort in SQL, not on one page of rows. Empty
    values always come last, and name/id break ties so pages never overlap."""
    if sort == "customer_value":
        key = (select(func.coalesce(func.sum(CustomerOrder.order_value_usd), 0))
               .where(CustomerOrder.account_id == Account.id, CustomerOrder.status.in_(CONFIRMED_ORDER_STATUSES))
               .scalar_subquery())
    elif sort == "open_pipeline":
        key = (select(func.coalesce(func.sum(Opportunity.estimated_value_usd), 0))
               .where(Opportunity.account_id == Account.id, *pipeline_conditions()).scalar_subquery())
    elif sort == "owner":
        key = select(func.lower(User.full_name)).where(User.id == Account.owner_id).scalar_subquery()
    elif sort == "lifecycle":
        key = Account.lifecycle_status
    elif sort == "last_interaction":
        key = Account.last_interaction_date
    else:
        key = func.lower(Account.name)
    ordered = key.desc() if descending else key.asc()
    return [key.is_(None), ordered, func.lower(Account.name), Account.id]


# --- Duplicate detection ------------------------------------------------------------

_SUFFIXES = {"ltd", "limited", "llc", "inc", "pvt", "private", "plc", "co", "company", "corp", "corporation", "group",
             "the", "and", "llp", "sa", "ag", "gmbh", "fze", "fzco", "wll", "saoc", "saog"}


def normalize_name(name: str) -> str:
    words = re.findall(r"[a-z0-9]+", name.lower())
    return " ".join(w for w in words if w not in _SUFFIXES)


def short_name(name: str) -> str:
    """Display name without legal / group suffixes, original casing kept: "Al Noor Retail
    Group LLC" -> "Al Noor Retail". Used for the suggested lead / opportunity name (decision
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


# --- Create and send for approval (the endpoints and the capture agent run the same code) -------------------


def forbidden(message: str = "Only the owner, their manager or sales leadership can change this account.") -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, message)


async def get_account(db: AsyncSession, account_id: UUID) -> Account:
    obj = await db.get(Account, account_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found")
    return obj


def owns(scope: Scope, account: Account, ap: Approvers | None = None) -> bool:
    """Accounts are shared reference data: the owner's reporting branch edits them, plus whoever may edit any, plus
    (given `ap`) the approvers of the account's region, who manage their region's accounts. Contacts pass no `ap`."""
    return (scope.can("account.edit_all") or scope.can_manage_owner(account.owner_id)
            or (ap is not None and ap.may(scope, account.region_id)))


def _check_vertical(cfg: ConfigSnapshot, value_id: UUID | None, existing: UUID | None = None) -> None:
    if value_id is None:
        return
    vertical = cfg.classification_by_code("VERTICAL")
    value = cfg.values.get(value_id)
    if vertical is None or value is None or value.classification_id != vertical.id or (
        not value.is_active and value_id != existing
    ):
        raise unprocessable("Unknown or inactive vertical.")


async def _check_parent(db: AsyncSession, account_id: UUID | None, parent_id: UUID | None) -> None:
    """Parent-subsidiary links may not form a cycle."""
    seen = {account_id}
    current = parent_id
    while current is not None:
        if current in seen:
            raise unprocessable("An account cannot be its own parent (directly or through subsidiaries).")
        seen.add(current)
        parent = await db.get(Account, current)
        if parent is None:
            raise unprocessable("Unknown parent account.")
        current = parent.parent_account_id


async def validate(db: AsyncSession, cfg: ConfigSnapshot, data: dict, existing: Account | None = None) -> None:
    old = existing or Account()
    geo = data.get("geography_id", old.geography_id)
    region = data.get("region_id", old.region_id)
    if "geography_id" in data or "region_id" in data:
        check_geo(cfg, geo, region, existing=(old.geography_id, old.region_id))
    if "account_type_id" in data:
        require_lookup(cfg, data["account_type_id"], LookupCategory.ACCOUNT_TYPE, "account type", allow=old.account_type_id)
    if "vertical_value_id" in data:
        _check_vertical(cfg, data["vertical_value_id"], old.vertical_value_id)
    if data.get("currency"):
        await check_currency(db, data["currency"], existing=old.currency)
    if "parent_account_id" in data:
        await _check_parent(db, existing.id if existing else None, data["parent_account_id"])


def duplicate_conflict(rows: list[tuple[Account, str]], what: str = "account") -> HTTPException:
    return HTTPException(
        status.HTTP_409_CONFLICT,
        {
            "code": "POSSIBLE_DUPLICATE",
            "message": f"Potential duplicate {what}s exist. Review them, then save again to create anyway.",
            "duplicates": [
                {"id": str(a.id), "code": a.code, "name": a.name, "reason": reason, "status": a.account_status}
                for a, reason in rows
            ],
        },
    )


async def create(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, payload: AccountCreate) -> Account:
    """POST /accounts and the capture agent: always Fresh. The caller checks the account.create permission."""
    data = payload.model_dump(exclude={"ignore_duplicates"})
    owner_id = data.pop("owner_id") or scope.user_id
    privileged = (owner_id != scope.user_id) or data["is_strategic"]
    if privileged and not (await load_approvers(db)).may(scope, data.get("region_id")):
        raise forbidden("Only the account approvers of the region assign owners or set the Strategic flag.")
    await require_active_user(db, owner_id)
    await validate(db, cfg, data)
    if not payload.ignore_duplicates:
        dupes = await find_duplicates(db, name=payload.name, website=payload.website, phone=payload.phone)
        if dupes:
            raise duplicate_conflict(dupes)
    now = datetime.now(UTC)
    data["name"] = data["name"].strip()
    obj = Account(
        id=uuid4(), code=await generate_code(db, "ACCOUNT"), owner_id=owner_id, **data,
        account_status=AccountStatus.FRESH.value, lifecycle_status=LifecycleStatus.PROSPECT.value,
        engagement_status=EngagementStatus.ACTIVE.value, last_interaction_date=None, created_by=scope.user_id,
        created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await recalc_lifecycle(db, obj.id)
    await recalc_engagement(db, obj)
    await record_audit(db, user_id=scope.user_id, action="account.create", entity_type="account", entity_id=obj.id,
                       details={"code": obj.code, "name": obj.name, "duplicates_ignored": payload.ignore_duplicates})
    return obj


async def submit(db: AsyncSession, scope: Scope, account_id: UUID) -> Account:
    """The creator (anyone who can edit it) says the account is ready: Fresh / Sent Back -> Pending Approval."""
    obj = await get_account(db, account_id)
    if not owns(scope, obj, await load_approvers(db)):
        raise forbidden()
    previous = obj.account_status
    await submit_for_approval(db, obj, scope.user_id)
    await record_audit(db, user_id=scope.user_id, action="account.submit", entity_type="account", entity_id=obj.id,
                       details={"changes": {"account_status": [previous, obj.account_status]}})
    return obj


def not_approver(account: Account) -> HTTPException:
    return forbidden("Only the account approvers of this account's region can do this." if account.region_id
                     else "Set the account's region first: its approvers decide.")


async def decide(db: AsyncSession, scope: Scope, account_id: UUID, *, approve: bool, remarks: str | None = None) -> Account:
    """An approver of the region approves the account or sends it back."""
    obj = await get_account(db, account_id)
    ap = await load_approvers(db)
    if not ap.may(scope, obj.region_id):
        raise not_approver(obj)
    previous = obj.account_status
    await review(db, obj, scope.user_id, approve=approve, remarks=remarks, direct=may_approve_directly(ap, scope, obj))
    await record_audit(db, user_id=scope.user_id, action="account.approve" if approve else "account.send_back",
                       entity_type="account", entity_id=obj.id,
                       details={"changes": {"account_status": [previous, obj.account_status]}, "remarks": obj.review_remarks})
    return obj


# --- Contacts (same rule: one create for the endpoint and the capture agent) -------------------


def can_manage_contacts(scope: Scope, account: Account) -> bool:
    """Contacts follow their account's owner rule (decision 2026-11-24): the owner's reporting branch, or whoever
    may edit any account. Unlike the account itself they stay editable while it waits for approval."""
    return scope.can("contact.edit") and owns(scope, account)


async def contact_account_guard(db: AsyncSession, scope: Scope, account_id: UUID) -> Account:
    account = await db.get(Account, account_id)
    if account is None:
        raise unprocessable("Unknown account.")
    if not can_manage_contacts(scope, account):
        raise forbidden("Only the account's owner, their manager or sales leadership can change its contacts.")
    return account


async def find_contact_duplicates(
    db: AsyncSession, *, account_id: UUID, first_name: str, last_name: str, mobile: str | None, exclude_id: UUID | None = None
) -> list[Contact]:
    conditions = [
        (func.lower(Contact.first_name) == first_name.strip().lower())
        & (func.lower(Contact.last_name) == last_name.strip().lower())
        & (Contact.account_id == account_id)
    ]
    if mobile and mobile.strip():
        conditions.append(Contact.mobile == mobile.strip())
    stmt = select(Contact).where(or_(*conditions))
    if exclude_id:
        stmt = stmt.where(Contact.id != exclude_id)
    return list((await db.execute(stmt.limit(10))).scalars())


async def email_taken(db: AsyncSession, email: str | None, exclude_id: UUID | None = None) -> bool:
    if not email:
        return False
    stmt = select(Contact.id).where(func.lower(Contact.email) == email.lower())
    if exclude_id:
        stmt = stmt.where(Contact.id != exclude_id)
    return await db.scalar(stmt) is not None


async def create_contact(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, payload: ContactCreate) -> Contact:
    """POST /contacts and the capture agent. The caller checks the contact.create permission."""
    account = await contact_account_guard(db, scope, payload.account_id)
    if account.account_status == AccountStatus.INACTIVE.value:
        raise unprocessable("Contacts cannot be added to an Inactive account.", "ACCOUNT_INACTIVE")
    require_lookup(cfg, payload.account_role_id, LookupCategory.CONTACT_ROLE, "contact role")
    require_lookup(cfg, payload.department_id, LookupCategory.DEPARTMENT, "department")
    if await email_taken(db, payload.email):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "EMAIL_TAKEN", "message": "Another contact already uses that business email."})
    if not payload.ignore_duplicates:
        dupes = await find_contact_duplicates(db, account_id=payload.account_id, first_name=payload.first_name, last_name=payload.last_name, mobile=payload.mobile)
        if dupes:
            raise HTTPException(status.HTTP_409_CONFLICT, {
                "code": "POSSIBLE_DUPLICATE",
                "message": "Potential duplicate contacts exist. Review them, then save again to create anyway.",
                "duplicates": [{"id": str(c.id), "code": c.code, "name": c.full_name, "reason": "Same name or mobile", "status": c.status} for c in dupes],
            })
    now = datetime.now(UTC)
    data = payload.model_dump(exclude={"ignore_duplicates"})
    data["first_name"], data["last_name"] = data["first_name"].strip(), data["last_name"].strip()
    obj = Contact(id=uuid4(), code=await generate_code(db, "CONTACT"), **data, status=ContactStatus.ACTIVE.value,
                  created_by=scope.user_id, created_at=now, updated_at=now)
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="contact.create", entity_type="contact", entity_id=obj.id,
                       details={"code": obj.code, "account_id": str(obj.account_id)})
    return obj
