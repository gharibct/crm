"""Ownership transfer and history for accounts, leads and opportunities (docs/REQUIREMENTS.md, "Ownership transfer").

One write path: the record edit screens (PATCH with a new owner) and the Bulk Ownership Transfer screen both call
`transfer()`, so the effect is the same either way: the same checks, the owner change, an ownership period
("from <date> to <date>, X owned this record"), an audit row with the reason and the effective date, and
notifications.

Rules (decisions 2026-12-04):
- Only open records move: closed (Won / Lost) opportunities and converted / disqualified leads keep their owner, so
  credit stays with whoever closed them. Same locks as editing the record.
- The new owner's period starts on a chosen effective date (default today): not in the future, not before the current
  owner's period started. The previous period ends the day before (the same day when both fall on one day).
- On an opportunity, a new owner who is a contributor is removed from the contributors (recorded in the audit).
- Records never transferred have no stored periods: their history is derived on read from the creation date and
  earlier audited owner changes, and stored on the first transfer.
"""

from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.crud.audit import record_audit
from app.models.accounts import Account
from app.models.audit import UserActivityLog
from app.models.lead import Lead
from app.models.opportunity import Opportunity, OpportunityContributor
from app.models.ownership import OwnershipPeriod
from app.models.users import User
from app.schemas.enums import OwnedEntity, StageType
from app.services import accounts as account_svc
from app.services import leads as lead_svc
from app.services import notifications as notify_svc
from app.services import opportunities as opp_svc
from app.services import sales_common as common
from app.services.reference import ConfigSnapshot, require_active_user, unprocessable

Record = Account | Lead | Opportunity
MODELS: dict[OwnedEntity, type] = {
    OwnedEntity.ACCOUNT: Account, OwnedEntity.LEAD: Lead, OwnedEntity.OPPORTUNITY: Opportunity,
}
_LINKS = {OwnedEntity.ACCOUNT: "/accounts", OwnedEntity.LEAD: "/leads", OwnedEntity.OPPORTUNITY: "/opportunities"}


# --- History ---------------------------------------------------------------------------------------


@dataclass
class Period:
    owner_id: UUID
    from_date: date
    to_date: date | None
    reason: str | None = None
    changed_by: UUID | None = None
    recorded_at: datetime | None = None


async def _stored(db: AsyncSession, entity: OwnedEntity, entity_id: UUID) -> list[OwnershipPeriod]:
    rows = await db.execute(
        select(OwnershipPeriod)
        .where(OwnershipPeriod.entity_type == entity.value, OwnershipPeriod.entity_id == entity_id)
        .order_by(OwnershipPeriod.from_date, OwnershipPeriod.recorded_at)
    )
    return list(rows.scalars())


def _uuid(value: Any) -> UUID | None:
    try:
        return UUID(str(value)) if value else None
    except ValueError:
        return None


async def _derived(db: AsyncSession, entity: OwnedEntity, record: Record) -> list[Period]:
    """The history of a record never transferred through this service: from its creation date, rebuilt from the
    owner changes in the audit log (earlier edits), ending with the current owner."""
    rows = await db.execute(
        select(UserActivityLog.created_at, UserActivityLog.user_id, UserActivityLog.details)
        .where(UserActivityLog.entity_type == entity.value, UserActivityLog.entity_id == record.id)
        .order_by(UserActivityLog.created_at)
    )
    changes: list[tuple[date, UUID | None, UUID | None, str | None, UUID | None, datetime]] = []
    for at, actor, details in rows.tuples():
        owner = ((details or {}).get("changes") or {}).get("owner_id")
        if isinstance(owner, list) and len(owner) == 2:
            changes.append((at.date(), _uuid(owner[0]), _uuid(owner[1]), (details or {}).get("owner_change_reason"),
                            actor, at))
    start = record.created_at.date()
    first_owner = (changes[0][1] if changes else None) or record.owner_id
    periods = [Period(owner_id=first_owner, from_date=start, to_date=None, recorded_at=record.created_at)]
    for day, _old, new, reason, actor, at in changes:
        if new is None:
            continue
        _close(periods[-1], day)
        periods.append(Period(owner_id=new, from_date=max(day, periods[-1].from_date), to_date=None, reason=reason,
                              changed_by=actor, recorded_at=at))
    if periods[-1].owner_id != record.owner_id:  # changed outside the audited paths (e.g. an import)
        periods.append(Period(owner_id=record.owner_id, from_date=periods[-1].from_date, to_date=None))
        _close(periods[-2], periods[-1].from_date)
    return periods


def _close(period: Period | OwnershipPeriod, new_from: date) -> None:
    """Ends `period` the day before the next owner starts (the same day when both start on one day)."""
    period.to_date = max(period.from_date, new_from - timedelta(days=1))


async def history(db: AsyncSession, entity: OwnedEntity, record: Record) -> list[Period]:
    stored = await _stored(db, entity, record.id)
    if stored:
        return [Period(p.owner_id, p.from_date, p.to_date, p.reason, p.changed_by, p.recorded_at) for p in stored]
    return await _derived(db, entity, record)


