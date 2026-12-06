"""Ownership history of a record, and Bulk Ownership Transfer (services/ownership.py; docs/REQUIREMENTS.md,
"Ownership transfer"). The bulk transfer runs every record through the same `transfer()` as the record's own edit
screen, so the checks, history, audit and effect are identical."""

from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, get_scope, lead_scope_conditions, opportunity_scope_conditions, require_permission
from app.core.db import get_db
from app.models.accounts import Account
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.enums import LeadStatus, OwnedEntity, StageType
from app.schemas.ownership import (
    BulkTransferRequest,
    BulkTransferResult,
    OwnershipPeriodRead,
    TransferCandidate,
    TransferCandidates,
)
from app.services import leads as lead_svc
from app.services import opportunities as opp_svc
from app.services import ownership as svc
from app.services.reference import ConfigSnapshot, load_config, unprocessable, user_names

router = APIRouter(prefix="/ownership", tags=["Ownership"])

_bulk = [Depends(require_permission("ownership.bulk_transfer"))]
# A departing salesperson's open records fit one screen; past this the list is refused rather than cut silently.
_MAX_PER_TYPE = 2000


async def _load(db: AsyncSession, scope: Scope, entity: OwnedEntity, record_id: UUID):
    """The record if the caller may see it; 404 otherwise (accounts are shared reference data)."""
    if entity == OwnedEntity.LEAD:
        return await lead_svc.get_scoped(db, scope, record_id)
    if entity == OwnedEntity.OPPORTUNITY:
        return await opp_svc.get_scoped(db, scope, record_id)
    if not scope.can("account.view"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Not authorized for this action.")
    account = await db.get(Account, record_id)
    if account is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found")
    return account


@router.get("/history/{entity_type}/{record_id}", response_model=list[OwnershipPeriodRead])
async def ownership_history(
    entity_type: OwnedEntity, record_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)
):
    """Who owned the record and when, oldest first; the last row is the current owner (to_date empty)."""
    record = await _load(db, scope, entity_type, record_id)
    periods = await svc.history(db, entity_type, record)
    names = await user_names(db, [x for p in periods for x in (p.owner_id, p.changed_by)])
    return [
        OwnershipPeriodRead(owner_id=p.owner_id, owner_name=names.get(p.owner_id, ""), from_date=p.from_date,
                            to_date=p.to_date, reason=p.reason, changed_by_name=names.get(p.changed_by, ""),
                            recorded_at=p.recorded_at)
        for p in periods
    ]


# --- Bulk Ownership Transfer ------------------------------------------------------------------------


async def _candidates(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, entity: OwnedEntity, records: list
) -> list[TransferCandidate]:
    if len(records) > _MAX_PER_TYPE:
        raise unprocessable(f"More than {_MAX_PER_TYPE} {entity.value}s: transfer them from the list screens with "
                            "filters instead.", "TOO_MANY_RECORDS")
    since = await svc.owner_since_many(db, entity, records)
    accounts = {}
    if entity != OwnedEntity.ACCOUNT:
        ids = {r.account_id for r in records}
        if ids:
            accounts = dict((await db.execute(select(Account.id, Account.name).where(Account.id.in_(ids)))).tuples().all())
    out = []
    for r in records:
        blocked = await svc.blocker(db, cfg, scope, entity, r)
        item = TransferCandidate(entity_type=entity, id=r.id, code=r.code, name=r.name, owner_since=since[r.id],
                                 blocked_code=blocked.code if blocked else None,
                                 blocked_reason=blocked.message if blocked else None)
        if entity == OwnedEntity.ACCOUNT:
            item.status = r.account_status
        else:
            item.account_name = accounts.get(r.account_id, "")
            item.status = cfg.stage(r.sub_stage_id).name
            item.currency = r.currency
            item.value = r.indicative_value if entity == OwnedEntity.LEAD else r.estimated_value
            if entity == OwnedEntity.OPPORTUNITY:
                item.expected_close_date = r.expected_close_date
        out.append(item)
    return out


