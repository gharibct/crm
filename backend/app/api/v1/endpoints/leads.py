"""Leads (prospects to qualify and convert) and sales interests (exploratory
discussions with existing customers; never pipeline)."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    SELLING_ROLES,
    PaginationParams,
    Scope,
    build_scope,
    get_scope,
    interest_scope_conditions,
    lead_scope_conditions,
    pagination_params,
    require_role,
)
from app.core.db import get_db
from app.crud.audit import record_audit
from app.models.customers import Account, Contact, Lead, SalesInterest, SalesInterestHistory
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.common import Page
from app.schemas.customers import (
    InterestCreate,
    InterestHistoryRead,
    InterestLink,
    InterestRead,
    InterestUpdate,
    LeadConvert,
    LeadConvertResult,
    LeadCreate,
    LeadRead,
    LeadUpdate,
)
from app.schemas.enums import InterestStatus, LeadStatus, LookupCategory, RoleCode
from app.services import attachments as attachment_svc
from app.services import notifications as notify_svc
from app.services.opportunities import add_interest_history, get_scoped as get_scoped_opportunity, link_interest
from app.services.reference import account_names, load_config, require_active_user, require_lookup, user_names

router = APIRouter(tags=["Leads & interests"])

_can_create = [Depends(require_role(*SELLING_ROLES))]
_admin_only = [Depends(require_role(RoleCode.ADMIN))]

_OPEN_LEAD = (LeadStatus.NEW.value, LeadStatus.CONTACTED.value, LeadStatus.QUALIFIED.value)
_LIVE_INTEREST = (InterestStatus.EXPLORING.value, InterestStatus.ACTIVE.value)


def _forbidden(message: str = "Only the owner, their manager or an administrator can change this record.") -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, message)


async def _check_owner(db: AsyncSession, scope: Scope, owner_id: UUID, current: UUID | None = None) -> None:
    if owner_id not in (scope.user_id, current) and not (scope.is_oversight or scope.is_manager):
        raise _forbidden("Only a Sales Manager, Sales Head or Administrator can assign records to others.")
    if scope.is_manager and owner_id not in scope.team_user_ids | {scope.user_id, current}:
        raise _forbidden("Sales Managers can only assign records within their team.")
    await require_active_user(db, owner_id)


# --- Leads --------------------------------------------------------------


async def get_scoped_lead(db: AsyncSession, scope: Scope, lead_id: UUID) -> Lead:
    obj = (await db.execute(select(Lead).where(Lead.id == lead_id, *lead_scope_conditions(scope)))).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lead not found")
    return obj


async def _load_lead(db: AsyncSession, user: User, lead_id: UUID) -> Lead:
    return await get_scoped_lead(db, await build_scope(db, user), lead_id)


attachment_svc.register_target("lead", attachment_svc.AttachmentTarget(load=_load_lead))


async def _lead_reads(db: AsyncSession, leads: list[Lead]) -> list[LeadRead]:
    names = await user_names(db, [lead.owner_id for lead in leads])
    ids = [lead.id for lead in leads]
    opps = dict(
        (await db.execute(select(Opportunity.lead_id, Opportunity.id).where(Opportunity.lead_id.in_(ids)))).tuples().all()
    ) if ids else {}
    out = []
    for lead in leads:
        read = LeadRead.model_validate(lead)
        read.owner_name = names.get(lead.owner_id, "")
        read.converted_opportunity_id = opps.get(lead.id)
        out.append(read)
    return out


@router.get("/leads/summary")
async def lead_summary(scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> dict[str, int]:
    """Count per status within the caller's scope (list tabs and KPI tiles)."""
    rows = await db.execute(
        select(Lead.status, func.count()).where(*lead_scope_conditions(scope)).group_by(Lead.status)
    )
    return dict(rows.tuples().all())


