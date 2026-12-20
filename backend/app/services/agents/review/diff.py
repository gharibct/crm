"""What changed in a manager's team pipeline since last week. No model here (docs/AI_AGENTS.md 7.1, step 5)."""

from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agents import AgentDealReview, PipelineSnapshot
from app.models.opportunity import Opportunity, OpportunityHistory
from app.schemas.enums import ReviewRisk, StageType
from app.services.accounts import open_opportunity_conditions
from app.services.assistant.answer import money
from app.services.reference import ConfigSnapshot, user_names

WEEK = timedelta(days=7)
# A "Run now" in the middle of the week must not become the week's baseline.
MIN_AGE = timedelta(days=6)
TOP = 5  # deals named per group


def show_date(d: date) -> str:
    return f"{d.day} {d:%b %Y}"


@dataclass
class Change:
    code: str
    name: str
    owner: str
    value_usd: float
    note: str = ""

    def read(self) -> dict[str, str]:
        out = {"code": self.code, "name": self.name, "owner": self.owner, "value": money(self.value_usd)}
        return {**out, "note": self.note} if self.note else out


@dataclass
class Diff:
    since: date
    until: date
    compared: bool  # with a snapshot; without one only the stage history of the last 7 days is known
    open_count: int = 0
    open_value: float = 0
    groups: dict[str, list[Change]] = field(default_factory=dict)
    high_risk: list[Change] = field(default_factory=list)
    reviewed: int = 0

    def total(self, key: str) -> float:
        return sum(c.value_usd for c in self.groups.get(key, []))

    def inputs(self) -> dict[str, Any]:
        """What the commentary is written from: every number it may use, ready to quote."""
        out: dict[str, Any] = {"from": show_date(self.since), "to": show_date(self.until),
                               "open_pipeline": {"deals": self.open_count, "value": money(self.open_value)}}
        for key, rows in self.groups.items():
            out[key] = {"count": len(rows), "value": money(self.total(key)), "largest": [c.read() for c in rows[:TOP]]}
        out["high_risk"] = {"count": len(self.high_risk), "reviewed_deals": self.reviewed,
                            "largest": [c.read() for c in self.high_risk[:TOP]]}
        if not self.compared:
            out["note"] = "First review: moved close dates and value changes are not known yet."
        return out


async def baseline(db: AsyncSession, today: date) -> date | None:
    return await db.scalar(select(func.max(PipelineSnapshot.taken_on)).where(PipelineSnapshot.taken_on <= today - MIN_AGE))


async def team_diff(db: AsyncSession, cfg: ConfigSnapshot, people: Collection[UUID], today: date, run_id: UUID) -> Diff:
    base = await baseline(db, today)
    diff = Diff(since=base or today - WEEK, until=today, compared=base is not None)
    owned = Opportunity.owner_id.in_(people)
    live = {o.id: o for o in (await db.execute(select(Opportunity).where(owned, *open_opportunity_conditions()))).scalars()}
    diff.open_count, diff.open_value = len(live), sum(o.estimated_value_usd for o in live.values())
    groups: dict[str, list[tuple[Opportunity, str]]] = {k: [] for k in ("new", "won", "lost", "stage_moves")}

    # The snapshot is taken early in the day, so that day's own changes belong to this week.
    start = datetime.combine(diff.since, time.min, UTC)
    history = (await db.execute(
        select(OpportunityHistory, Opportunity).join(Opportunity, Opportunity.id == OpportunityHistory.opportunity_id)
        .where(owned, OpportunityHistory.recorded_at >= start).order_by(OpportunityHistory.recorded_at))).tuples().all()
    new: set[UUID] = set()
    closed: set[UUID] = set()
    began: dict[UUID, UUID] = {}  # the stage the week began in, per deal that moved
    for h, o in history:
        kind = cfg.stage(o.sub_stage_id).stage_type
        if h.from_sub_stage_id is None:
            new.add(o.id)
            if o.id in live:
                groups["new"].append((o, ""))
        elif o.id not in new:
            began.setdefault(o.id, h.from_sub_stage_id)
        if h.to_sub_stage_id == o.sub_stage_id and kind != StageType.OPEN.value and o.id not in closed:
            closed.add(o.id)
            groups["won" if kind == StageType.WON.value else "lost"].append((o, cfg.lookup_label(o.loss_reason_id)))
    for opp_id, stage_id in began.items():
        o = live.get(opp_id)
        if o is not None and stage_id != o.sub_stage_id:
            groups["stage_moves"].append((o, f"{cfg.stage(stage_id).name} to {cfg.stage(o.sub_stage_id).name}"))

    if base:
        groups["slipped"], groups["value_changes"] = [], []
        ours = select(Opportunity.id).where(owned)
        for snap in (await db.execute(select(PipelineSnapshot).where(
                PipelineSnapshot.taken_on == base, PipelineSnapshot.opportunity_id.in_(ours)))).scalars():
            o = live.get(snap.opportunity_id)
            if o is None:
                continue
            quarter = cfg.quarter_of(snap.expected_close_date)
            if quarter and o.expected_close_date and o.expected_close_date > quarter.end:
                groups["slipped"].append((o, f"from {show_date(snap.expected_close_date)} to {show_date(o.expected_close_date)}"))
            if snap.value_usd is not None and round(snap.value_usd) != round(o.estimated_value_usd):
                groups["value_changes"].append((o, f"was {money(snap.value_usd)}"))

    reviews = (await db.execute(
        select(AgentDealReview, Opportunity).join(Opportunity, Opportunity.id == AgentDealReview.opportunity_id)
        .where(AgentDealReview.run_id == run_id, owned))).tuples().all()
    diff.reviewed = len(reviews)
    risky = [(o, r.reasons[0]["text"]) for r, o in reviews if r.risk == ReviewRisk.HIGH.value]
    names = await user_names(db, {o.owner_id for rows in [*groups.values(), risky] for o, _ in rows})

    def changes(rows: list[tuple[Opportunity, str]]) -> list[Change]:
        return sorted((Change(o.code, o.name, names.get(o.owner_id, ""), o.estimated_value_usd, note) for o, note in rows),
                      key=lambda c: -c.value_usd)

    diff.groups = {k: changes(v) for k, v in groups.items()}
    diff.high_risk = changes(risky)
    return diff