async def current_since(db: AsyncSession, entity: OwnedEntity, record: Record) -> date:
    """The day the current owner's period started: the earliest allowed effective date of a transfer."""
    return (await history(db, entity, record))[-1].from_date


async def owner_since_many(db: AsyncSession, entity: OwnedEntity, records: list[Record]) -> dict[UUID, date]:
    """`current_since` for many records in two queries (the Bulk Ownership Transfer list)."""
    ids = [r.id for r in records]
    out: dict[UUID, date] = {}
    if not ids:
        return out
    rows = await db.execute(
        select(OwnershipPeriod.entity_id, OwnershipPeriod.from_date)
        .where(OwnershipPeriod.entity_type == entity.value, OwnershipPeriod.entity_id.in_(ids),
               OwnershipPeriod.to_date.is_(None))
    )
    out.update(rows.tuples().all())
    rest = {r.id: r for r in records if r.id not in out}
    for r in rest.values():
        out[r.id] = r.created_at.date()
    if rest:
        rows = await db.execute(
            select(UserActivityLog.entity_id, UserActivityLog.created_at, UserActivityLog.details)
            .where(UserActivityLog.entity_type == entity.value, UserActivityLog.entity_id.in_(list(rest)))
        )
        for eid, at, details in rows.tuples():
            owner = ((details or {}).get("changes") or {}).get("owner_id")
            if isinstance(owner, list) and len(owner) == 2 and at.date() > out[eid]:
                out[eid] = at.date()
    return out


async def delete_history(db: AsyncSession, entity: OwnedEntity, entity_id: UUID) -> None:
    """For the record's delete endpoint (periods carry no FK to the record)."""
    await db.execute(
        delete(OwnershipPeriod).where(OwnershipPeriod.entity_type == entity.value, OwnershipPeriod.entity_id == entity_id)
    )


# --- Checks ----------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Blocked:
    code: str
    message: str
    status: int = status.HTTP_422_UNPROCESSABLE_ENTITY


async def blocker(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, entity: OwnedEntity, record: Record) -> Blocked | None:
    """Why the caller may not transfer this record (any new owner), or None. The same rules as editing it."""
    forbidden = status.HTTP_403_FORBIDDEN
    if entity == OwnedEntity.ACCOUNT:
        # Account ownership belongs to the account approvers of its region (decision 2026-12-11).
        if not (await account_svc.load_approvers(db)).may(scope, record.region_id):
            return Blocked("FORBIDDEN", "Only the account approvers of this account's region transfer its ownership.",
                           forbidden)
        if not scope.can("account.edit"):
            return Blocked("FORBIDDEN", "Your role cannot edit accounts.", forbidden)
        return None
    label = entity.value
    if not scope.can(f"{label}.reassign"):
        return Blocked("FORBIDDEN", f"Your role cannot reassign {label}s.", forbidden)
    if not common.can_edit(scope, record, label):
        return Blocked("FORBIDDEN", f"Only the owner or their reporting managers can change this {label}.", forbidden)
    if entity == OwnedEntity.OPPORTUNITY:
        if cfg.stage(record.sub_stage_id).stage_type != StageType.OPEN.value:
            return Blocked("OPPORTUNITY_CLOSED", f"This opportunity is {cfg.stage(record.sub_stage_id).name}: closed "
                           "opportunities keep their owner.")
        reason = await opp_svc.lock_reason(db, cfg, record)
    else:
        reason = await lead_svc.lock_reason(db, record)
    return Blocked(*reason) if reason else None


async def check_effective_date(db: AsyncSession, entity: OwnedEntity, record: Record, effective: date) -> None:
    today = date.today()
    if effective > today:
        raise unprocessable("The transfer date can't be in the future.", "EFFECTIVE_DATE_INVALID")
    since = await current_since(db, entity, record)
    if effective < since:
        raise unprocessable(
            f"The transfer date can't be before {since.strftime('%d %b %Y')}, when the current owner took over.",
            "EFFECTIVE_DATE_INVALID",
        )


def _raise(b: Blocked) -> None:
    if b.status == status.HTTP_403_FORBIDDEN:
        raise HTTPException(b.status, b.message)
    raise unprocessable(b.message, b.code)


# --- Transfer --------------------------------------------------------------------------------------


@dataclass
class Transferred:
    entity: OwnedEntity
    record: Record
    previous_owner: UUID
    audit: dict = field(default_factory=dict)