@router.get("/leads", response_model=Page[LeadRead])
async def list_leads(
    search: str | None = Query(default=None, description="Matches name, company or email."),
    status_: str | None = Query(default=None, alias="status", description="A LeadStatus, or 'open'."),
    source_id: UUID | None = Query(default=None),
    owner_id: UUID | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = lead_scope_conditions(scope)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(Lead.name.ilike(pattern), Lead.company.ilike(pattern), Lead.email.ilike(pattern)))
    if status_ == "open":
        conditions.append(Lead.status.in_(_OPEN_LEAD))
    elif status_:
        try:
            conditions.append(Lead.status == LeadStatus(status_).value)
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown lead status.") from exc
    if source_id:
        conditions.append(Lead.source_id == source_id)
    if owner_id:
        conditions.append(Lead.owner_id == owner_id)
    total = (await db.execute(select(func.count()).select_from(Lead).where(*conditions))).scalar_one()
    rows = (
        await db.execute(
            select(Lead).where(*conditions).order_by(Lead.created_at.desc()).offset(pagination.skip).limit(pagination.limit)
        )
    ).scalars().all()
    return Page(items=await _lead_reads(db, list(rows)), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/leads/{lead_id}", response_model=LeadRead)
async def get_lead(lead_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _lead_reads(db, [await get_scoped_lead(db, scope, lead_id)]))[0]


@router.post("/leads", response_model=LeadRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_lead(payload: LeadCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    if payload.status == LeadStatus.CONVERTED:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Use Convert to convert a lead.")
    owner_id = payload.owner_id or scope.user_id
    await _check_owner(db, scope, owner_id)
    require_lookup(await load_config(db), payload.source_id, LookupCategory.LEAD_SOURCE, "lead source")
    now = datetime.now(UTC)
    obj = Lead(
        id=uuid4(), **payload.model_dump(exclude={"owner_id", "status"}), owner_id=owner_id,
        status=payload.status.value, created_by=scope.user_id, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await record_audit(db, user_id=scope.user_id, action="lead.create", entity_type="lead", entity_id=obj.id)
    await notify_svc.notify(
        db, recipient_id=owner_id, actor_id=scope.user_id, type="lead_assigned",
        title=f"Lead {obj.name} ({obj.company}) was assigned to you", link=f"/leads/{obj.id}",
        entity_type="lead", entity_id=obj.id,
    )
    return (await _lead_reads(db, [obj]))[0]


@router.patch("/leads/{lead_id}", response_model=LeadRead)
async def update_lead(
    lead_id: UUID, payload: LeadUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    obj = await get_scoped_lead(db, scope, lead_id)
    if not scope.can_manage_owner(obj.owner_id):
        raise _forbidden()
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "company", "owner_id", "status"):
        if changes.get(required) is None:
            changes.pop(required, None)
    if "status" in changes:
        new_status = changes["status"].value
        if LeadStatus.CONVERTED.value in (new_status, obj.status) and new_status != obj.status:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                {"code": "LEAD_CONVERTED", "message": "Conversion happens only through Convert and cannot be undone."},
            )
        changes["status"] = new_status
    if "source_id" in changes:
        require_lookup(await load_config(db), changes["source_id"], LookupCategory.LEAD_SOURCE, "lead source", allow=obj.source_id)
    reassigned = "owner_id" in changes and changes["owner_id"] != obj.owner_id
    if reassigned:
        await _check_owner(db, scope, changes["owner_id"], obj.owner_id)
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="lead.update", entity_type="lead", entity_id=obj.id,
        details={"fields": sorted(changes)},
    )
    if reassigned:
        await notify_svc.notify(
            db, recipient_id=obj.owner_id, actor_id=scope.user_id, type="lead_assigned",
            title=f"Lead {obj.name} ({obj.company}) was assigned to you", link=f"/leads/{obj.id}",
            entity_type="lead", entity_id=obj.id,
        )
    return (await _lead_reads(db, [obj]))[0]


@router.post("/leads/{lead_id}/convert", response_model=LeadConvertResult)
async def convert_lead(
    lead_id: UUID, payload: LeadConvert, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Qualified lead -> account (new or existing) + optional contact. The
    opportunity, if any, is created afterwards with lead_id set."""
    lead = await get_scoped_lead(db, scope, lead_id)
    if not scope.can_manage_owner(lead.owner_id):
        raise _forbidden()
    if lead.status != LeadStatus.QUALIFIED.value:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            {"code": "LEAD_NOT_QUALIFIED", "message": "Qualify the lead before converting it."},
        )
    now = datetime.now(UTC)
    if payload.account_id:
        account = await db.get(Account, payload.account_id)
        if account is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown account.")
    else:
        if not (payload.industry and payload.geography):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Industry and geography are required for a new account.")
        account = Account(
            id=uuid4(), name=lead.company, industry=payload.industry, geography=payload.geography,
            owner_id=lead.owner_id, email=lead.email, phone=lead.phone, city=None,
            remarks=f"Created from lead {lead.name}", created_at=now, updated_at=now,
        )
        db.add(account)
        await db.flush()
    contact = None
    if payload.create_contact:
        contact = Contact(
            id=uuid4(), account_id=account.id, name=lead.name, designation=lead.designation, email=lead.email,
            phone=lead.phone, remarks="Converted from lead", created_at=now, updated_at=now,
        )
        db.add(contact)
        await db.flush()
    lead.status = LeadStatus.CONVERTED.value
    lead.converted_at = now
    lead.converted_account_id = account.id
    lead.converted_contact_id = contact.id if contact else None
    lead.updated_at = now
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="lead.convert", entity_type="lead", entity_id=lead.id,
        details={"account_id": str(account.id), "contact_id": str(contact.id) if contact else None},
    )
    await notify_svc.notify(
        db, recipient_id=lead.owner_id, actor_id=scope.user_id, type="lead_converted",
        title=f"Lead {lead.name} ({lead.company}) was converted", link=f"/leads/{lead.id}",
        entity_type="lead", entity_id=lead.id,
    )
    return LeadConvertResult(
        lead=(await _lead_reads(db, [lead]))[0], account_id=account.id, contact_id=contact.id if contact else None
    )


@router.delete("/leads/{lead_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_lead(lead_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await get_scoped_lead(db, scope, lead_id)
    if obj.status == LeadStatus.CONVERTED.value:
        raise HTTPException(status.HTTP_409_CONFLICT, "Converted leads are kept for their history.")
    await record_audit(db, user_id=scope.user_id, action="lead.delete", entity_type="lead", entity_id=obj.id)
    await attachment_svc.delete_for_entity(db, "lead", obj.id)
    await db.delete(obj)
    await db.flush()


# --- Sales interests ----------------------------------------------------


async def get_scoped_interest(db: AsyncSession, scope: Scope, interest_id: UUID) -> SalesInterest:
    obj = (
        await db.execute(select(SalesInterest).where(SalesInterest.id == interest_id, *interest_scope_conditions(scope)))
    ).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Sales interest not found")
    return obj


async def _load_interest(db: AsyncSession, user: User, interest_id: UUID) -> SalesInterest:
    return await get_scoped_interest(db, await build_scope(db, user), interest_id)


attachment_svc.register_target("interest", attachment_svc.AttachmentTarget(load=_load_interest))


async def _interest_reads(db: AsyncSession, interests: list[SalesInterest]) -> list[InterestRead]:
    ids = [i.id for i in interests]
    owners = await user_names(db, [i.owner_id for i in interests])
    accounts = await account_names(db, [i.account_id for i in interests])
    links: dict[UUID, list[UUID]] = {i: [] for i in ids}
    if ids:
        for interest_id, opp_id in (
            await db.execute(
                select(Opportunity.sales_interest_id, Opportunity.id)
                .where(Opportunity.sales_interest_id.in_(ids))
                .order_by(Opportunity.code)
            )
        ).tuples():
            links[interest_id].append(opp_id)
    out = []
    for i in interests:
        read = InterestRead.model_validate(i)
        read.owner_name = owners.get(i.owner_id, "")
        read.account_name = accounts.get(i.account_id, "")
        read.opportunity_ids = links.get(i.id, [])
        out.append(read)
    return out


@router.get("/interests/summary")
async def interest_summary(scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> dict[str, int]:
    rows = await db.execute(
        select(SalesInterest.status, func.count()).where(*interest_scope_conditions(scope)).group_by(SalesInterest.status)
    )
    return dict(rows.tuples().all())


@router.get("/interests", response_model=Page[InterestRead])
async def list_interests(
    search: str | None = Query(default=None, description="Matches title or account name."),
    status_: str | None = Query(default=None, alias="status", description="An InterestStatus, or 'live'."),
    owner_id: UUID | None = Query(default=None),
    account_id: UUID | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = interest_scope_conditions(scope)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(
            or_(
                SalesInterest.title.ilike(pattern),
                SalesInterest.account_id.in_(select(Account.id).where(Account.name.ilike(pattern))),
            )
        )
    if status_ == "live":
        conditions.append(SalesInterest.status.in_(_LIVE_INTEREST))
    elif status_:
        try:
            conditions.append(SalesInterest.status == InterestStatus(status_).value)
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown interest status.") from exc
    if owner_id:
        conditions.append(SalesInterest.owner_id == owner_id)
    if account_id:
        conditions.append(SalesInterest.account_id == account_id)
    total = (await db.execute(select(func.count()).select_from(SalesInterest).where(*conditions))).scalar_one()
    rows = (
        await db.execute(
            select(SalesInterest)
            .where(*conditions)
            .order_by(SalesInterest.created_at.desc())
            .offset(pagination.skip)
            .limit(pagination.limit)
        )
    ).scalars().all()
    return Page(items=await _interest_reads(db, list(rows)), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/interests/{interest_id}", response_model=InterestRead)
async def get_interest(interest_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return (await _interest_reads(db, [await get_scoped_interest(db, scope, interest_id)]))[0]


@router.get("/interests/{interest_id}/history", response_model=list[InterestHistoryRead])
async def interest_history(interest_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await get_scoped_interest(db, scope, interest_id)
    rows = list(
        (
            await db.execute(
                select(SalesInterestHistory)
                .where(SalesInterestHistory.interest_id == interest_id)
                .order_by(SalesInterestHistory.created_at)
            )
        ).scalars()
    )
    names = await user_names(db, [r.created_by for r in rows])
    out = []
    for r in rows:
        read = InterestHistoryRead.model_validate(r)
        read.created_by_name = names.get(r.created_by, "") if r.created_by else ""
        out.append(read)
    return out


@router.post("/interests", response_model=InterestRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_interest(payload: InterestCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    if await db.get(Account, payload.account_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown account.")
    owner_id = payload.owner_id or scope.user_id
    await _check_owner(db, scope, owner_id)
    now = datetime.now(UTC)
    obj = SalesInterest(
        id=uuid4(), **payload.model_dump(exclude={"owner_id", "status"}), owner_id=owner_id,
        status=payload.status.value, created_by=scope.user_id, created_at=now, updated_at=now,
    )
    db.add(obj)
    await db.flush()
    await add_interest_history(db, obj.id, "Sales interest created", scope.user_id)
    await record_audit(db, user_id=scope.user_id, action="interest.create", entity_type="interest", entity_id=obj.id)
    return (await _interest_reads(db, [obj]))[0]


@router.patch("/interests/{interest_id}", response_model=InterestRead)
async def update_interest(
    interest_id: UUID, payload: InterestUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    obj = await get_scoped_interest(db, scope, interest_id)
    if not scope.can_manage_owner(obj.owner_id):
        raise _forbidden()
    changes = payload.model_dump(exclude_unset=True)
    for required in ("title", "account_id", "owner_id", "status"):
        if changes.get(required) is None:
            changes.pop(required, None)
    if "account_id" in changes and changes["account_id"] != obj.account_id:
        if await db.get(Account, changes["account_id"]) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown account.")
        if await db.scalar(select(func.count()).select_from(Opportunity).where(Opportunity.sales_interest_id == obj.id)):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unlink its opportunities before changing the account.")
    if "owner_id" in changes and changes["owner_id"] != obj.owner_id:
        await _check_owner(db, scope, changes["owner_id"], obj.owner_id)
    if "status" in changes:
        changes["status"] = changes["status"].value
        if changes["status"] != obj.status:
            await add_interest_history(db, obj.id, f"Status changed from {obj.status} to {changes['status']}", scope.user_id)
    for name, value in changes.items():
        setattr(obj, name, value)
    obj.updated_at = datetime.now(UTC)
    await db.flush()
    await record_audit(
        db, user_id=scope.user_id, action="interest.update", entity_type="interest", entity_id=obj.id,
        details={"fields": sorted(changes)},
    )
    return (await _interest_reads(db, [obj]))[0]


@router.post("/interests/{interest_id}/links", response_model=InterestRead)
async def link_opportunity(
    interest_id: UUID, payload: InterestLink, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    interest = await get_scoped_interest(db, scope, interest_id)
    if not scope.can_manage_owner(interest.owner_id):
        raise _forbidden()
    opp = await get_scoped_opportunity(db, scope, payload.opportunity_id)
    if opp.account_id != interest.account_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The opportunity must belong to the interest's account.")
    if opp.sales_interest_id == interest.id:
        raise HTTPException(status.HTTP_409_CONFLICT, "Already linked.")
    if opp.sales_interest_id is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "The opportunity is already linked to another sales interest.")
    await link_interest(db, interest, opp, scope.user_id, f"Linked to opportunity {opp.code}")
    await record_audit(
        db, user_id=scope.user_id, action="interest.link", entity_type="interest", entity_id=interest.id,
        details={"opportunity_id": str(opp.id)},
    )
    return (await _interest_reads(db, [interest]))[0]


@router.delete("/interests/{interest_id}/links/{opportunity_id}", response_model=InterestRead)
async def unlink_opportunity(
    interest_id: UUID, opportunity_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    interest = await get_scoped_interest(db, scope, interest_id)
    if not scope.can_manage_owner(interest.owner_id):
        raise _forbidden()
    opp = await get_scoped_opportunity(db, scope, opportunity_id)
    if opp.sales_interest_id != interest.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not linked")
    opp.sales_interest_id = None
    interest.updated_at = datetime.now(UTC)
    await add_interest_history(db, interest.id, f"Unlinked opportunity {opp.code}", scope.user_id)
    await record_audit(
        db, user_id=scope.user_id, action="interest.unlink", entity_type="interest", entity_id=interest.id,
        details={"opportunity_id": str(opp.id)},
    )
    return (await _interest_reads(db, [interest]))[0]


@router.delete("/interests/{interest_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_interest(interest_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    obj = await get_scoped_interest(db, scope, interest_id)
    if await db.scalar(select(func.count()).select_from(Opportunity).where(Opportunity.sales_interest_id == obj.id)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Unlink its opportunities first.")
    await record_audit(db, user_id=scope.user_id, action="interest.delete", entity_type="interest", entity_id=obj.id)
    await attachment_svc.delete_for_entity(db, "interest", obj.id)
    await db.delete(obj)
    await db.flush()
