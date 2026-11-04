"""Account Management and Contact Management. Accounts and contacts are shared
customer master data readable by every signed-in user; selling roles create them;
the owner, their manager or oversight changes them; Account Status, ownership
transfer and the Strategic / verified-customer flags need an assigning role."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ASSIGNING_ROLES,
    SELLING_ROLES,
    PaginationParams,
    Scope,
    get_scope,
    initiative_scope_conditions,
    pagination_params,
    require_role,
)
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.accounts import Account, Contact
from app.models.config import LookupValue
from app.models.engagement import Activity, ActivityContact, Task
from app.models.initiative import InitiativeContact, SalesInitiative
from app.models.order import CustomerOrder
from app.models.users import User
from app.schemas.accounts import (
    AccountCreate,
    AccountRead,
    AccountStatusChange,
    AccountSummary,
    AccountUpdate,
    ContactCreate,
    ContactRead,
    ContactUpdate,
    CoverageSummary,
    DuplicateRead,
    FyValue,
)
from app.schemas.common import Page
from app.schemas.initiative import InitiativeRead
from app.schemas.enums import (
    AccountStatus,
    ContactStatus,
    EngagementStatus,
    LifecycleStatus,
    LookupCategory,
    RoleCode,
)
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import initiatives as initiative_svc
from app.services.code_generator import generate_code
from app.services.reference import (
    ConfigSnapshot,
    check_currency,
    check_geo,
    get_settings,
    load_config,
    require_active_user,
    require_lookup,
    unprocessable,
    user_names,
)

router = APIRouter(tags=["Accounts"])

_can_create = [Depends(require_role(*SELLING_ROLES))]
_admin_only = [Depends(require_role(RoleCode.ADMIN))]
# Fields only an assigning role (Sales Manager, Sales Head, Administrator) may change.
_PRIVILEGED_FIELDS = {"owner_id", "is_strategic", "verified_customer_since"}


def _forbidden(message: str = "Only the owner, their manager or sales leadership can change this account.") -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, message)


async def _get_account(db: AsyncSession, account_id: UUID) -> Account:
    obj = await db.get(Account, account_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found")
    return obj


async def _get_contact(db: AsyncSession, contact_id: UUID) -> Contact:
    obj = await db.get(Contact, contact_id)
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Contact not found")
    return obj


async def _load_account(db: AsyncSession, _user: User, account_id: UUID) -> Account:
    return await _get_account(db, account_id)


async def _load_contact(db: AsyncSession, _user: User, contact_id: UUID) -> Contact:
    return await _get_contact(db, contact_id)


attachment_svc.register_target("account", attachment_svc.AttachmentTarget(load=_load_account))
attachment_svc.register_target("contact", attachment_svc.AttachmentTarget(load=_load_contact))


def _can_edit(scope: Scope, account: Account) -> bool:
    return scope.can_manage_owner(account.owner_id)


async def _serialize(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, accounts: list[Account], *, detail: bool = False
) -> list[AccountRead]:
    figures = await account_svc.account_figures(db, cfg, accounts, by_fy=detail)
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
                    "can_edit": _can_edit(scope, a),
                }
            )
        )
    return out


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


async def _validate_account(db: AsyncSession, cfg: ConfigSnapshot, data: dict, existing: Account | None = None) -> None:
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


def _duplicate_conflict(rows: list[tuple[Account, str]], what: str = "account") -> HTTPException:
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
        attention: bool = Query(default=False, description="Need attention (review A1)."),
        coverage_gap: bool = Query(default=False, description="Approved, no Active contact in a key role (review A6)."),
    ):
        self.search, self.account_status, self.lifecycle_status = search, account_status, lifecycle_status
        self.engagement_status, self.owner_id, self.geography_id = engagement_status, owner_id, geography_id
        self.region_id, self.is_strategic, self.parent_account_id = region_id, is_strategic, parent_account_id
        self.selectable, self.attention, self.coverage_gap = selectable, attention, coverage_gap

    def conditions(self, cfg: ConfigSnapshot, stale_days: int, *, cards: bool = False) -> list:
        """`cards`: leave out the group cards' own filters (lifecycle, strategic, attention)."""
        conditions = []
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
        if self.attention and not cards:
            conditions.append(account_svc.attention_condition(cfg, account_svc.stale_cutoff(stale_days)))
        if self.coverage_gap:
            conditions.append(account_svc.coverage_gap_condition())
        return conditions


