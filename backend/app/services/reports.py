"""Standard sales reports, each returned as a generic table (ReportResult) so the
frontend renders them all the same way. Opportunity-based reports use the
caller's scope; amounts are in the base currency. Rows carry `drill`: the
/opportunities filter params that list the deals behind the row."""

from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, activity_scope_conditions, lead_scope_conditions
from app.models.customers import Lead
from app.models.engagement import Activity
from app.models.opportunity import Opportunity, OpportunityStageHistory
from app.models.target import Target
from app.schemas.analytics import ReportColumn, ReportKpi, ReportResult
from app.schemas.enums import LeadStatus, LookupCategory, StageType
from app.services.analytics import scoped_opportunities
from app.services.opportunities import OppFilters, dimension_map
from app.services.reference import ConfigSnapshot, all_units, fy_quarters, user_names
from app.services.targets import achievement, load_opp_facts, scope_label, target_dimensions

REPORTS = {
    "salespeople": "Salesperson performance",
    "targets": "Target attainment",
    "bookings": "Bookings by quarter",
    "winrate": "Win rate by dimension",
    "loss": "Loss analysis",
    "aging": "Pipeline aging",
    "leads": "Lead source conversion",
    "activity": "Activity summary",
}

_STALE_DAYS = 60


def _money(cfg: ConfigSnapshot, value: float) -> str:
    return f"{cfg.settings.base_currency} {value:,.0f}"


def _pct(value: float) -> str:
    return f"{value:.0f}%"


def _cols(*spec: tuple[str, str, str]) -> list[ReportColumn]:
    return [ReportColumn(key=k, label=label, kind=kind) for k, label, kind in spec]


def _dim_options(cfg: ConfigSnapshot) -> list[dict]:
    return [{"value": str(d.id), "label": d.name} for d in cfg.dimensions if d.is_active]


def _pick_dim(cfg: ConfigSnapshot, by: str | None) -> UUID:
    active = [d for d in cfg.dimensions if d.is_active]
    if by:
        try:
            wanted = UUID(by)
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown dimension.") from exc
        if any(d.id == wanted for d in active):
            return wanted
    if not active:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "No active dimensions are configured.")
    return active[0].id


