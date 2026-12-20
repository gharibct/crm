"""What the weekly review knows about each open deal. No model here (docs/AI_AGENTS.md 7.1, steps 1 and 4)."""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.accounts import Account
from app.models.agents import PipelineSnapshot
from app.models.audit import UserActivityLog
from app.models.engagement import Activity, Task
from app.models.opportunity import Opportunity
from app.schemas.enums import MainStatus, StageType, TaskStatus
from app.services import opportunities as opp_svc
from app.services.accounts import open_opportunity_conditions
from app.services.reference import ConfigSnapshot

LAST_ACTIVITIES = 5
NOTES_CHARS = 400
TEXT_CHARS = 600


@dataclass
class Deal:
    """One open deal. `facts()` is what the model sees; its keys and the activity dates are the only valid evidence."""

    id: UUID
    owner_id: UUID
    code: str
    name: str
    account: str
    stage: str
    funnel: str | None
    probability: int
    stage_default_probability: int
    value_usd: float
    expected_close_date: date | None
    close_date_moves: int
    days_in_stage: int
    next_step: str | None
    next_follow_up_date: date | None
    qualification_remarks: str | None
    hold_remarks: str | None
    attention_flags: list[str]
    last_activity_date: date | None = None
    activities: list[dict[str, Any]] = field(default_factory=list)
    open_tasks: list[dict[str, Any]] = field(default_factory=list)
    stages: dict[str, UUID] = field(default_factory=dict)  # the open stages it may move to

    def facts(self) -> dict[str, Any]:
        hidden = {"id", "owner_id", "stages"}
        out = {k: v.isoformat() if isinstance(v, date) else v for k, v in vars(self).items() if k not in hidden}
        return {**out, "possible_stages": list(self.stages)}


def _cut(text: str | None, size: int) -> str | None:
    text = " ".join((text or "").split())
    return (text[:size] + "…" if len(text) > size else text) or None


async def _close_date_moves(db: AsyncSession, deals: Any) -> dict[UUID, int]:
    """How often the expected close date changed: from the audit trail, or the weekly snapshots when those saw more
    (a date changed together with a stage is not itemised in the audit). Never the sum: both see the same moves."""
    audited: dict[UUID, int] = defaultdict(int)
    for opp_id, details in (await db.execute(select(UserActivityLog.entity_id, UserActivityLog.details).where(
            UserActivityLog.entity_type == "opportunity", UserActivityLog.entity_id.in_(deals)))).tuples():
        change = ((details or {}).get("changes") or {}).get("expected_close_date")
        if isinstance(change, list) and len(change) == 2 and change[0] and change[0] != change[1]:
            audited[opp_id] += 1
    seen: dict[UUID, int] = defaultdict(int)
    last: dict[UUID, date | None] = {}
    for opp_id, close in (await db.execute(
            select(PipelineSnapshot.opportunity_id, PipelineSnapshot.expected_close_date)
            .where(PipelineSnapshot.opportunity_id.in_(deals)).order_by(PipelineSnapshot.taken_on))).tuples():
        if last.get(opp_id) and close != last[opp_id]:
            seen[opp_id] += 1
        last[opp_id] = close
    return {i: max(audited[i], seen[i]) for i in {*audited, *seen}}


async def open_deals(db: AsyncSession, cfg: ConfigSnapshot, owner_id: UUID, today: date) -> list[Deal]:
    mine = [*open_opportunity_conditions(), Opportunity.owner_id == owner_id]
    ids = select(Opportunity.id).where(*mine)
    rows = (await db.execute(select(Opportunity, Account.name).join(Account, Account.id == Opportunity.account_id)
                             .where(*mine).order_by(Opportunity.code))).tuples().all()
    moves = await _close_date_moves(db, ids)
    activities: dict[UUID, list[dict[str, Any]]] = defaultdict(list)
    for opp_id, at, type_id, subject, notes in (await db.execute(
            select(Activity.opportunity_id, Activity.activity_at, Activity.type_id, Activity.subject, Activity.notes)
            .where(Activity.opportunity_id.in_(ids)).order_by(Activity.activity_at.desc()))).tuples():
        if len(activities[opp_id]) < LAST_ACTIVITIES:
            activities[opp_id].append({"date": at.date().isoformat(), "type": cfg.lookup_label(type_id),
                                       "subject": subject, "notes": _cut(notes, NOTES_CHARS)})
    tasks: dict[UUID, list[dict[str, Any]]] = defaultdict(list)
    closed = [TaskStatus.COMPLETED.value, TaskStatus.CANCELLED.value]
    for opp_id, title, due in (await db.execute(
            select(Task.opportunity_id, Task.title, Task.due_date)
            .where(Task.opportunity_id.in_(ids), Task.status.not_in(closed)).order_by(Task.due_date))).tuples():
        if len(tasks[opp_id]) < LAST_ACTIVITIES:
            tasks[opp_id].append({"title": title, "due": due.isoformat(), "overdue": due < today})
    out = []
    for o, account in rows:
        stage, acts = cfg.stage(o.sub_stage_id), activities.get(o.id, [])
        flow = cfg.flow_of(MainStatus.OPPORTUNITY, o.flow_id)
        out.append(Deal(
            id=o.id, owner_id=o.owner_id, code=o.code, name=o.name, account=account, stage=stage.name,
            funnel=stage.funnel_code, probability=o.probability, stage_default_probability=stage.probability,
            value_usd=round(o.estimated_value_usd, 2), expected_close_date=o.expected_close_date,
            close_date_moves=moves.get(o.id, 0), days_in_stage=max((today - o.stage_effective_date).days, 0),
            next_step=_cut(o.next_step, TEXT_CHARS), next_follow_up_date=o.next_follow_up_date,
            qualification_remarks=_cut(o.qualification_remarks, TEXT_CHARS), hold_remarks=_cut(o.hold_remarks, TEXT_CHARS),
            attention_flags=opp_svc.attention_flags(o, today),
            last_activity_date=date.fromisoformat(acts[0]["date"]) if acts else None, activities=acts,
            open_tasks=tasks.get(o.id, []),
            stages={s.name: s.id for s in cfg.flow_stages(MainStatus.OPPORTUNITY, flow)
                    if s.is_active and s.stage_type == StageType.OPEN.value and s.id != o.sub_stage_id}))
    return out


async def snapshot(db: AsyncSession, cfg: ConfigSnapshot, today: date) -> int:
    """Every open deal as it stands today, whoever owns it: next week's comparison. A second run on the same day
    replaces the first."""
    await db.execute(delete(PipelineSnapshot).where(PipelineSnapshot.taken_on == today))
    now = datetime.now(UTC)
    rows = [{"id": uuid4(), "taken_on": today, "opportunity_id": o.id, "owner_id": o.owner_id,
             "sub_stage_id": o.sub_stage_id, "funnel": cfg.stage(o.sub_stage_id).funnel_code,
             "probability": o.probability, "value_usd": o.estimated_value_usd,
             "expected_close_date": o.expected_close_date, "created_at": now, "updated_at": now}
            for o in (await db.execute(select(Opportunity).where(*open_opportunity_conditions()))).scalars()]
    for start in range(0, len(rows), 500):
        await db.execute(insert(PipelineSnapshot), rows[start:start + 500])
    return len(rows)
