"""Account Management and Contact Management. Accounts and contacts are shared
customer master data readable by every signed-in user; selling roles create them;
the owner, their manager or oversight changes them; Account Status, ownership
transfer and the Strategic / verified-customer flags need an assigning role."""

from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    PaginationParams,
    Scope,
    get_scope,
    lead_scope_conditions,
    opportunity_scope_conditions,
    pagination_params,
    require_permission,
)
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.accounts import Account, Contact
from app.models.config import LookupValue
from app.models.engagement import Activity, ActivityContact, Task
from app.models.lead import Lead, LeadContact
from app.models.opportunity import Opportunity, OpportunityContact
from app.models.order import CustomerOrder
from app.models.users import User
from app.schemas.accounts import (
    AccountApprovalRegions,
    AccountCreate,
    AccountRead,
    AccountReview,
    AccountStatusChange,
    AccountSummary,
    AccountUpdate,
    ContactCreate,
    ContactRead,
    ContactStatusChange,
    ContactUpdate,
    ContactSummary,
    CoverageSummary,
    DuplicateRead,
    FyValue,
)
from app.schemas.common import Page
from app.schemas.lead import LeadRead
from app.schemas.opportunity import OpportunityRead
from app.schemas.enums import (
    AccountStatus,
    ContactStatus,
    EngagementStatus,
    LifecycleStatus,
    LookupCategory,
    OwnedEntity,
)
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import leads as lead_svc
from app.services import opportunities as opportunity_svc
from app.services import ownership
from app.services.reference import (
    ConfigSnapshot,
    get_settings,
    load_config,
    require_lookup,
    unprocessable,
    user_names,
)

router = APIRouter(tags=["Accounts"])

_account_view = [Depends(require_permission("account.view"))]
_contact_view = [Depends(require_permission("contact.view"))]
# Approval and the fields below belong to the account approvers of the account's region (decision 2026-12-11;
# services/accounts.Approvers), not to a role.
_PRIVILEGED_FIELDS = {"owner_id", "is_strategic"}
# Once approved (Approved / Inactive) these are what the approver checked, so only a region approver changes them
# (decision 2026-11-24): identity (name, parent), visibility and reporting (geography, region, type, vertical).
# Contact details, currency and description stay with the owner.
_APPROVED_LOCKED_FIELDS = {"name", "parent_account_id", "geography_id", "region_id", "account_type_id", "vertical_value_id"}
_APPROVED_STATUSES = {AccountStatus.APPROVED.value, AccountStatus.INACTIVE.value}