async def transfer(
    db: AsyncSession,
    cfg: ConfigSnapshot,
    scope: Scope,
    entity: OwnedEntity,
    record: Record,
    new_owner_id: UUID,
    *,
    effective: date | None,
    reason: str | None,
    notify: bool = True,
    batch: str | None = None,
) -> Transferred:
    """Moves `record` to `new_owner_id`. Raises 403 / 422 like the record's edit screen. `notify=False` leaves the
    notifications to the caller (bulk sends one summary per person instead of one per record)."""
    if new_owner_id == record.owner_id:
        raise unprocessable("The record already belongs to that person.", "SAME_OWNER")
    if blocked := await blocker(db, cfg, scope, entity, record):
        _raise(blocked)
    reason = (reason or "").strip()
    if not reason:
        raise unprocessable("Give a reason for changing the owner.", "REASON_REQUIRED")
    await require_active_user(db, new_owner_id)
    effective = effective or date.today()
    await check_effective_date(db, entity, record, effective)

    # Store the derived history before changing it, so earlier owners keep their dates.
    if not await _stored(db, entity, record.id):
        for p in await _derived(db, entity, record):
            db.add(OwnershipPeriod(id=uuid4(), entity_type=entity.value, entity_id=record.id, owner_id=p.owner_id,
                                   from_date=p.from_date, to_date=p.to_date, reason=p.reason, changed_by=p.changed_by,
                                   recorded_at=p.recorded_at or datetime.now(UTC)))
        await db.flush()
    current = (await _stored(db, entity, record.id))[-1]
    _close(current, effective)
    now = datetime.now(UTC)
    db.add(OwnershipPeriod(id=uuid4(), entity_type=entity.value, entity_id=record.id, owner_id=new_owner_id,
                           from_date=effective, reason=reason, changed_by=scope.user_id, recorded_at=now))

    previous = record.owner_id
    changes: dict[str, Any] = {"owner_id": [str(previous), str(new_owner_id)]}
    if entity == OwnedEntity.OPPORTUNITY:
        # The new owner can't also be a contributor (decision 2026-12-04: drop the contributor, don't refuse).
        was_contributor = OpportunityContributor.opportunity_id == record.id, OpportunityContributor.user_id == new_owner_id
        if (await db.execute(select(OpportunityContributor.id).where(*was_contributor))).first():
            await db.execute(delete(OpportunityContributor).where(*was_contributor))
            changes["contributors"] = [f"{new_owner_id} removed: now the owner"]
    record.owner_id = new_owner_id
    if isinstance(record, (Lead, Opportunity)):
        record.updated_by = scope.user_id
    record.updated_at = now
    await db.flush()
    details: dict[str, Any] = {"changes": changes, "owner_change_reason": reason, "effective_date": effective.isoformat()}
    if batch:
        details["bulk_transfer"] = batch
    await record_audit(db, user_id=scope.user_id, action=f"{entity.value}.update", entity_type=entity.value,
                       entity_id=record.id, details=details)
    if notify:
        await _notify_one(db, scope, entity, record, previous, reason)
    return Transferred(entity, record, previous, details)


async def _notify_one(db: AsyncSession, scope: Scope, entity: OwnedEntity, record: Record, previous: UUID,
                      reason: str) -> None:
    link = f"{_LINKS[entity]}/{record.id}"
    await notify_svc.notify(
        db, recipient_id=record.owner_id, actor_id=scope.user_id, type=f"{entity.value}_assigned",
        title=f"{record.code} was assigned to you", body=record.name, link=link, entity_type=entity.value,
        entity_id=record.id,
    )
    await notify_svc.notify(
        db, recipient_id=previous, actor_id=scope.user_id, type=f"{entity.value}_reassigned",
        title=f"{record.code} was reassigned", body=f"{record.name}: {reason}", link=link, entity_type=entity.value,
        entity_id=record.id,
    )


async def notify_bulk(db: AsyncSession, scope: Scope, done: list[Transferred], reason: str) -> None:
    """One notification per new owner and one for each previous owner, instead of one per record."""
    names = dict((await db.execute(select(User.id, User.full_name))).tuples().all())
    by_new: dict[UUID, list[Transferred]] = {}
    by_old: dict[UUID, list[Transferred]] = {}
    for t in done:
        by_new.setdefault(t.record.owner_id, []).append(t)
        by_old.setdefault(t.previous_owner, []).append(t)

    def body(items: list[Transferred]) -> str:
        counts = {e: sum(1 for t in items if t.entity == e) for e in OwnedEntity}
        parts = [f"{n} {e.value}{'' if n == 1 else 's'}" for e, n in counts.items() if n]
        return f"{', '.join(parts)}. Reason: {reason}"

    for uid, items in by_new.items():
        await notify_svc.notify(db, recipient_id=uid, actor_id=scope.user_id, type="ownership_transferred_in",
                                title=f"{len(items)} record{'s' if len(items) != 1 else ''} transferred to you",
                                body=body(items))
    for uid, items in by_old.items():
        await notify_svc.notify(db, recipient_id=uid, actor_id=scope.user_id, type="ownership_transferred_out",
                                title=f"{len(items)} of your records were transferred",
                                body=f"To {', '.join(sorted({names.get(t.record.owner_id, '') for t in items}))}: "
                                     f"{body(items)}")

