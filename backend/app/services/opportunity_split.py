"""Creating an opportunity out of another one: Split, and the lines still in hunt when an opportunity is Closed Won
(decision 2026-12-02). Closed Won also settles every line: Won, Dropped, or still in hunt (moved to the new record)."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import (
    Opportunity,
    OpportunityContact,
    OpportunityContactRole,
    OpportunityContributor,
    OpportunityLineItem,
)
from app.schemas.enums import LineDisposition, LineStatus, LookupCategory, MainStatus, OriginType, StageType
from app.schemas.opportunity import TransitionRequest
from app.services import opportunities as svc
from app.services import opportunity_delivery as delivery
from app.services import opportunity_lines as lines
from app.services import sales_common as common
from app.services.code_generator import generate_code
from app.services.reference import ConfigSnapshot, require_lookup, unprocessable

M = svc.MODELS

# Everything else of the source is copied to the new opportunity.
_NOT_COPIED = {
    "id", "code", "legacy_code", "name", "provisional_value", "estimated_value", "estimated_value_usd", "origin_opportunity_id",
    "origin_type", "origin_at", "created_by", "updated_by", "created_at", "updated_at",
}


async def spawn_from(
    db: AsyncSession, cfg: ConfigSnapshot, source: Opportunity, *, name: str, move: list[OpportunityLineItem],
    user_id: UUID, now: datetime | None = None, **overrides,
) -> Opportunity:
    """A new opportunity (origin = `source`, type Split: it shares the history recorded before `now`) with the
    source's header, classifications, contributors and contacts. The `move` lines go to it with their revenue rows and
    sale items; both records are renumbered and re-valued. `overrides` replace copied columns (e.g. sub_stage_id).
    Revenue (decisions 2026-12-02 / 12-03): the new record gets a system revenue row when no revenue row moved with
    its lines; then both records' revenue is reconciled to their values."""
    now = now or datetime.now(UTC)
    copied = {c.name: getattr(source, c.name) for c in Opportunity.__table__.columns if c.name not in _NOT_COPIED}
    copied.update(overrides)
    new = Opportunity(
        id=uuid4(), code=await generate_code(db, "OPPORTUNITY"), name=name.strip(), **copied,
        provisional_value=None, estimated_value=0, estimated_value_usd=0, origin_opportunity_id=source.id,
        origin_type=OriginType.SPLIT.value, origin_at=now, created_by=user_id, updated_by=user_id,
        created_at=now, updated_at=now,
    )
    db.add(new)
    await db.flush()
    await common.replace_classifications(db, M, new.id, (await common.classification_map(db, M, [source.id]))[source.id])
    for c in (await db.execute(select(OpportunityContributor).where(OpportunityContributor.opportunity_id == source.id))).scalars():
        db.add(OpportunityContributor(id=uuid4(), opportunity_id=new.id, user_id=c.user_id, role_id=c.role_id))
    for link in (await db.execute(select(OpportunityContact).where(OpportunityContact.opportunity_id == source.id))).scalars():
        copy = OpportunityContact(id=uuid4(), opportunity_id=new.id, contact_id=link.contact_id)
        db.add(copy)
        await db.flush()
        for role in (await db.execute(select(OpportunityContactRole).where(OpportunityContactRole.opportunity_contact_id == link.id))).scalars():
            db.add(OpportunityContactRole(id=uuid4(), opportunity_contact_id=copy.id, role_id=role.role_id))
    for n, item in enumerate(move, start=1):
        item.opportunity_id = new.id
        item.line_number = 10_000 + n  # renumbered below
    await db.flush()
    await delivery.move_with_lines(db, [i.id for i in move], new.id)
    await lines.renumber(db, new.id)
    await lines.renumber(db, source.id)
    await svc.recompute_value(db, new)
    await svc.recompute_value(db, source)
    source.updated_by, source.updated_at = user_id, now
    await db.flush()
    await delivery.add_system_revenue(db, cfg, new)
    await delivery.reconcile_revenue(db, cfg, new)
    await delivery.reconcile_revenue(db, cfg, source)
    return new