async def _get_contact(db: AsyncSession, contact_id: UUID) -> Contact:
    obj = await db.get(Contact, contact_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contact not found")
    return obj


async def _load_account(db: AsyncSession, _user: User, account_id: UUID) -> Account:
    return await account_svc.get_account(db, account_id)


async def _load_contact(db: AsyncSession, _user: User, contact_id: UUID) -> Contact:
    return await _get_contact(db, contact_id)


attachment_svc.register_target("account", attachment_svc.AttachmentTarget(load=_load_account))
attachment_svc.register_target("contact", attachment_svc.AttachmentTarget(load=_load_contact))


def _can_edit(scope: Scope, account: Account, ap: account_svc.Approvers) -> bool:
    # While it waits for approval only an approver may touch it; the creator gets it back if it's sent back.
    if _locked_for(scope, account, ap):
        return False
    return scope.can("account.edit") and account_svc.owns(scope, account, ap)


def _locked_for(scope: Scope, account: Account, ap: account_svc.Approvers) -> bool:
    return account.account_status == AccountStatus.PENDING_APPROVAL.value and not ap.may(scope, account.region_id)


async def _serialize(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, accounts: list[Account], *, detail: bool = False
) -> list[AccountRead]:
    figures = await account_svc.account_figures(db, cfg, accounts, by_fy=detail)
    ap = await account_svc.load_approvers(db)
    attention = await account_svc.attention_details(db, cfg, accounts, (await get_settings(db)).account_stale_days)
    names = await user_names(db, [a.owner_id for a in accounts])
    parents = {a.parent_account_id for a in accounts if a.parent_account_id}
    parent_names = dict(
        (await db.execute(select(Account.id, Account.name).where(Account.id.in_(parents)))).tuples().all()
    ) if parents else {}
    verticals = {a.vertical_value_id for a in accounts if a.vertical_value_id}
    vertical_names = {v: cfg.values[v].name for v in verticals if v in cfg.values}
    out = []
    for a in accounts:
        fig = figures[a.id]
        out.append(
            AccountRead.model_validate(a).model_copy(
                update={
                    "owner_name": names.get(a.owner_id, ""),
                    "short_name": account_svc.short_name(a.name),
                    "account_type": cfg.lookup_label(a.account_type_id),
                    "parent_account_name": parent_names.get(a.parent_account_id, ""),
                    "geography_name": cfg.geographies[a.geography_id].name if a.geography_id in cfg.geographies else "",
                    "region_name": cfg.regions[a.region_id].name if a.region_id in cfg.regions else "",
                    "vertical_name": vertical_names.get(a.vertical_value_id, ""),
                    "customer_value": fig.customer_value,
                    "open_order_value": fig.open_order_value,
                    "first_order_date": fig.first_order_date,
                    "last_order_date": fig.last_order_date,
                    "customer_since": fig.customer_since,
                    "last_won_date": fig.last_won_date,
                    "open_pipeline": fig.open_pipeline,
                    "weighted_pipeline": fig.weighted_pipeline,
                    "open_opportunity_count": fig.open_opportunity_count,
                    "open_order_count": fig.open_order_count,
                    "won_this_fy": fig.won_this_fy,
                    "won_this_fy_count": fig.won_this_fy_count,
                    "current_fy": fig.current_fy,
                    "contact_count": fig.contact_count,
                    "order_value_by_fy": [FyValue(**r) for r in fig.order_value_by_fy],
                    "attention_reasons": attention[a.id][0],
                    "days_since_interaction": account_svc.days_since_interaction(a),
                    "has_key_contact": attention[a.id][1],
                    "can_edit": _can_edit(scope, a, ap),
                    "can_approve": ap.may(scope, a.region_id),
                    "can_approve_directly": account_svc.may_approve_directly(ap, scope, a),
                }
            )
        )
    return out


# --- Accounts ------------------------------------------------------------------


class AccountFilters:
    """List filters shared by GET /accounts and GET /accounts/summary."""

    def __init__(
        self,
        search: str | None = Query(default=None, description="Matches code, name or HQ."),
        account_status: AccountStatus | None = Query(default=None),
        lifecycle_status: LifecycleStatus | None = Query(default=None),
        engagement_status: EngagementStatus | None = Query(default=None),
        owner_id: UUID | None = Query(default=None),
        geography_id: UUID | None = Query(default=None),
        region_id: UUID | None = Query(default=None),
        is_strategic: bool | None = Query(default=None),
        parent_account_id: UUID | None = Query(default=None),
        selectable: bool = Query(default=False, description="Only Approved accounts (transaction lookups)."),
        coverage_gap: bool = Query(default=False, description="Approved, no Active contact in a key role (review A6)."),
    ):
        self.search, self.account_status, self.lifecycle_status = search, account_status, lifecycle_status
        self.engagement_status, self.owner_id, self.geography_id = engagement_status, owner_id, geography_id
        self.region_id, self.is_strategic, self.parent_account_id = region_id, is_strategic, parent_account_id
        self.selectable, self.coverage_gap = selectable, coverage_gap

    def conditions(self, cfg: ConfigSnapshot, stale_days: int, *, cards: bool = False) -> list:
        """`cards`: leave out the group cards' own filters (lifecycle, strategic)."""
        conditions = [Account.is_hidden.is_(False)]
        if self.search and self.search.strip():
            pattern = f"%{self.search.strip()}%"
            conditions.append(or_(Account.name.ilike(pattern), Account.code.ilike(pattern), Account.hq.ilike(pattern)))
        if self.selectable:
            conditions.append(Account.account_status == AccountStatus.APPROVED.value)
        pairs = [
            (Account.account_status, self.account_status), (Account.engagement_status, self.engagement_status),
            (Account.owner_id, self.owner_id), (Account.geography_id, self.geography_id), (Account.region_id, self.region_id),
            (Account.parent_account_id, self.parent_account_id),
        ]
        if not cards:
            pairs += [(Account.lifecycle_status, self.lifecycle_status), (Account.is_strategic, self.is_strategic)]
        for column, value in pairs:
            if value is not None:
                conditions.append(column == (value.value if hasattr(value, "value") else value))
        if self.coverage_gap:
            conditions.append(account_svc.coverage_gap_condition())
        return conditions


@router.get("/accounts", response_model=Page[AccountRead], dependencies=_account_view)
async def list_accounts(
    f: AccountFilters = Depends(),
    pagination: PaginationParams = Depends(pagination_params),
    sort: Literal["name", "lifecycle", "owner", "open_pipeline", "customer_value", "last_interaction"] = Query(default="name"),
    direction: Literal["asc", "desc"] = Query(default="asc", alias="dir"),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    cfg = await load_config(db)
    conditions = f.conditions(cfg, (await get_settings(db)).account_stale_days)
    total = (await db.execute(select(func.count()).select_from(Account).where(*conditions))).scalar_one()
    rows = list(
        (await db.execute(
            select(Account).where(*conditions).order_by(*account_svc.account_order_by(cfg, sort, direction == "desc"))
            .offset(pagination.skip).limit(pagination.limit)
        )).scalars()
    )
    return Page(items=await _serialize(db, cfg, scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


# Declared before /accounts/{account_id} so "summary" is not parsed as an id.
@router.get("/accounts/summary", response_model=AccountSummary, dependencies=_account_view)
async def account_summary(f: AccountFilters = Depends(), db: AsyncSession = Depends(get_db)):
    """Review A2: card counts with the other filters (not the cards' own), and the totals of
    exactly the filtered list in USD (Customer Value and open pipeline, account figure rules)."""
    cfg = await load_config(db)
    stale_days = (await get_settings(db)).account_stale_days
    base = f.conditions(cfg, stale_days, cards=True)

    async def count(*extra) -> int:
        return (await db.execute(select(func.count()).select_from(Account).where(*base, *extra))).scalar_one()

    cards = {
        "all": await count(),
        "customers": await count(Account.lifecycle_status == LifecycleStatus.CUSTOMER.value),
        "prospects": await count(Account.lifecycle_status == LifecycleStatus.PROSPECT.value),
        "strategic": await count(Account.is_strategic.is_(True)),
    }
    rows = list((await db.execute(select(Account).where(*f.conditions(cfg, stale_days)))).scalars())
    figures = await account_svc.account_figures(db, cfg, rows)
    return AccountSummary(
        cards=cards, count=len(rows),
        open_pipeline=sum(fig.open_pipeline for fig in figures.values()),
        customer_value=sum(fig.customer_value for fig in figures.values()),
    )


@router.get("/accounts/duplicates", response_model=list[DuplicateRead], dependencies=_account_view)
async def account_duplicates(
    name: str = Query(min_length=1),
    website: str | None = Query(default=None),
    phone: str | None = Query(default=None),
    exclude_id: UUID | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Searched while the name is typed (review item 13): `detail` says what the match is
    ("Customer · owner · HQ") so the user can tell whether to open it instead."""
    rows = await account_svc.find_duplicates(db, name=name, website=website, phone=phone, exclude_id=exclude_id)
    names = await user_names(db, [a.owner_id for a, _ in rows])
    return [
        DuplicateRead(
            id=a.id, code=a.code, name=a.name, reason=r, status=a.account_status,
            detail=" · ".join(filter(None, (a.lifecycle_status, names.get(a.owner_id, ""), a.hq))),
        )
        for a, r in rows
    ]


@router.get("/accounts/approval-regions", response_model=AccountApprovalRegions, dependencies=_account_view)
async def approval_regions(scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """The regions whose accounts the caller approves and manages (owner, Strategic flag): the form enables those
    fields for an account in one of them. `without_region`: also accounts with no region (the fallback)."""
    cfg = await load_config(db)
    ap = await account_svc.load_approvers(db)
    return AccountApprovalRegions(region_ids=ap.regions_for(scope, cfg.regions), without_region=ap.may(scope, None))


@router.get("/accounts/{account_id}", response_model=AccountRead, dependencies=_account_view)
async def get_account(account_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    return (await _serialize(db, cfg, scope, [await account_svc.get_account(db, account_id)], detail=True))[0]


@router.post("/accounts", response_model=AccountRead, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(require_permission("account.create"))])
async def create_account(payload: AccountCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    obj = await account_svc.create(db, cfg, scope, payload)
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


@router.patch("/accounts/{account_id}", response_model=AccountRead, dependencies=[Depends(require_permission("account.edit"))])
async def update_account(
    account_id: UUID, payload: AccountUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    obj = await account_svc.get_account(db, account_id)
    ap = await account_svc.load_approvers(db)
    if _locked_for(scope, obj, ap):
        raise unprocessable("This account is waiting for approval: it can't be edited until it is approved or sent back.",
                            "ACCOUNT_LOCKED")
    if not _can_edit(scope, obj, ap):
        raise account_svc.forbidden()
    approver = ap.may(scope, obj.region_id)  # of the region it is in now
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "owner_id", "currency", "is_strategic"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    # An owner change goes through the shared transfer (same as Bulk Ownership Transfer): checks, ownership period,
    # audit and notifications.
    owner_id = changes.pop("owner_id", obj.owner_id)
    owner_reason = changes.pop("owner_change_reason", None)
    owner_effective = changes.pop("owner_effective_date", None)
    if owner_id != obj.owner_id:
        await ownership.transfer(db, cfg, scope, OwnedEntity.ACCOUNT, obj, owner_id, effective=owner_effective,
                                 reason=owner_reason)
    delta = diff(obj, changes)
    if set(delta) & _PRIVILEGED_FIELDS and not approver:
        raise account_svc.forbidden("Only the account approvers of the region transfer ownership or change the Strategic flag.")
    if obj.account_status in _APPROVED_STATUSES and set(delta) & _APPROVED_LOCKED_FIELDS and not approver:
        raise account_svc.forbidden("This account is approved: only an account approver of its region changes its name, parent, "
                         "geography, region, type or vertical.")
    await account_svc.validate(db, cfg, changes, obj)
    for name, value in changes.items():
        setattr(obj, name, value.strip() if name == "name" else value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    if delta:
        await record_audit(db, user_id=scope.user_id, action="account.update", entity_type="account", entity_id=obj.id,
                           details={"changes": delta})
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


@router.post("/accounts/{account_id}/status", response_model=AccountRead, dependencies=[Depends(require_permission("account.view"))])
async def change_account_status(
    account_id: UUID, payload: AccountStatusChange, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Deactivate an Approved account or reactivate an Inactive one. Approval itself goes through the workflow
    (submit / approve / send-back), so a Fresh or pending account can't be approved from here."""
    cfg = await load_config(db)
    obj = await account_svc.get_account(db, account_id)
    if not (await account_svc.load_approvers(db)).may(scope, obj.region_id):
        raise account_svc.not_approver(obj)
    if payload.status.value == obj.account_status:
        raise unprocessable(f"The account is already {obj.account_status}.")
    switchable = {AccountStatus.APPROVED.value, AccountStatus.INACTIVE.value}
    if obj.account_status not in switchable or payload.status.value not in switchable:
        raise unprocessable(
            "Change status only switches an account between Approved and Inactive; approval goes through Send for "
            "approval and Approve.", "ACCOUNT_STATUS_INVALID", status=obj.account_status,
        )
    previous = obj.account_status
    obj.account_status = payload.status.value
    obj.updated_at = datetime.now(UTC)
    await account_svc.recalc_engagement(db, obj)
    await record_audit(db, user_id=scope.user_id, action="account.status", entity_type="account", entity_id=obj.id,
                       details={"changes": {"account_status": [previous, obj.account_status]}, "remarks": payload.remarks})
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


# --- Approval workflow (decision 2026-11-24; rules in services/accounts) -------------------------


@router.post("/accounts/{account_id}/submit", response_model=AccountRead, dependencies=[Depends(require_permission("account.edit"))])
async def submit_account(account_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """The creator (anyone who can edit it) says the account is ready: Fresh / Sent Back -> Pending Approval."""
    cfg = await load_config(db)
    obj = await account_svc.submit(db, scope, account_id)
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


async def _review(db: AsyncSession, scope: Scope, account_id: UUID, payload: AccountReview, *, approve: bool) -> AccountRead:
    cfg = await load_config(db)
    obj = await account_svc.decide(db, scope, account_id, approve=approve, remarks=payload.remarks)
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


@router.post("/accounts/{account_id}/approve", response_model=AccountRead, dependencies=_account_view)
async def approve_account(
    account_id: UUID, payload: AccountReview, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    return await _review(db, scope, account_id, payload, approve=True)


@router.post("/accounts/{account_id}/send-back", response_model=AccountRead, dependencies=_account_view)
async def send_back_account(
    account_id: UUID, payload: AccountReview, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Back to the creator for rework; the remark (required) says what to change."""
    return await _review(db, scope, account_id, payload, approve=False)


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require_permission("account.delete"))])
async def delete_account(account_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    """Accounts with leads, opportunities, activities, orders, contacts, tasks or subsidiaries
    cannot be physically deleted: set them Inactive instead."""
    obj = await account_svc.get_account(db, account_id)
    for model, column in (
        (Lead, Lead.account_id), (Opportunity, Opportunity.account_id), (Activity, Activity.account_id),
        (CustomerOrder, CustomerOrder.account_id), (Contact, Contact.account_id), (Task, Task.account_id),
        (Account, Account.parent_account_id),
    ):
        if await db.scalar(select(exists().where(column == account_id))):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                {"code": "ACCOUNT_IN_USE", "message": "This account has related records: set it Inactive instead."},
            )
    await record_audit(db, user_id=scope.user_id, action="account.delete", entity_type="account", entity_id=obj.id,
                       details={"code": obj.code, "name": obj.name})
    await attachment_svc.delete_for_entity(db, "account", obj.id)
    await ownership.delete_history(db, OwnedEntity.ACCOUNT, obj.id)
    await db.delete(obj)
    await db.flush()


# --- Contacts ------------------------------------------------------------------------------


async def _contact_reads(
    db: AsyncSession, cfg: ConfigSnapshot, contacts: list[Contact], scope: Scope | None = None
) -> list[ContactRead]:
    accounts = {
        a.id: a for a in (await db.execute(select(Account).where(Account.id.in_({c.account_id for c in contacts})))).scalars()
    } if contacts else {}
    # Role coverage per account: one query for the accounts on this page.
    covered: dict[UUID, set[UUID]] = {}
    if contacts:
        rows = await db.execute(
            select(Contact.account_id, Contact.account_role_id).where(
                Contact.account_id.in_(accounts.keys()), Contact.status == ContactStatus.ACTIVE.value,
                Contact.account_role_id.is_not(None),
            )
        )
        for account_id, role_id in rows:
            covered.setdefault(account_id, set()).add(role_id)
    key_role_ids = set((await db.execute(
        select(LookupValue.id).where(LookupValue.category == LookupCategory.CONTACT_ROLE.value, LookupValue.is_key_role.is_(True))
    )).scalars()) if contacts else set()
    out = []
    for c in contacts:
        acc = accounts.get(c.account_id)
        held = covered.get(c.account_id, set())
        out.append(
            ContactRead.model_validate(c).model_copy(
                update={
                    "account_covered_roles": sorted(cfg.lookup_label(r) for r in held),
                    # No key role configured means no gap (same rule as coverage_gap_condition).
                    "account_has_key_contact": not key_role_ids or bool(held & key_role_ids),
                    "account_name": acc.name if acc else "",
                    "account_status": AccountStatus(acc.account_status) if acc else None,
                    "account_role": cfg.lookup_label(c.account_role_id),
                    "department": cfg.lookup_label(c.department_id) if c.department_id else "",
                    "selectable": c.status == ContactStatus.ACTIVE.value and acc is not None
                    and acc.account_status == AccountStatus.APPROVED.value,
                    "can_edit": bool(scope and acc and account_svc.can_manage_contacts(scope, acc)),
                }
            )
        )
    return out


def selectable_contact_conditions() -> list:
    """Active contacts of Approved accounts: the only ones offered in new transactions."""
    return [
        Contact.status == ContactStatus.ACTIVE.value,
        Contact.account_id.in_(select(Account.id).where(Account.account_status == AccountStatus.APPROVED.value)),
    ]


class ContactFilters:
    """List filters shared by GET /contacts and GET /contacts/summary (the Contacts tiles)."""

    def __init__(
        self,
        search: str | None = Query(default=None, description="Matches code, name, email, designation or account name."),
        account_id: UUID | None = Query(default=None),
        status_: ContactStatus | None = Query(default=None, alias="status"),
        selectable: bool = Query(default=False, description="Only active contacts of Approved accounts."),
        account_role_id: UUID | None = Query(default=None),
        coverage_gap: bool = Query(default=False, description="Contacts of Approved accounts with no Active key-role contact."),
        # Contacts tiles (decision 2026-11-24): people holding a key role, people with no account-level role.
        key_role: bool = Query(default=False),
        no_role: bool = Query(default=False),
        # The contact's account (decision 2026-11-24: find e.g. contacts at Active accounts).
        account_status: AccountStatus | None = Query(default=None),
        lifecycle_status: LifecycleStatus | None = Query(default=None),
        engagement_status: EngagementStatus | None = Query(default=None),
    ):
        self.search, self.account_id, self.status, self.selectable = search, account_id, status_, selectable
        self.account_role_id, self.coverage_gap, self.key_role, self.no_role = account_role_id, coverage_gap, key_role, no_role
        self.account_status, self.lifecycle_status, self.engagement_status = account_status, lifecycle_status, engagement_status

    def conditions(self, *, cards: bool = False) -> list:
        """`cards`: leave out the tiles' own filters (key role, no role, coverage gap), as the Accounts tiles do."""
        conditions = []
        account_conditions = [
            column == value.value
            for column, value in ((Account.account_status, self.account_status), (Account.lifecycle_status, self.lifecycle_status),
                                  (Account.engagement_status, self.engagement_status))
            if value is not None
        ]
        if account_conditions:
            conditions.append(Contact.account_id.in_(select(Account.id).where(*account_conditions)))
        if self.account_role_id:
            conditions.append(Contact.account_role_id == self.account_role_id)
        if self.search and self.search.strip():
            pattern = f"%{self.search.strip()}%"
            conditions.append(or_(
                Contact.code.ilike(pattern), Contact.first_name.ilike(pattern), Contact.last_name.ilike(pattern),
                (Contact.first_name + " " + Contact.last_name).ilike(pattern), Contact.email.ilike(pattern),
                Contact.designation.ilike(pattern),
                Contact.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
            ))
        if self.account_id:
            conditions.append(Contact.account_id == self.account_id)
        if self.status:
            conditions.append(Contact.status == self.status.value)
        if self.selectable:
            conditions.extend(selectable_contact_conditions())
        if not cards:
            if self.coverage_gap:
                conditions.append(GAP_CONTACTS)
            if self.key_role:
                conditions.append(KEY_ROLE_CONTACTS)
            if self.no_role:
                conditions.append(Contact.account_role_id.is_(None))
        return conditions


# Contacts at Approved accounts with no Active key-role holder; contacts holding a key role (Contacts tiles).
GAP_CONTACTS = Contact.account_id.in_(select(Account.id).where(account_svc.coverage_gap_condition()))
KEY_ROLE_CONTACTS = Contact.account_role_id.in_(
    select(LookupValue.id).where(LookupValue.category == LookupCategory.CONTACT_ROLE.value, LookupValue.is_key_role.is_(True))
)


@router.get("/contacts", response_model=Page[ContactRead], dependencies=_contact_view)
async def list_contacts(
    f: ContactFilters = Depends(),
    group_by_account: bool = Query(default=False, description="Order by account name first (By account view)."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = f.conditions()
    total = (await db.execute(select(func.count()).select_from(Contact).where(*conditions))).scalar_one()
    stmt = select(Contact).where(*conditions)
    if group_by_account:
        stmt = stmt.join(Account, Account.id == Contact.account_id).order_by(func.lower(Account.name), Account.id)
    rows = list((await db.execute(
        stmt.order_by(Contact.first_name, Contact.last_name).offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    items = await _contact_reads(db, await load_config(db), rows, scope)
    if group_by_account and rows:
        counts = dict((await db.execute(
            select(Contact.account_id, func.count())
            .where(*conditions, Contact.account_id.in_({r.account_id for r in rows}))
            .group_by(Contact.account_id)
        )).all())
        items = [i.model_copy(update={"account_group_count": counts.get(i.account_id, 0)}) for i in items]
    return Page(items=items, total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/contacts/summary", response_model=ContactSummary, dependencies=_contact_view)
async def contact_summary(f: ContactFilters = Depends(), db: AsyncSession = Depends(get_db)):
    """Contacts tiles (decision 2026-11-24): counts with the other filters but not the tiles' own, like
    /accounts/summary; `gap_accounts` = accounts behind the "No decision maker" tile."""
    base = f.conditions(cards=True)

    async def count(*extra) -> int:
        return (await db.execute(select(func.count()).select_from(Contact).where(*base, *extra))).scalar_one()

    gap_accounts = (await db.execute(
        select(func.count(func.distinct(Contact.account_id))).where(*base, GAP_CONTACTS)
    )).scalar_one()
    return ContactSummary(
        cards={
            "all": await count(),
            "key_role": await count(KEY_ROLE_CONTACTS),
            "no_role": await count(Contact.account_role_id.is_(None)),
            "gap": await count(GAP_CONTACTS),
        },
        gap_accounts=gap_accounts,
    )


@router.get("/contacts/coverage", response_model=CoverageSummary, dependencies=_contact_view)
async def contact_coverage(db: AsyncSession = Depends(get_db)):
    """Review A6: how many Approved accounts have no Active contact in a key role (Contacts banner)."""
    gaps = (await db.execute(select(func.count()).select_from(Account).where(account_svc.coverage_gap_condition()))).scalar_one()
    return CoverageSummary(gap_accounts=gaps)


@router.get("/contacts/duplicates", response_model=list[DuplicateRead], dependencies=_contact_view)
async def contact_duplicates(
    account_id: UUID,
    first_name: str = Query(min_length=1),
    last_name: str = Query(min_length=1),
    email: str | None = Query(default=None),
    mobile: str | None = Query(default=None),
    exclude_id: UUID | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    rows = await account_svc.find_contact_duplicates(db, account_id=account_id, first_name=first_name, last_name=last_name, mobile=mobile, exclude_id=exclude_id)
    out = [DuplicateRead(id=c.id, code=c.code, name=c.full_name, reason="Same name or mobile", status=c.status, detail=c.email or "") for c in rows]
    if email:
        clash = (await db.execute(select(Contact).where(func.lower(Contact.email) == email.lower(),
                                                         *( [Contact.id != exclude_id] if exclude_id else [])))).scalar_one_or_none()
        if clash and clash.id not in {c.id for c in rows}:
            out.append(DuplicateRead(id=clash.id, code=clash.code, name=clash.full_name, reason="Same email (must be unique)", status=clash.status, detail=clash.email or ""))
    return out


@router.get("/contacts/{contact_id}", response_model=ContactRead, dependencies=_contact_view)
async def get_contact(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _contact_reads(db, await load_config(db), [await _get_contact(db, contact_id)], scope))[0]


@router.get("/contacts/{contact_id}/leads", response_model=list[LeadRead], dependencies=_contact_view)
async def contact_leads(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Review C3: the leads the contact is linked to, only those the caller may see."""
    contact = await _get_contact(db, contact_id)
    rows = list((await db.execute(
        select(Lead).where(
            Lead.id.in_(select(LeadContact.lead_id).where(LeadContact.contact_id == contact.id)), *lead_scope_conditions(scope),
        ).order_by(Lead.created_at.desc()).limit(100)
    )).scalars())
    return await lead_svc.serialize(db, await load_config(db), scope, rows)


@router.get("/contacts/{contact_id}/opportunities", response_model=list[OpportunityRead], dependencies=_contact_view)
async def contact_opportunities(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Review C3: the opportunities the contact is linked to, only those the caller may see."""
    contact = await _get_contact(db, contact_id)
    rows = list((await db.execute(
        select(Opportunity).where(
            Opportunity.id.in_(select(OpportunityContact.opportunity_id).where(OpportunityContact.contact_id == contact.id)),
            *opportunity_scope_conditions(scope),
        ).order_by(Opportunity.created_at.desc()).limit(100)
    )).scalars())
    return await opportunity_svc.serialize(db, await load_config(db), scope, rows)


@router.post("/contacts", response_model=ContactRead, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(require_permission("contact.create"))])
async def create_contact(payload: ContactCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    obj = await account_svc.create_contact(db, cfg, scope, payload)
    return (await _contact_reads(db, cfg, [obj], scope))[0]


@router.patch("/contacts/{contact_id}", response_model=ContactRead, dependencies=[Depends(require_permission("contact.edit"))])
async def update_contact(
    contact_id: UUID, payload: ContactUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """The account cannot change: a person who moves gets a new contact under the new account."""
    cfg = await load_config(db)
    obj = await _get_contact(db, contact_id)
    await account_svc.contact_account_guard(db, scope, obj.account_id)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("first_name", "last_name"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    if "account_role_id" in changes:
        require_lookup(cfg, changes["account_role_id"], LookupCategory.CONTACT_ROLE, "contact role", allow=obj.account_role_id)
    if "department_id" in changes:
        require_lookup(cfg, changes["department_id"], LookupCategory.DEPARTMENT, "department", allow=obj.department_id)
    if changes.get("email") and await account_svc.email_taken(db, changes["email"], obj.id):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "EMAIL_TAKEN", "message": "Another contact already uses that business email."})
    delta = diff(obj, changes)
    for name, value in changes.items():
        setattr(obj, name, value.strip() if name in ("first_name", "last_name") else value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    if delta:
        await record_audit(db, user_id=scope.user_id, action="contact.update", entity_type="contact", entity_id=obj.id,
                           details={"changes": delta})
    return (await _contact_reads(db, cfg, [obj], scope))[0]


@router.post("/contacts/{contact_id}/status", response_model=ContactRead, dependencies=[Depends(require_permission("contact.edit"))])
async def change_contact_status(
    contact_id: UUID, payload: ContactStatusChange, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Mark inactive (they left) or reactivate, with an optional reason (the record's button bar). History stays."""
    cfg = await load_config(db)
    obj = await _get_contact(db, contact_id)
    await account_svc.contact_account_guard(db, scope, obj.account_id)
    if obj.status == payload.status.value:
        raise unprocessable(f"The contact is already {obj.status}.")
    previous = obj.status
    obj.status = payload.status.value
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    remarks = (payload.remarks or "").strip() or None
    await record_audit(db, user_id=scope.user_id, action="contact.status", entity_type="contact", entity_id=obj.id,
                       details={"changes": {"status": [previous, obj.status]}, "remarks": remarks})
    return (await _contact_reads(db, cfg, [obj], scope))[0]


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require_permission("contact.delete"))])
async def delete_contact(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await _get_contact(db, contact_id)
    for column in (LeadContact.contact_id, OpportunityContact.contact_id, ActivityContact.contact_id):
        if await db.scalar(select(exists().where(column == contact_id))):
            raise HTTPException(status.HTTP_409_CONFLICT, {"code": "CONTACT_IN_USE", "message": "This contact has history: set it Inactive instead."})
    await record_audit(db, user_id=scope.user_id, action="contact.delete", entity_type="contact", entity_id=obj.id,
                       details={"code": obj.code, "name": obj.full_name})
    await attachment_svc.delete_for_entity(db, "contact", obj.id)
    await db.delete(obj)
    await db.flush()

