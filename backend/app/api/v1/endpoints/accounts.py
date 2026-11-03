"""Accounts and contacts: shared customer master data. Everyone signed in can
read them (so deals, interests and activities can reference any customer);
selling roles create them; the owner, a manager or oversight changes them."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    SELLING_ROLES,
    PaginationParams,
    Scope,
    get_scope,
    opportunity_scope_conditions,
    pagination_params,
    require_role,
)
from app.core.db import get_db
from app.crud.audit import record_audit
from app.crud.base import CRUDBase
from app.models.customers import Account, Contact, Lead, SalesInterest
from app.models.engagement import Activity
from app.models.opportunity import Opportunity
from app.schemas.common import Page
from app.schemas.customers import (
    AccountCreate,
    AccountRead,
    AccountUpdate,
    ContactCreate,
    ContactRead,
    ContactUpdate,
)
from app.schemas.enums import ContextType, RoleCode
from app.services import attachments as attachment_svc
from app.services.reference import account_names, load_config, require_active_user, user_names

router = APIRouter(tags=["Accounts"])

account_crud = CRUDBase[Account, AccountCreate, AccountUpdate](Account)
contact_crud = CRUDBase[Contact, ContactCreate, ContactUpdate](Contact)

_can_create = [Depends(require_role(*SELLING_ROLES))]
_admin_only = [Depends(require_role(RoleCode.ADMIN))]


def _forbidden(message: str = "Only the owner, their manager or an administrator can change this record.") -> HTTPException:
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


# Shared master data: anyone who can sign in may see an account's or contact's files.
attachment_svc.register_target("account", attachment_svc.AttachmentTarget(load=lambda db, _user, i: _get_account(db, i)))
attachment_svc.register_target("contact", attachment_svc.AttachmentTarget(load=lambda db, _user, i: _get_contact(db, i)))


async def _account_reads(db: AsyncSession, scope: Scope, accounts: list[Account]) -> list[AccountRead]:
    ids = [a.id for a in accounts]
    names = await user_names(db, [a.owner_id for a in accounts])
    contacts = dict(
        (await db.execute(select(Contact.account_id, func.count()).where(Contact.account_id.in_(ids)).group_by(Contact.account_id)))
        .tuples()
        .all()
    ) if ids else {}
    open_count: dict[UUID, int] = {}
    open_value: dict[UUID, float] = {}
    if ids:
        cfg = await load_config(db)
        open_stage_ids = [s.id for s in cfg.stages.values() if s.stage_type == "open"]
        opps = (
            await db.execute(
                select(Opportunity).where(
                    Opportunity.account_id.in_(ids),
                    Opportunity.stage_id.in_(open_stage_ids),
                    *opportunity_scope_conditions(scope),
                )
            )
        ).scalars()
        for o in opps:
            open_count[o.account_id] = open_count.get(o.account_id, 0) + 1
            open_value[o.account_id] = open_value.get(o.account_id, 0.0) + cfg.to_base(o.value, o.currency)
    out = []
    for a in accounts:
        read = AccountRead.model_validate(a)
        read.owner_name = names.get(a.owner_id, "")
        read.contact_count = contacts.get(a.id, 0)
        read.open_opportunity_count = open_count.get(a.id, 0)
        read.open_pipeline = open_value.get(a.id, 0.0)
        out.append(read)
    return out


async def _check_owner(db: AsyncSession, scope: Scope, owner_id: UUID, current: UUID | None = None) -> None:
    if owner_id not in (scope.user_id, current) and not (scope.is_oversight or scope.is_manager):
        raise _forbidden("Only a Sales Manager, Sales Head or Administrator can assign records to others.")
    await require_active_user(db, owner_id)


# --- Accounts -----------------------------------------------------------


@router.get("/accounts", response_model=Page[AccountRead])
async def list_accounts(
    search: str | None = Query(default=None, description="Matches name, city, industry or geography."),
    owner_id: UUID | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = []
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(
            or_(Account.name.ilike(pattern), Account.city.ilike(pattern), Account.industry.ilike(pattern), Account.geography.ilike(pattern))
        )
    if owner_id:
        conditions.append(Account.owner_id == owner_id)
    total = (await db.execute(select(func.count()).select_from(Account).where(*conditions))).scalar_one()
    rows = (
        await db.execute(
            select(Account).where(*conditions).order_by(Account.name).offset(pagination.skip).limit(pagination.limit)
        )
    ).scalars().all()
    return Page(items=await _account_reads(db, scope, list(rows)), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/accounts/{account_id}", response_model=AccountRead)
async def get_account(account_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _account_reads(db, scope, [await _get_account(db, account_id)]))[0]


@router.post("/accounts", response_model=AccountRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_account(payload: AccountCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    owner_id = payload.owner_id or scope.user_id
    await _check_owner(db, scope, owner_id)
    obj = await account_crud.create(db, payload, exclude={"owner_id", "name"}, owner_id=owner_id, name=payload.name.strip())
    await record_audit(db, user_id=scope.user_id, action="account.create", entity_type="account", entity_id=obj.id)
    return (await _account_reads(db, scope, [obj]))[0]


@router.patch("/accounts/{account_id}", response_model=AccountRead)
async def update_account(
    account_id: UUID, payload: AccountUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    obj = await _get_account(db, account_id)
    if not scope.can_manage_owner(obj.owner_id):
        raise _forbidden()
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "owner_id"):
        if changes.get(required) is None:
            changes.pop(required, None)
    if "owner_id" in changes and changes["owner_id"] != obj.owner_id:
        await _check_owner(db, scope, changes["owner_id"], obj.owner_id)
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="account.update", entity_type="account", entity_id=obj.id,
        details={"fields": sorted(changes)},
    )
    return (await _account_reads(db, scope, [obj]))[0]


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_account(account_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await _get_account(db, account_id)
    for model, column in (
        (Contact, Contact.account_id),
        (Opportunity, Opportunity.account_id),
        (SalesInterest, SalesInterest.account_id),
        (Lead, Lead.converted_account_id),
    ):
        if await db.scalar(select(func.count()).select_from(model).where(column == obj.id)):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "This account still has contacts, opportunities, interests or converted leads.",
            )
    if await db.scalar(
        select(func.count()).select_from(Activity).where(
            Activity.context_type == ContextType.ACCOUNT.value, Activity.context_id == obj.id
        )
    ):
        raise HTTPException(status.HTTP_409_CONFLICT, "This account still has logged activities.")
    await record_audit(
        db, user_id=scope.user_id, action="account.delete", entity_type="account", entity_id=obj.id,
        details={"name": obj.name},
    )
    await attachment_svc.delete_for_entity(db, "account", obj.id)
    await account_crud.delete(db, obj)


# --- Contacts -----------------------------------------------------------


async def _contact_reads(db: AsyncSession, contacts: list[Contact]) -> list[ContactRead]:
    names = await account_names(db, [c.account_id for c in contacts])
    out = []
    for c in contacts:
        read = ContactRead.model_validate(c)
        read.account_name = names.get(c.account_id, "")
        out.append(read)
    return out


async def _can_change_contact(db: AsyncSession, scope: Scope, account_id: UUID) -> None:
    account = await db.get(Account, account_id)
    if account is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown account.")
    if scope.role not in SELLING_ROLES:
        raise _forbidden()


@router.get("/contacts", response_model=Page[ContactRead])
async def list_contacts(
    search: str | None = Query(default=None, description="Matches name, email, designation or account name."),
    account_id: UUID | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
):
    conditions = []
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(
            or_(
                Contact.name.ilike(pattern),
                Contact.email.ilike(pattern),
                Contact.designation.ilike(pattern),
                Contact.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
            )
        )
    if account_id:
        conditions.append(Contact.account_id == account_id)
    total = (await db.execute(select(func.count()).select_from(Contact).where(*conditions))).scalar_one()
    rows = (
        await db.execute(
            select(Contact).where(*conditions).order_by(Contact.name).offset(pagination.skip).limit(pagination.limit)
        )
    ).scalars().all()
    return Page(items=await _contact_reads(db, list(rows)), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/contacts/{contact_id}", response_model=ContactRead)
async def get_contact(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _contact_reads(db, [await _get_contact(db, contact_id)]))[0]


@router.post("/contacts", response_model=ContactRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_contact(payload: ContactCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await _can_change_contact(db, scope, payload.account_id)
    obj = await contact_crud.create(db, payload, exclude={"name"}, name=payload.name.strip())
    await record_audit(db, user_id=scope.user_id, action="contact.create", entity_type="contact", entity_id=obj.id)
    return (await _contact_reads(db, [obj]))[0]


@router.patch("/contacts/{contact_id}", response_model=ContactRead, dependencies=_can_create)
async def update_contact(
    contact_id: UUID, payload: ContactUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    obj = await _get_contact(db, contact_id)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "account_id"):
        if changes.get(required) is None:
            changes.pop(required, None)
    await _can_change_contact(db, scope, changes.get("account_id", obj.account_id))
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="contact.update", entity_type="contact", entity_id=obj.id,
        details={"fields": sorted(changes)},
    )
    return (await _contact_reads(db, [obj]))[0]


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_contact(contact_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await _get_contact(db, contact_id)
    if await db.scalar(select(func.count()).select_from(Lead).where(Lead.converted_contact_id == obj.id)):
        raise HTTPException(status.HTTP_409_CONFLICT, "This contact was created from a lead and is kept for its history.")
    await record_audit(db, user_id=scope.user_id, action="contact.delete", entity_type="contact", entity_id=obj.id)
    await attachment_svc.delete_for_entity(db, "contact", obj.id)
    await contact_crud.delete(db, obj)