@router.get("/transfer/candidates", response_model=TransferCandidates, dependencies=_bulk)
async def transfer_candidates(
    from_user_id: UUID = Query(..., description="The person whose records are transferred."),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    """Everything the person owns that can move: all their accounts, and the open leads and opportunities the caller
    can see. Each says why it can't be transferred by the caller, if so. Closed records are only counted."""
    cfg = await load_config(db)
    person = await db.get(User, from_user_id)
    if person is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    accounts = list((await db.execute(
        select(Account).where(Account.owner_id == from_user_id).order_by(Account.name)
    )).scalars())
    lead_base = [Lead.owner_id == from_user_id, *lead_scope_conditions(scope)]
    leads = list((await db.execute(
        select(Lead).where(*lead_base, Lead.status == LeadStatus.OPEN.value).order_by(Lead.name)
    )).scalars())
    open_stages = cfg.stage_ids(StageType.OPEN)
    opp_base = [Opportunity.owner_id == from_user_id, *opportunity_scope_conditions(scope)]
    opps = list((await db.execute(
        select(Opportunity).where(*opp_base, Opportunity.sub_stage_id.in_(open_stages)).order_by(Opportunity.name)
    )).scalars())
    closed_leads = await db.scalar(select(func.count()).select_from(Lead).where(*lead_base, Lead.status != LeadStatus.OPEN.value))
    closed_opps = await db.scalar(
        select(func.count()).select_from(Opportunity).where(*opp_base, Opportunity.sub_stage_id.not_in(open_stages))
    )
    return TransferCandidates(
        from_user_id=person.id, from_user_name=person.full_name, from_user_active=person.is_active,
        accounts=await _candidates(db, cfg, scope, OwnedEntity.ACCOUNT, accounts),
        leads=await _candidates(db, cfg, scope, OwnedEntity.LEAD, leads),
        opportunities=await _candidates(db, cfg, scope, OwnedEntity.OPPORTUNITY, opps),
        closed_leads=closed_leads or 0, closed_opportunities=closed_opps or 0,
    )


@router.post("/transfer", response_model=BulkTransferResult, dependencies=_bulk)
async def bulk_transfer(payload: BulkTransferRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Transfers the listed records, each to its own new owner, in one go: all or nothing. Every record goes through
    the same transfer as its edit screen; if any fails, nothing is saved and the failures are listed
    (422 TRANSFER_BLOCKED, `errors`: entity_type, id, code, name, message)."""
    cfg = await load_config(db)
    if len({(i.entity_type, i.id) for i in payload.items}) != len(payload.items):
        raise unprocessable("A record is listed twice.", "DUPLICATE_RECORD")
    batch = uuid4().hex[:12]
    done: list[svc.Transferred] = []
    errors: list[dict] = []
    for item in payload.items:
        try:
            record = await _load(db, scope, item.entity_type, item.id)
        except HTTPException:
            errors.append({"entity_type": item.entity_type.value, "id": str(item.id), "code": "", "name": "",
                           "message": "Not found, or not visible to you."})
            continue
        try:
            if record.owner_id != payload.from_user_id:
                raise unprocessable("It no longer belongs to the person being transferred from.", "OWNER_CHANGED")
            done.append(await svc.transfer(db, cfg, scope, item.entity_type, record, item.to_user_id,
                                           effective=payload.effective_date, reason=payload.reason, notify=False,
                                           batch=batch))
        except HTTPException as exc:
            detail = exc.detail
            message = detail.get("message", str(detail)) if isinstance(detail, dict) else str(detail)
            errors.append({"entity_type": item.entity_type.value, "id": str(item.id), "code": record.code,
                           "name": record.name, "message": message})
    if errors:
        # get_db rolls back on the error: nothing from this batch is saved.
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            {"code": "TRANSFER_BLOCKED", "message": f"{len(errors)} record(s) can't be transferred; nothing was saved.",
             "errors": errors},
        )
    await svc.notify_bulk(db, scope, done, payload.reason.strip())
    counts = {e: sum(1 for t in done if t.entity == e) for e in OwnedEntity}
    return BulkTransferResult(batch=batch, accounts=counts[OwnedEntity.ACCOUNT], leads=counts[OwnedEntity.LEAD],
                              opportunities=counts[OwnedEntity.OPPORTUNITY])