@router.get("/accounts", response_model=Page[AccountRead])
async def list_accounts(
    f: AccountFilters = Depends(),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    cfg = await load_config(db)
    conditions = f.conditions(cfg, (await get_settings(db)).account_stale_days)
    total = (await db.execute(select(func.count()).select_from(Account).where(*conditions))).scalar_one()
    rows = list(
        (await db.execute(
            select(Account).where(*conditions).order_by(Account.name).offset(pagination.skip).limit(pagination.limit)
        )).scalars()
    )
    return Page(items=await _serialize(db, cfg, scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


# Declared before /accounts/{account_id} so "summary" is not parsed as an id.
@router.get("/accounts/summary", response_model=AccountSummary)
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
        "attention": await count(account_svc.attention_condition(cfg, account_svc.stale_cutoff(stale_days))),
    }
    rows = list((await db.execute(select(Account).where(*f.conditions(cfg, stale_days)))).scalars())
    figures = await account_svc.account_figures(db, cfg, rows)
    return AccountSummary(
        cards=cards, count=len(rows),
        open_pipeline=sum(fig.open_pipeline for fig in figures.values()),
        customer_value=sum(fig.customer_value for fig in figures.values()),
    )


@router.get("/accounts/duplicates", response_model=list[DuplicateRead])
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


@router.get("/accounts/{account_id}", response_model=AccountRead)
async def get_account(account_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    return (await _serialize(db, cfg, scope, [await _get_account(db, account_id)], detail=True))[0]


@router.post("/accounts", response_model=AccountRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_account(payload: AccountCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    data = payload.model_dump(exclude={"ignore_duplicates"})
    owner_id = data.pop("owner_id") or scope.user_id
    privileged = (owner_id != scope.user_id) or data["is_strategic"] or data["verified_customer_since"] is not None
    if privileged and scope.role not in ASSIGNING_ROLES:
        raise _forbidden("Only a Sales Manager, Sales Head or Administrator can assign owners or set Strategic / verified-customer flags.")
    await require_active_user(db, owner_id)
    await _validate_account(db, cfg, data)
    if not payload.ignore_duplicates:
        dupes = await account_svc.find_duplicates(db, name=payload.name, website=payload.website, phone=payload.phone)
        if dupes:
            raise _duplicate_conflict(dupes)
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
    await account_svc.recalc_lifecycle(db, obj.id)
    await account_svc.recalc_engagement(db, obj)
    await record_audit(db, user_id=scope.user_id, action="account.create", entity_type="account", entity_id=obj.id,
                       details={"code": obj.code, "name": obj.name, "duplicates_ignored": payload.ignore_duplicates})
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


@router.patch("/accounts/{account_id}", response_model=AccountRead, dependencies=_can_create)
async def update_account(
    account_id: UUID, payload: AccountUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    cfg = await load_config(db)
    obj = await _get_account(db, account_id)
    if not _can_edit(scope, obj):
        raise _forbidden()
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "owner_id", "currency", "is_strategic"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    delta = diff(obj, changes)
    if set(delta) & _PRIVILEGED_FIELDS and scope.role not in ASSIGNING_ROLES:
        raise _forbidden("Only a Sales Manager, Sales Head or Administrator can transfer ownership or change Strategic / verified-customer flags.")
    if "owner_id" in delta:
        await require_active_user(db, changes["owner_id"])
    await _validate_account(db, cfg, changes, obj)
    for name, value in changes.items():
        setattr(obj, name, value.strip() if name == "name" else value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    if "verified_customer_since" in delta:
        await account_svc.recalc_lifecycle(db, obj.id)
    if delta:
        await record_audit(db, user_id=scope.user_id, action="account.update", entity_type="account", entity_id=obj.id,
                           details={"changes": delta})
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


@router.post("/accounts/{account_id}/status", response_model=AccountRead, dependencies=[Depends(require_role(*ASSIGNING_ROLES))])
async def change_account_status(
    account_id: UUID, payload: AccountStatusChange, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Approval in V1 is an authorized status change, not a workflow."""
    cfg = await load_config(db)
    obj = await _get_account(db, account_id)
    if payload.status.value == obj.account_status:
        raise unprocessable(f"The account is already {obj.account_status}.")
    previous = obj.account_status
    obj.account_status = payload.status.value
    obj.updated_at = datetime.now(UTC)
    await account_svc.recalc_engagement(db, obj)
    await record_audit(db, user_id=scope.user_id, action="account.status", entity_type="account", entity_id=obj.id,
                       details={"changes": {"account_status": [previous, obj.account_status]}, "remarks": payload.remarks})
    return (await _serialize(db, cfg, scope, [obj], detail=True))[0]


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_account(account_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    """Accounts with initiatives, activities, orders, contacts, tasks or subsidiaries
    cannot be physically deleted: set them Inactive instead."""
    obj = await _get_account(db, account_id)
    for model, column in (
        (SalesInitiative, SalesInitiative.account_id), (Activity, Activity.account_id),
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
    await db.delete(obj)
    await db.flush()


# --- Contacts ------------------------------------------------------------------------------


async def _contact_reads(db: AsyncSession, cfg: ConfigSnapshot, contacts: list[Contact]) -> list[ContactRead]:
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


async def _contact_duplicates(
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


async def _email_taken(db: AsyncSession, email: str | None, exclude_id: UUID | None = None) -> bool:
    if not email:
        return False
    stmt = select(Contact.id).where(func.lower(Contact.email) == email.lower())
    if exclude_id:
        stmt = stmt.where(Contact.id != exclude_id)
    return await db.scalar(stmt) is not None


@router.get("/contacts", response_model=Page[ContactRead])
async def list_contacts(
    search: str | None = Query(default=None, description="Matches code, name, email, designation or account name."),
    account_id: UUID | None = Query(default=None),
    group_by_account: bool = Query(default=False, description="Order by account name first (By account view)."),
    status_: ContactStatus | None = Query(default=None, alias="status"),
    selectable: bool = Query(default=False, description="Only active contacts of Approved accounts."),
    account_role_id: UUID | None = Query(default=None),
    coverage_gap: bool = Query(default=False, description="Contacts of Approved accounts with no Active key-role contact."),
    pagination: PaginationParams = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
):
    conditions = []
    if account_role_id:
        conditions.append(Contact.account_role_id == account_role_id)
    if coverage_gap:
        conditions.append(Contact.account_id.in_(select(Account.id).where(account_svc.coverage_gap_condition())))
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(
            Contact.code.ilike(pattern), Contact.first_name.ilike(pattern), Contact.last_name.ilike(pattern),
            (Contact.first_name + " " + Contact.last_name).ilike(pattern), Contact.email.ilike(pattern),
            Contact.designation.ilike(pattern),
            Contact.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
        ))
    if account_id:
        conditions.append(Contact.account_id == account_id)
    if status_:
        conditions.append(Contact.status == status_.value)
    if selectable:
        conditions.extend(selectable_contact_conditions())
    total = (await db.execute(select(func.count()).select_from(Contact).where(*conditions))).scalar_one()
    stmt = select(Contact).where(*conditions)
    if group_by_account:
        stmt = stmt.join(Account, Account.id == Contact.account_id).order_by(func.lower(Account.name), Account.id)
    rows = list((await db.execute(
        stmt.order_by(Contact.first_name, Contact.last_name).offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    return Page(items=await _contact_reads(db, await load_config(db), rows), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/contacts/coverage", response_model=CoverageSummary)
async def contact_coverage(db: AsyncSession = Depends(get_db)):
    """Review A6: how many Approved accounts have no Active contact in a key role (Contacts banner)."""
    gaps = (await db.execute(select(func.count()).select_from(Account).where(account_svc.coverage_gap_condition()))).scalar_one()
    return CoverageSummary(gap_accounts=gaps)


@router.get("/contacts/duplicates", response_model=list[DuplicateRead])
async def contact_duplicates(
    account_id: UUID,
    first_name: str = Query(min_length=1),
    last_name: str = Query(min_length=1),
    email: str | None = Query(default=None),
    mobile: str | None = Query(default=None),
    exclude_id: UUID | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    rows = await _contact_duplicates(db, account_id=account_id, first_name=first_name, last_name=last_name, mobile=mobile, exclude_id=exclude_id)
    out = [DuplicateRead(id=c.id, code=c.code, name=c.full_name, reason="Same name or mobile", status=c.status, detail=c.email or "") for c in rows]
    if email:
        clash = (await db.execute(select(Contact).where(func.lower(Contact.email) == email.lower(),
                                                         *( [Contact.id != exclude_id] if exclude_id else [])))).scalar_one_or_none()
        if clash and clash.id not in {c.id for c in rows}:
            out.append(DuplicateRead(id=clash.id, code=clash.code, name=clash.full_name, reason="Same email (must be unique)", status=clash.status, detail=clash.email or ""))
    return out


@router.get("/contacts/{contact_id}", response_model=ContactRead)
async def get_contact(contact_id: UUID, db: AsyncSession = Depends(get_db)):
    return (await _contact_reads(db, await load_config(db), [await _get_contact(db, contact_id)]))[0]


@router.get("/contacts/{contact_id}/initiatives", response_model=list[InitiativeRead])
async def contact_initiatives(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Review C3: the initiatives the contact is linked to, only those the caller may see."""
    contact = await _get_contact(db, contact_id)
    cfg = await load_config(db)
    rows = list((await db.execute(
        select(SalesInitiative).where(
            SalesInitiative.id.in_(select(InitiativeContact.initiative_id).where(InitiativeContact.contact_id == contact.id)),
            *initiative_scope_conditions(scope),
        ).order_by(SalesInitiative.created_at.desc()).limit(100)
    )).scalars())
    return await initiative_svc.serialize(db, cfg, scope, rows)


@router.post("/contacts", response_model=ContactRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_contact(payload: ContactCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    account = await db.get(Account, payload.account_id)
    if account is None:
        raise unprocessable("Unknown account.")
    if account.account_status == AccountStatus.INACTIVE.value:
        raise unprocessable("Contacts cannot be added to an Inactive account.", "ACCOUNT_INACTIVE")
    require_lookup(cfg, payload.account_role_id, LookupCategory.CONTACT_ROLE, "contact role")
    require_lookup(cfg, payload.department_id, LookupCategory.DEPARTMENT, "department")
    if await _email_taken(db, payload.email):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "EMAIL_TAKEN", "message": "Another contact already uses that business email."})
    if not payload.ignore_duplicates:
        dupes = await _contact_duplicates(db, account_id=payload.account_id, first_name=payload.first_name, last_name=payload.last_name, mobile=payload.mobile)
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
    return (await _contact_reads(db, cfg, [obj]))[0]


@router.patch("/contacts/{contact_id}", response_model=ContactRead, dependencies=_can_create)
async def update_contact(
    contact_id: UUID, payload: ContactUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """The account cannot change: a person who moves gets a new contact under the new account."""
    cfg = await load_config(db)
    obj = await _get_contact(db, contact_id)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("first_name", "last_name", "status"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    if "status" in changes:
        changes["status"] = changes["status"].value
    if "account_role_id" in changes:
        require_lookup(cfg, changes["account_role_id"], LookupCategory.CONTACT_ROLE, "contact role", allow=obj.account_role_id)
    if "department_id" in changes:
        require_lookup(cfg, changes["department_id"], LookupCategory.DEPARTMENT, "department", allow=obj.department_id)
    if changes.get("email") and await _email_taken(db, changes["email"], obj.id):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "EMAIL_TAKEN", "message": "Another contact already uses that business email."})
    delta = diff(obj, changes)
    for name, value in changes.items():
        setattr(obj, name, value.strip() if name in ("first_name", "last_name") else value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    if delta:
        await record_audit(db, user_id=scope.user_id, action="contact.status" if set(delta) == {"status"} else "contact.update",
                           entity_type="contact", entity_id=obj.id, details={"changes": delta})
    return (await _contact_reads(db, cfg, [obj]))[0]


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_contact(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await _get_contact(db, contact_id)
    for column in (InitiativeContact.contact_id, ActivityContact.contact_id):
        if await db.scalar(select(exists().where(column == contact_id))):
            raise HTTPException(status.HTTP_409_CONFLICT, {"code": "CONTACT_IN_USE", "message": "This contact has history: set it Inactive instead."})
    await record_audit(db, user_id=scope.user_id, action="contact.delete", entity_type="contact", entity_id=obj.id,
                       details={"code": obj.code, "name": obj.full_name})
    await attachment_svc.delete_for_entity(db, "contact", obj.id)
    await db.delete(obj)
    await db.flush()