def _invalid(message: str):
    return unprocessable(message, "LINE_DISPOSITION_INVALID")


async def settle_lines_on_won(
    db: AsyncSession, cfg: ConfigSnapshot, scope, opp: Opportunity, payload: TransitionRequest
) -> tuple[Opportunity | None, dict]:
    """Closed Won with several lines: each active line is Won (stays and is booked), Dropped (kept, not booked) or
    still in hunt (moved to a new open opportunity). Lines not listed are Won. Runs before the transition so the
    booking value (and the Draft order) is that of the Won lines only; any failure rolls the whole request back.
    Returns the new opportunity (if any) and an audit summary."""
    active = [i for i in await lines.line_items(db, opp.id) if i.status == LineStatus.ACTIVE.value]
    by_id = {i.id: i for i in active}
    chosen = {}
    for d in payload.line_dispositions:
        if d.line_id not in by_id:
            raise _invalid("A line in the request is not an active line of this opportunity.")
        if d.line_id in chosen:
            raise _invalid("A line can have only one disposition.")
        chosen[d.line_id] = d

    def of(item: OpportunityLineItem) -> LineDisposition:
        return chosen[item.id].disposition if item.id in chosen else LineDisposition.WON

    won = [i for i in active if of(i) == LineDisposition.WON]
    dropped = [i for i in active if of(i) == LineDisposition.DROPPED]
    hunt = [i for i in active if of(i) == LineDisposition.HUNT]
    if not won:
        raise _invalid("At least one line must be Won. If nothing materialised, close the opportunity as Closed Lost.")
    for item in dropped:
        require_lookup(cfg, chosen[item.id].drop_reason_id, LookupCategory.LOSS_REASON, "drop reason")
        if chosen[item.id].drop_reason_id is None:
            raise _invalid(f"Line {item.line_number} is dropped: select why it did not materialise.")
    if hunt and payload.carry_over is None:
        raise _invalid("Lines still in hunt move to a new opportunity: give it a name.")

    summary = {"won": len(won), "dropped": len(dropped), "hunt": len(hunt)}
    for item in dropped:
        d = chosen[item.id]
        await lines.set_line_status(db, item, LineStatus.DROPPED, reason_id=d.drop_reason_id, remarks=d.remarks)
    if not hunt:
        await svc.recompute_value(db, opp)
        return None, summary

    carry = payload.carry_over
    stage = svc.check_stage_choice(cfg, carry.sub_stage_id or opp.sub_stage_id, open_only=True)
    # The carry-over keeps the source's stage flow (spawn_from copies it), so its stage must be one of that flow.
    flow = cfg.flow_of(MainStatus.OPPORTUNITY, opp.flow_id)
    common.require_in_flow(cfg, stage, flow)
    # Required on every open opportunity (decision 2026-12-02); a legacy source without one: the Closed Won date.
    expected = carry.expected_close_date or opp.expected_close_date or payload.effective_date
    svc.check_stage_requirements(cfg, stage.id, values={
        "bant_need": opp.bant_need, "estimated_value": sum(float(i.line_value) for i in hunt),
        "expected_close_date": expected, "business_category_id": opp.business_category_id,
    }, line_item_count=len(hunt), flow_id=flow)
    now = datetime.now(UTC)
    new = await spawn_from(
        db, cfg, opp, name=carry.name, move=hunt, user_id=scope.user_id, now=now, sub_stage_id=stage.id,
        probability=stage.probability, probability_overridden=False, probability_justification=None,
        stage_effective_date=payload.effective_date, expected_close_date=expected,
    )
    # The new record shares the history before `now`; its own first row says where it went on from.
    db.add(svc.history_row(new, opp.sub_stage_id, payload.effective_date,
                           f"Carried over from {opp.code}: lines still in hunt when it was Closed Won", scope.user_id))
    await db.flush()
    summary["new_opportunity"] = new.code
    return new, summary
