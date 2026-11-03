"""Pipeline and bookings figures. Computed in Python over the caller's scoped,
filtered opportunities: period bucketing needs fiscal quarters and currency
conversion, which stay readable here and portable across SQLite/Postgres.

This is a bookings forecast, not revenue recognition: open deals count by
expected close date, Closed Won deals by their actual closure date."""

from collections import defaultdict
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.models.customers import Account
from app.models.opportunity import Opportunity
from app.models.org import OrgUnit
from app.schemas.analytics import BreakdownRow, DealRow, PipelineAnalytics, PipelineSummary, QuarterBucket, StageBucket
from app.schemas.enums import StageType
from app.services.opportunities import OppFilters, dimension_map, scoped_conditions
from app.services.reference import ConfigSnapshot, user_names

# Open deals closing within this many days are flagged as "closing soon".
_ATTENTION_WINDOW_DAYS = 14


async def scoped_opportunities(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: OppFilters) -> list[Opportunity]:
    conditions = await scoped_conditions(db, cfg, scope, f)
    return list((await db.execute(select(Opportunity).where(*conditions))).scalars())


def summarize(cfg: ConfigSnapshot, opps: list[Opportunity]) -> PipelineSummary:
    s = PipelineSummary()
    for o in opps:
        kind = cfg.stage(o.stage_id).stage_type
        value = cfg.to_base(o.value, o.currency)
        if kind == StageType.OPEN.value:
            s.open_value += value
            s.weighted_value += value * o.probability / 100
            s.open_count += 1
        elif kind == StageType.WON.value:
            s.won_value += value
            s.won_count += 1
        else:
            s.lost_value += value
            s.lost_count += 1
    return s


async def pipeline(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: OppFilters, by: str, today: date | None = None
) -> PipelineAnalytics:
    today = today or date.today()
    opps = await scoped_opportunities(db, cfg, scope, f)
    open_opps = [o for o in opps if cfg.stage(o.stage_id).stage_type == StageType.OPEN.value]

    by_stage = []
    for stage in cfg.stages.values():
        if stage.stage_type != StageType.OPEN.value or not stage.is_active:
            continue
        rows = [o for o in open_opps if o.stage_id == stage.id]
        value = sum(cfg.to_base(o.value, o.currency) for o in rows)
        by_stage.append(
            StageBucket(
                stage_id=stage.id, name=stage.name, color=stage.color, count=len(rows), value=value,
                weighted=sum(cfg.to_base(o.value, o.currency) * o.probability / 100 for o in rows),
            )
        )

    quarters: dict[str, dict] = {}
    for o in opps:
        kind = cfg.stage(o.stage_id).stage_type
        if kind == StageType.LOST.value:
            continue
        key, label, sort = cfg.quarter_of(o.closed_date if kind == StageType.WON.value else o.expected_close_date)
        bucket = quarters.setdefault(key, {"key": key, "label": label, "sort": sort, "open": 0.0, "weighted": 0.0, "won": 0.0})
        value = cfg.to_base(o.value, o.currency)
        if kind == StageType.WON.value:
            bucket["won"] += value
        else:
            bucket["open"] += value
            bucket["weighted"] += value * o.probability / 100
    by_quarter = [
        QuarterBucket(**{k: v for k, v in b.items() if k != "sort"})
        for b in sorted(quarters.values(), key=lambda b: b["sort"])
    ]

    accounts = dict(
        (await db.execute(select(Account.id, Account.name).where(Account.id.in_({o.account_id for o in opps})))).tuples().all()
    ) if opps else {}
    owners = await user_names(db, [o.owner_id for o in opps])

    def deal(o: Opportunity, reason: str | None = None) -> DealRow:
        stage = cfg.stage(o.stage_id)
        return DealRow(
            id=o.id, code=o.code, name=o.name, account_name=accounts.get(o.account_id, ""),
            owner_name=owners.get(o.owner_id, ""), stage_name=stage.name, stage_color=stage.color,
            value_base=cfg.to_base(o.value, o.currency), expected_close_date=o.expected_close_date, reason=reason,
        )

    top_open = [deal(o) for o in sorted(open_opps, key=lambda o: -cfg.to_base(o.value, o.currency))[:5]]
    horizon = today + timedelta(days=_ATTENTION_WINDOW_DAYS)
    attention = []
    for o in open_opps:
        if o.expected_close_date is None:
            attention.append((2, o, "no_close_date"))
        elif o.expected_close_date < today:
            attention.append((0, o, "overdue"))
        elif o.expected_close_date <= horizon:
            attention.append((1, o, "closing_soon"))
    attention.sort(key=lambda t: (t[0], -cfg.to_base(t[1].value, t[1].currency)))

    return PipelineAnalytics(
        summary=summarize(cfg, opps),
        by_stage=by_stage,
        by_quarter=by_quarter,
        breakdown=await breakdown(db, cfg, opps, by),
        top_open=top_open,
        attention=[deal(o, reason) for _, o, reason in attention[:8]],
    )


async def breakdown(db: AsyncSession, cfg: ConfigSnapshot, opps: list[Opportunity], by: str) -> list[BreakdownRow]:
    """Open pipeline and won bookings grouped by a dimension id, 'owner' or 'unit'."""
    rows: dict[str, dict] = defaultdict(lambda: {"open": 0.0, "weighted": 0.0, "won": 0.0, "count": 0})
    if by == "owner":
        keys = {o.id: str(o.owner_id) for o in opps}
        names = {str(k): v for k, v in (await user_names(db, [o.owner_id for o in opps])).items()}
    elif by == "unit":
        keys = {o.id: str(o.org_unit_id) for o in opps}
        names = {
            str(k): v
            for k, v in (await db.execute(select(OrgUnit.id, OrgUnit.name))).tuples().all()
        }
    else:
        try:
            dim_id = UUID(by)
        except ValueError:
            return []
        dims = await dimension_map(db, [o.id for o in opps])
        keys = {o.id: str(dims[o.id].get(dim_id) or "none") for o in opps}
        names = {str(v.id): v.label for v in cfg.values.values() if v.dimension_id == dim_id}
        names["none"] = "Not set"
    for o in opps:
        kind = cfg.stage(o.stage_id).stage_type
        if kind == StageType.LOST.value:
            continue
        row = rows[keys[o.id]]
        value = cfg.to_base(o.value, o.currency)
        if kind == StageType.WON.value:
            row["won"] += value
        else:
            row["open"] += value
            row["weighted"] += value * o.probability / 100
            row["count"] += 1
    result = [BreakdownRow(key=k, label=names.get(k, "Unknown"), **v) for k, v in rows.items()]
    return sorted(result, key=lambda r: -(r.open + r.won))