async def run_report(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, report: str, fy_id: UUID | None, by: str | None
) -> ReportResult:
    if report not in REPORTS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown report")
    fy = cfg.fy(fy_id) if fy_id else cfg.current_fy
    if fy is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Configure a financial year first.")
    period = str(fy.id)

    def kind(o: Opportunity) -> str:
        return cfg.stage(o.stage_id).stage_type

    def base(o: Opportunity) -> float:
        return cfg.to_base(o.value, o.currency)

    if report == "salespeople":
        opps = await scoped_opportunities(db, cfg, scope, OppFilters())
        rows: dict[UUID, dict] = defaultdict(lambda: {"open_count": 0, "open": 0.0, "weighted": 0.0, "won": 0.0, "won_n": 0, "lost_n": 0})
        for o in opps:
            r = rows[o.owner_id]
            if kind(o) == StageType.OPEN.value:
                r["open_count"] += 1
                r["open"] += base(o)
                r["weighted"] += base(o) * o.probability / 100
            elif o.closed_date and fy.start_date <= o.closed_date <= fy.end_date:
                if kind(o) == StageType.WON.value:
                    r["won"] += base(o)
                    r["won_n"] += 1
                else:
                    r["lost_n"] += 1
        names = await user_names(db, rows.keys())
        out = []
        for owner_id, r in rows.items():
            closed = r["won_n"] + r["lost_n"]
            out.append({
                "name": names.get(owner_id, "?"), "open_count": r["open_count"], "open": r["open"],
                "weighted": r["weighted"], "won": r["won"], "win_rate": (r["won_n"] / closed * 100) if closed else 0,
                "drill": {"owner_id": str(owner_id), "status": "open"},
            })
        out.sort(key=lambda r: -(r["open"] + r["won"]))
        top = out[0] if out else None
        return ReportResult(
            title=REPORTS[report], description=f"Open pipeline (all periods) and {fy.label} closed deals per owner.",
            kpis=[
                ReportKpi(label="Salespeople with deals", value=str(len(out))),
                ReportKpi(label="Largest pipeline", value=_money(cfg, top["open"]) if top else "—", sub=top["name"] if top else None),
                ReportKpi(label=f"Won {fy.label}", value=_money(cfg, sum(r["won"] for r in out))),
            ],
            columns=_cols(("name", "Salesperson", "text"), ("open_count", "Open deals", "number"), ("open", "Open pipeline", "money"),
                          ("weighted", "Weighted", "money"), ("won", f"Won {fy.label}", "money"), ("win_rate", "Win rate", "pct")),
            rows=out, chart_keys=["open", "won"],
        )

    if report == "targets":
        targets = list((await db.execute(select(Target).where(Target.fy_id == fy.id).order_by(Target.name))).scalars())
        units = await all_units(db)
        facts = await load_opp_facts(db, cfg)
        dims = await target_dimensions(db, [t.id for t in targets])
        people = await user_names(db, [t.salesperson_id for t in targets])
        unit_names = {u.id: u.name for u in units}
        out = []
        for t in targets:
            a = achievement(cfg, units, t, dims[t.id], facts)
            quarters = [t.q1, t.q2, t.q3, t.q4]
            row = {
                "name": t.name, "scope": scope_label(cfg, unit_names, people, t, dims[t.id]), "status": t.status,
                "annual": t.annual, "won": a.won, "pct": a.pct, "open": a.open,
            }
            for i in range(4):
                row[f"q{i + 1}"] = (a.won_by_quarter[i] / quarters[i] * 100) if quarters[i] else 0
            row["drill"] = {"period": period, "status": "won", **_target_drill(t, dims[t.id])}
            out.append(row)
        return ReportResult(
            title=REPORTS[report], description=f"Achievement of every {fy.label} target against Closed Won bookings.",
            kpis=[
                ReportKpi(label="Targets", value=str(len(out)), sub=f"{sum(1 for r in out if r['status'] == 'Published')} published"),
                ReportKpi(label="On track (≥ 60%)", value=str(sum(1 for r in out if r["pct"] >= 60))),
                ReportKpi(label="At risk (< 40%)", value=str(sum(1 for r in out if r["pct"] < 40))),
            ],
            columns=_cols(("name", "Target", "text"), ("scope", "Scope", "text"), ("status", "Status", "text"),
                          ("annual", "Annual", "money"), ("won", "Booked", "money"), ("pct", "Achieved", "pct"),
                          ("q1", "Q1 %", "pct"), ("q2", "Q2 %", "pct"), ("q3", "Q3 %", "pct"), ("q4", "Q4 %", "pct"),
                          ("open", "Open pipeline", "money")),
            rows=out, chart_keys=["annual", "won"],
        )

    if report in ("bookings", "winrate", "loss"):
        opps = await scoped_opportunities(db, cfg, scope, OppFilters(period=period))
        dim_id = None if (report == "loss" and (by in (None, "reason"))) else _pick_dim(cfg, by)
        dim_values = await dimension_map(db, [o.id for o in opps]) if dim_id else {}

        def group(o: Opportunity) -> str:
            if dim_id is None:
                return str(o.loss_reason_id or "none")
            return str(dim_values[o.id].get(dim_id) or "none")

        def label(key: str) -> str:
            if key == "none":
                return "Not set"
            item = cfg.lookups.get(UUID(key)) if dim_id is None else cfg.values.get(UUID(key))
            return item.label if item else "?"

        def drill(key: str, status_: str) -> dict:
            d = {"period": period, "status": status_}
            if dim_id is not None and key != "none":
                d["dim"] = f"{dim_id}:{key}"
            return d

        dim_name = next((d.name for d in cfg.dimensions if d.id == dim_id), "Loss reason")
        options = _dim_options(cfg)

        if report == "bookings":
            won = [o for o in opps if kind(o) == StageType.WON.value]
            quarters = [(p.start, p.end, p.label.split(" ")[0]) for p in fy_quarters(fy)]
            rows = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0])
            for o in won:
                for i, (start, end, _) in enumerate(quarters):
                    if start <= o.closed_date <= end:
                        rows[group(o)][i] += base(o)
            out = [
                {"name": label(k), **{f"q{i + 1}": v[i] for i in range(4)}, "total": sum(v), "drill": drill(k, "won")}
                for k, v in rows.items()
            ]
            out.sort(key=lambda r: -r["total"])
            totals = [sum(r[f"q{i + 1}"] for r in out) for i in range(4)]
            best = max(range(4), key=lambda i: totals[i]) if any(totals) else None
            return ReportResult(
                title=REPORTS[report], description=f"{fy.label} Closed Won bookings by quarter of closure, per {dim_name}.",
                kpis=[
                    ReportKpi(label=f"Bookings {fy.label}", value=_money(cfg, sum(totals))),
                    ReportKpi(label="Best quarter", value=quarters[best][2] if best is not None else "—"),
                    ReportKpi(label=f"Top {dim_name}", value=out[0]["name"] if out else "—"),
                ],
                columns=_cols(("name", dim_name, "text"), *[(f"q{i + 1}", quarters[i][2], "money") for i in range(4)],
                              ("total", "Total", "money")),
                rows=out, chart_keys=["q1", "q2", "q3", "q4"], options=options,
            )

        closed = [o for o in opps if kind(o) != StageType.OPEN.value]
        if report == "winrate":
            rows = defaultdict(lambda: {"won_count": 0, "won": 0.0, "lost_count": 0, "lost": 0.0})
            for o in closed:
                r = rows[group(o)]
                if kind(o) == StageType.WON.value:
                    r["won_count"] += 1
                    r["won"] += base(o)
                else:
                    r["lost_count"] += 1
                    r["lost"] += base(o)
            out = []
            for k, r in rows.items():
                n = r["won_count"] + r["lost_count"]
                out.append({"name": label(k), **r, "win_rate": (r["won_count"] / n * 100) if n else 0, "drill": drill(k, "closed")})
            out.sort(key=lambda r: -r["win_rate"])
            won_n = sum(r["won_count"] for r in out)
            return ReportResult(
                title=REPORTS[report], description=f"Deals closed in {fy.label}, won vs lost, per {dim_name}.",
                kpis=[
                    ReportKpi(label="Closed deals", value=str(len(closed))),
                    ReportKpi(label="Overall win rate", value=_pct(won_n / len(closed) * 100 if closed else 0)),
                    ReportKpi(label="Best win rate", value=out[0]["name"] if out else "—"),
                ],
                columns=_cols(("name", dim_name, "text"), ("won_count", "Won", "number"), ("won", "Won value", "money"),
                              ("lost_count", "Lost", "number"), ("lost", "Lost value", "money"), ("win_rate", "Win rate", "pct")),
                rows=out, chart_keys=["won", "lost"], options=options,
            )

        lost = [o for o in closed if kind(o) == StageType.LOST.value]
        rows = defaultdict(lambda: {"lost_count": 0, "lost": 0.0})
        for o in lost:
            rows[group(o)]["lost_count"] += 1
            rows[group(o)]["lost"] += base(o)
        out = [
            {"name": label(k), **r, "share": (r["lost_count"] / len(lost) * 100) if lost else 0, "drill": drill(k, "lost")}
            for k, r in rows.items()
        ]
        out.sort(key=lambda r: -r["lost_count"])
        return ReportResult(
            title=REPORTS[report], description=f"Deals lost in {fy.label}, by {dim_name.lower()}.",
            kpis=[
                ReportKpi(label="Lost deals", value=str(len(lost))),
                ReportKpi(label="Lost value", value=_money(cfg, sum(base(o) for o in lost))),
                ReportKpi(label=f"Top {dim_name.lower()}", value=out[0]["name"] if out else "—"),
            ],
            columns=_cols(("name", dim_name, "text"), ("lost_count", "Deals", "number"), ("lost", "Value lost", "money"),
                          ("share", "Share of losses", "pct")),
            rows=out, chart_keys=["lost"], options=[{"value": "reason", "label": "Loss reason"}, *options],
        )

    if report == "aging":
        opps = await scoped_opportunities(db, cfg, scope, OppFilters())
        open_opps = [o for o in opps if kind(o) == StageType.OPEN.value]
        ids = [o.id for o in open_opps]
        entered: dict[UUID, date] = {}
        if ids:
            for opp_id, last in (
                await db.execute(
                    select(OpportunityStageHistory.opportunity_id, func.max(OpportunityStageHistory.effective_date))
                    .where(OpportunityStageHistory.opportunity_id.in_(ids))
                    .group_by(OpportunityStageHistory.opportunity_id)
                )
            ).tuples():
                entered[opp_id] = last
        today = date.today()
        rows = defaultdict(list)
        for o in open_opps:
            rows[o.stage_id].append((o, (today - entered.get(o.id, o.created_at.date())).days))
        out = []
        for stage in cfg.stages.values():
            if stage.stage_type != StageType.OPEN.value or stage.id not in rows:
                continue
            items = rows[stage.id]
            days = [d for _, d in items]
            out.append({
                "name": stage.name, "count": len(items), "value": sum(base(o) for o, _ in items),
                "avg": round(sum(days) / len(days)), "max": max(days), "stale": sum(1 for d in days if d > _STALE_DAYS),
                "drill": {"stage_id": str(stage.id)},
            })
        return ReportResult(
            title=REPORTS[report], description="How long open deals have been in their current stage.",
            kpis=[
                ReportKpi(label="Open deals", value=str(len(open_opps))),
                ReportKpi(label=f"Stale (> {_STALE_DAYS} days in stage)", value=str(sum(r["stale"] for r in out))),
                ReportKpi(label="Slowest stage", value=max(out, key=lambda r: r["avg"])["name"] if out else "—"),
            ],
            columns=_cols(("name", "Stage", "text"), ("count", "Deals", "number"), ("value", "Value", "money"),
                          ("avg", "Avg days in stage", "number"), ("max", "Oldest (days)", "number"),
                          ("stale", f"> {_STALE_DAYS} days", "number")),
            rows=out, chart_keys=["avg"],
        )

    if report == "leads":
        leads = list((await db.execute(select(Lead).where(*lead_scope_conditions(scope)))).scalars())
        rows = defaultdict(lambda: {"total": 0, "qualified": 0, "converted": 0})
        for lead in leads:
            r = rows[str(lead.source_id or "none")]
            r["total"] += 1
            if lead.status in (LeadStatus.QUALIFIED.value, LeadStatus.CONVERTED.value):
                r["qualified"] += 1
            if lead.status == LeadStatus.CONVERTED.value:
                r["converted"] += 1
        out = []
        for k, r in rows.items():
            source = cfg.lookups.get(UUID(k)) if k != "none" else None
            out.append({"name": source.label if source else "Not set", **r, "rate": (r["converted"] / r["total"] * 100) if r["total"] else 0})
        out.sort(key=lambda r: -r["total"])
        converted = sum(r["converted"] for r in out)
        return ReportResult(
            title=REPORTS[report], description="Leads per source and how many were qualified and converted.",
            kpis=[
                ReportKpi(label="Leads", value=str(len(leads))),
                ReportKpi(label="Converted", value=str(converted)),
                ReportKpi(label="Conversion rate", value=_pct(converted / len(leads) * 100 if leads else 0)),
            ],
            columns=_cols(("name", "Source", "text"), ("total", "Leads", "number"), ("qualified", "Qualified+", "number"),
                          ("converted", "Converted", "number"), ("rate", "Conversion", "pct")),
            rows=out, chart_keys=["total", "converted"],
        )

    # activity
    since = datetime.now(UTC) - timedelta(days=90)
    acts = list(
        (await db.execute(select(Activity).where(Activity.activity_at >= since, *activity_scope_conditions(scope)))).scalars()
    )
    types = sorted(
        (lv for lv in cfg.lookups.values() if lv.category == LookupCategory.ACTIVITY_TYPE.value and lv.is_active),
        key=lambda lv: lv.sort_order,
    )
    rows = defaultdict(lambda: defaultdict(int))
    for a in acts:
        rows[a.created_by][str(a.type_id)] += 1
    names = await user_names(db, rows.keys())
    out = []
    for user_id, counts in rows.items():
        out.append({"name": names.get(user_id, "?"), **{str(t.id): counts.get(str(t.id), 0) for t in types}, "total": sum(counts.values())})
    out.sort(key=lambda r: -r["total"])
    type_totals = {t.label: sum(1 for a in acts if a.type_id == t.id) for t in types}
    common = max(type_totals, key=type_totals.get) if acts else "—"
    return ReportResult(
        title=REPORTS[report], description="Activities logged in the last 90 days, per person and type.",
        kpis=[
            ReportKpi(label="Activities (90 days)", value=str(len(acts))),
            ReportKpi(label="Most active", value=out[0]["name"] if out else "—", sub=f"{out[0]['total']} activities" if out else None),
            ReportKpi(label="Most common type", value=common),
        ],
        columns=_cols(("name", "Person", "text"), *[(str(t.id), t.label, "number") for t in types], ("total", "Total", "number")),
        rows=out, chart_keys=["total"],
    )


def _target_drill(target: Target, dims: dict[UUID, UUID]) -> dict:
    d: dict = {}
    if target.org_unit_id:
        d["org_unit_id"] = str(target.org_unit_id)
    if target.salesperson_id:
        d["owner_id"] = str(target.salesperson_id)
    if dims:
        d["dim"] = [f"{k}:{v}" for k, v in dims.items()]
    return d
