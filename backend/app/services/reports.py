"""The predefined CRM V1 report catalogue. Every report reuses services/analytics.py
(pipeline, forecast, bookings, applicable targets) so reports and dashboards agree.
Rows may carry `_link` (the CRM record) and `_drill` (an opportunity-list query)."""

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, activity_scope_conditions, order_scope_conditions
from app.models.accounts import Account
from app.models.engagement import Activity, Task
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.order import CustomerOrder
from app.models.target import Target
from app.schemas.analytics import Kpi, ReportColumn, ReportInfo, ReportResult
from app.schemas.enums import LeadStatus, Measure, OpportunityState, StageType
from app.services import analytics as an
from app.services import leads as lead_svc
from app.services import opportunities as opp_svc
from app.services import opportunity_lines as opp_lines
from app.services import sales_common as common
from app.services import targets as target_svc
from app.services.engagement import OPEN_TASK, task_filter_conditions
from app.services.access import manager_names
from app.services.reference import REPORTING_CURRENCY, ConfigSnapshot, unprocessable, user_names

# Hard cap on rows a report returns / exports (filters narrow it down).
MAX_ROWS = 5000

CATALOGUE: list[ReportInfo] = [
    ReportInfo(id="lead-register", group="Sales Management", title="Lead Register",
               description="Every lead with owner, reporting manager, stage, status and indicative value.", params=["lead_status"]),
    ReportInfo(id="opportunity-register", group="Sales Management", title="Opportunity Register",
               description="Every opportunity with owner, reporting manager, stage, value and expected close.", params=["state"]),
    ReportInfo(id="open-pipeline", group="Pipeline & Forecast", title="Open Opportunity Pipeline",
               description="Open, active Opportunities with stage, value, probability and weighted value."),
    ReportInfo(id="sales-funnel", group="Pipeline & Forecast", title="Sales Funnel Report",
               description="Opportunity count, value and weighted value by stage and funnel classification."),
    ReportInfo(id="pipeline-ageing", group="Pipeline & Forecast", title="Pipeline Ageing Report",
               description="Open Opportunities grouped by days in their current stage."),
    ReportInfo(id="quarterly-forecast", group="Pipeline & Forecast", title="Quarterly Sales Forecast",
               description="Open revenue by quarter of its revenue date: opportunity count, gross and weighted value."),
    ReportInfo(id="closed-won", group="Performance", title="Closed Won Bookings",
               description="Won Opportunities booked in the period, each tagged L0 or L0-X (Sales: L0-X = Closed "
                           "Won – Extension deals; Revenue: per the L0-X setting)."),
    ReportInfo(id="closed-lost", group="Performance", title="Closed Lost Analysis",
               description="Lost Opportunities with value, loss reason, owner and reporting manager."),
    ReportInfo(id="target-achievement", group="Targets", title="Sales Target vs Achievement",
               description="Each target with its achievement, variance and achievement % (targets are never summed)."),
    ReportInfo(id="salesperson-performance", group="Performance", title="Salesperson Performance",
               description="Bookings, salesperson targets, achievement % and won / lost counts per salesperson."),
    ReportInfo(id="manager-performance", group="Performance", title="Reporting Branch Performance",
               description="Bookings, rolled-up salesperson targets and won / lost counts per reporting branch."),
    ReportInfo(id="geo-performance", group="Performance", title="Geography / Region Performance",
               description="Bookings and the applicable geography / region targets."),
    ReportInfo(id="classification-performance", group="Performance", title="Sales Classification Performance",
               description="Bookings and applicable targets per value of a classification (SBU, Practice, ...).", params=["classification_id"]),
    ReportInfo(id="activities", group="Activities & Tasks", title="Sales Activities Report",
               description="Activities by type, purpose, owner and date in the period."),
    ReportInfo(id="task-status", group="Activities & Tasks", title="Task Status Report",
               description="Tasks by owner, status, due date and overdue status."),
    ReportInfo(id="order-register", group="Customer Orders", title="Customer Order Register Report",
               description="Order details, status, value, account and linked Opportunity."),
]
_BY_ID = {r.id: r for r in CATALOGUE}


def _cols(*spec: tuple[str, str, str]) -> list[ReportColumn]:
    return [ReportColumn(key=k, label=label, kind=kind) for k, label, kind in spec]


async def _account_names(db: AsyncSession, ids) -> dict[UUID, str]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    return dict((await db.execute(select(Account.id, Account.name).where(Account.id.in_(wanted)))).tuples().all())


async def _opportunity_rows(db, cfg, rows: list[an.Row], *extra_cols) -> list[dict]:
    names = await user_names(db, [r.si.owner_id for r in rows])
    managers = await manager_names(db, {r.si.owner_id for r in rows})
    accounts = await _account_names(db, [r.si.account_id for r in rows])
    out = []
    for r in rows:
        row = {
            "code": r.si.code, "name": r.si.name, "account": accounts.get(r.si.account_id, ""),
            "legacy_code": r.si.legacy_code or "",  # not a screen column: the downloads add it
            "owner": names.get(r.si.owner_id, ""), "manager": managers.get(r.si.owner_id, ""),
            "sub_stage": r.stage_name, "funnel": r.funnel or "",
            "value": r.value, "probability": r.si.probability, "weighted": r.weighted,
            "expected_close": r.si.expected_close_date, "actual_close": r.si.actual_close_date,
            "days": r.days, "ageing": common.ageing_bucket(r.days).value,
            "loss_reason": cfg.lookup_label(r.si.loss_reason_id),
            "_link": f"/opportunities/{r.si.id}",
        }
        out.append(row)
    return out


async def _lead_rows(db, cfg: ConfigSnapshot, scope: Scope, f: an.DashFilters, lead_status: LeadStatus | None) -> list[dict]:
    """The Lead Register: the dashboard's owner / manager / geography / region / classification filters, plus the
    lead status. Sorted by code."""
    filters = lead_svc.LeadFilters(
        status=lead_status, owner_id=f.owner_id, manager_id=f.manager_id, geography_id=f.geography_id,
        region_id=f.region_id, classifications=dict(f.classifications),
    )
    leads = list((await db.execute(
        select(Lead).where(*lead_svc.scoped_conditions(scope, filters)).order_by(Lead.code).limit(MAX_ROWS + 1)
    )).scalars())
    names = await user_names(db, [x.owner_id for x in leads])
    managers = await manager_names(db, {x.owner_id for x in leads})
    accounts = await _account_names(db, [x.account_id for x in leads])
    return [
        {"code": x.code, "name": x.name, "account": accounts.get(x.account_id, ""), "owner": names.get(x.owner_id, ""),
         "manager": managers.get(x.owner_id, ""), "sub_stage": cfg.stage(x.sub_stage_id).name, "status": x.status.title(),
         "value": x.indicative_value_usd, "_link": f"/leads/{x.id}"}
        for x in leads
    ]


def _cap(rows: list) -> tuple[list, bool]:
    return rows[:MAX_ROWS], len(rows) > MAX_ROWS


def _perf_row(label: str, won: list[an.Row], lost: list[an.Row], target: float | None, drill: dict) -> dict:
    booked, l0x = an._sum(won), an._l0x(won)
    return {
        "name": label, "l0": booked - l0x, "l0x": l0x, "bookings": booked, "target": target,
        "achievement_pct": an.pct(booked, target),
        "variance": booked - target if target is not None else None,
        "won": sum(1 for r in won if r.new_win), "lost": len(lost),  # an L0-X year is not a new win
        "_drill": drill,
    }


# Bookings shown as L0, L0-X and their total (decision 2026-12-11); achievement uses the total.
_PERF_COLS = _cols(("name", "Name", "text"), ("l0", "L0", "money"), ("l0x", "L0-X", "money"),
                   ("bookings", "Total Bookings", "money"), ("target", "Target", "money"),
                   ("achievement_pct", "Achievement %", "pct"), ("variance", "Variance", "money"),
                   ("won", "Won", "count"), ("lost", "Lost", "count"))


async def run(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, report_id: str, f: an.DashFilters, *,
    state: OpportunityState | None = None, lead_status: LeadStatus | None = None, classification_id: UUID | None = None,
) -> ReportResult:
    info = _BY_ID.get(report_id)
    if info is None:
        raise unprocessable(f"Unknown report '{report_id}'.")
    period, quarters = an.resolve_period(cfg, f)

    def result(columns, rows, kpis=None, description=None, truncated=False) -> ReportResult:
        return ReportResult(id=info.id, title=info.title, description=description or info.description,
                            reporting_currency=REPORTING_CURRENCY, period_label=period.label, columns=columns,
                            rows=rows, kpis=kpis or [], truncated=truncated)

    base_cols = (("code", "Opportunity ID", "text"), ("name", "Name", "text"), ("account", "Account", "text"),
                 ("owner", "Owner", "text"), ("manager", "Reporting Manager", "text"))

    match report_id:
        case "opportunity-register":
            rows = await an.fetch(db, cfg, scope, f, state=state)
            rows.sort(key=lambda r: r.si.code)
            data, truncated = _cap(await _opportunity_rows(db, cfg, rows))
            return result(_cols(*base_cols, ("sub_stage", "Sub-Stage", "text"), ("value", "Value", "money"),
                                ("expected_close", "Expected Close", "date")), data,
                          [Kpi(key="count", label="Opportunities", value=len(rows), kind="count")], truncated=truncated,
                          description="All periods: the register is not period-filtered.")

        case "lead-register":
            leads = await _lead_rows(db, cfg, scope, f, lead_status)
            data, truncated = _cap(leads)
            return result(_cols(("code", "Lead ID", "text"), ("name", "Name", "text"), ("account", "Account", "text"),
                                ("owner", "Owner", "text"), ("manager", "Reporting Manager", "text"), ("sub_stage", "Sub-Stage", "text"),
                                ("status", "Status", "text"), ("value", "Indicative Value", "money")), data,
                          [Kpi(key="count", label="Leads", value=len(leads), kind="count")], truncated=truncated,
                          description="All periods: the register is not period-filtered. Lead values are indicative "
                                      "and never count in pipeline or forecast.")

        case "open-pipeline":
            rows = sorted(await an.pipeline_rows(db, cfg, scope, f), key=lambda r: -r.value)
            data, truncated = _cap(await _opportunity_rows(db, cfg, rows))
            return result(_cols(*base_cols, ("sub_stage", "Stage", "text"), ("funnel", "Funnel", "text"),
                                ("value", "Value", "money"), ("probability", "Probability %", "count"),
                                ("weighted", "Weighted Value", "money"), ("expected_close", "Expected Close", "date")), data,
                          [Kpi(key="count", label="Open Opportunities", value=len(rows), kind="count"),
                           Kpi(key="value", label="Pipeline Value", value=an._sum(rows)),
                           Kpi(key="weighted", label="Weighted Pipeline", value=an._sum(rows, True))], truncated=truncated)

        case "sales-funnel":
            rows = await an.pipeline_rows(db, cfg, scope, f)
            by_stage, by_code = an.funnel_buckets(cfg, rows, f)
            data = [{"stage": b.label, "funnel": cfg.stage(UUID(b.key)).funnel_code or "", "count": b.count,
                     "value": b.value, "weighted": b.weighted, "_drill": b.drill} for b in by_stage]
            return result(_cols(("stage", "Stage", "text"), ("funnel", "Funnel", "text"), ("count", "Opportunities", "count"),
                                ("value", "Pipeline Value", "money"), ("weighted", "Weighted Value", "money")), data,
                          [Kpi(key=b.key, label=f"{b.label} ({b.count})", value=b.value, drill=b.drill) for b in by_code])

        case "pipeline-ageing":
            rows = sorted(await an.pipeline_rows(db, cfg, scope, f), key=lambda r: -r.days)
            data, truncated = _cap(await _opportunity_rows(db, cfg, rows))
            buckets = an.ageing_buckets(rows, f)
            return result(_cols(*base_cols, ("sub_stage", "Stage", "text"), ("days", "Days in Stage", "count"),
                                ("ageing", "Ageing", "text"), ("value", "Value", "money")), data,
                          [Kpi(key=b.key, label=f"{b.label}", value=b.count, kind="count", drill=b.drill) for b in buckets],
                          truncated=truncated)

        case "quarterly-forecast":
            rows = await an.pipeline_rows(db, cfg, scope, f)
            buckets = an.forecast_buckets(rows, quarters, f)
            no_date = [r for r in rows if not r.scheduled]  # no revenue rows / no expected close date, per measure
            data = [{"quarter": b.label, "count": b.count, "gross": b.value, "weighted": b.weighted, "_drill": b.drill} for b in buckets]
            quarter_label = "Close Quarter" if f.measure == Measure.SALES else "Revenue Quarter"
            return result(_cols(("quarter", quarter_label, "text"), ("count", "Opportunities", "count"),
                                ("gross", "Gross Value", "money"), ("weighted", "Weighted Value", "money")), data,
                          [Kpi(key="none", label="Not scheduled (excluded)", value=len(no_date), kind="count",
                               drill=f.drill(state="active", **f.unscheduled_drill()))])

        case "closed-won" | "closed-lost":
            won = report_id == "closed-won"
            rows = [r for r in await an.closed_rows(db, cfg, scope, f, period)
                    if r.stage_type == (StageType.WON.value if won else StageType.LOST.value)]
            rows.sort(key=lambda r: r.si.actual_close_date or date.min, reverse=True)
            data, truncated = _cap(await _opportunity_rows(db, cfg, rows))
            cols = [*base_cols, ("value", "Booking Value" if won else "Value", "money"), ("actual_close", "Actual Close", "date")]
            if won:
                cols.insert(len(base_cols), ("funnel", "Funnel", "text"))  # L0 / L0-X of what is booked in the period
            if not won:
                cols.append(("loss_reason", "Loss Reason", "text"))
            return result(_cols(*cols), data,
                          [Kpi(key="count", label="Won" if won else "Lost", kind="count",
                               value=sum(1 for r in rows if r.new_win) if won else len(rows)),
                           Kpi(key="value", label="Booking Value" if won else "Lost Value", value=an._sum(rows)),
                           *([Kpi(key="l0", label="L0", value=an._sum(rows) - an._l0x(rows)),
                              Kpi(key="l0x", label="L0-X", value=an._l0x(rows))] if won else [])],
                          truncated=truncated)

        case "target-achievement":
            stmt = select(Target).where(Target.fy_id == UUID(quarters[0].key.split("|")[0]),
                                        Target.target_type == f.measure.value)
            if f.quarter:  # targets are monthly: the quarter's three months
                stmt = stmt.where(Target.month.between(3 * f.quarter - 2, 3 * f.quarter))
            # Targets are single-dimension: a filter narrows the list to that value's own targets.
            for column, value in ((Target.salesperson_id, f.owner_id), (Target.geography_id, f.geography_id),
                                  (Target.region_id, f.region_id)):
                if value:
                    stmt = stmt.where(column == value)
            for cls_id, value_id in f.classifications.items():
                stmt = stmt.where(Target.classification_id == cls_id, Target.classification_value_id == value_id)
            targets = list((await db.execute(stmt.order_by(Target.month, Target.code))).scalars())
            reads = await target_svc.serialize(db, cfg, scope, targets)
            data = [{"code": r.code, "fy": r.fy_label, "quarter": f"Q{r.quarter}", "month": r.period_label,
                     "scope": r.value_label,
                     "dimension": f"{r.classification_name or r.dimension.value.title()}",
                     "target": r.target_usd, "l0": r.achievement_usd - r.achievement_l0x_usd,
                     "l0x": r.achievement_l0x_usd, "achievement": r.achievement_usd, "variance": r.variance_usd,
                     "achievement_pct": r.achievement_pct, "_link": f"/targets?open={r.id}"} for r in reads]
            return result(_cols(("code", "Target ID", "text"), ("fy", "Financial Year", "text"), ("quarter", "Quarter", "text"),
                                ("month", "Month", "text"), ("dimension", "Dimension", "text"), ("scope", "Value", "text"), ("target", "Target", "money"),
                                ("l0", "L0", "money"), ("l0x", "L0-X", "money"),
                                ("achievement", "Achievement", "money"), ("variance", "Variance", "money"),
                                ("achievement_pct", "Achievement %", "pct")), data,
                          description="Each target is for one dimension value and is compared independently; targets are not totalled.")

        case "salesperson-performance" | "manager-performance" | "geo-performance" | "classification-performance":
            closed = await an.closed_rows(db, cfg, scope, f, period)
            index = await an.target_index(db, cfg, {UUID(quarters[0].key.split("|")[0])}, f.measure)
            slots = an.period_slots(period, quarters)
            won_type, lost_type = StageType.WON.value, StageType.LOST.value
            data: list[dict] = []
            if report_id == "salesperson-performance":
                names = await user_names(db, [r.si.owner_id for r in closed])
                for owner in sorted({r.si.owner_id for r in closed}, key=lambda u: names.get(u, "")):
                    mine = [r for r in closed if r.si.owner_id == owner]
                    data.append(_perf_row(names.get(owner, ""), [r for r in mine if r.stage_type == won_type],
                                          [r for r in mine if r.stage_type == lost_type],
                                          index.total(an.signature(salesperson_id=owner), slots),
                                          f.drill(state="closed", closed_period=period.key, owner_id=owner)))
            elif report_id == "manager-performance":
                # One row per reporting branch under the caller (or the filtered manager): the root and everyone
                # reporting to them; the target rolls up the branch's salesperson targets.
                _, roots = await an.branch_roots(db, f, scope)
                names = await user_names(db, roots)
                for root in sorted(roots, key=lambda u: names.get(u, "")):
                    branch = index.branches.get(root, {root})
                    mine = [r for r in closed if r.si.owner_id in branch]
                    target = index.sum_of([an.signature(salesperson_id=p) for p in sorted(branch)], slots)
                    if mine or target is not None:
                        data.append(_perf_row(names.get(root, ""), [r for r in mine if r.stage_type == won_type],
                                              [r for r in mine if r.stage_type == lost_type], target,
                                              f.drill(state="closed", closed_period=period.key, manager_id=root)))
            elif report_id == "geo-performance":
                for geo in sorted(cfg.geographies.values(), key=lambda g: g.name):
                    mine = [r for r in closed if r.si.geography_id == geo.id]
                    target = index.total(an.signature(geography_id=geo.id), slots)
                    if mine or target is not None:
                        data.append(_perf_row(geo.name, [r for r in mine if r.stage_type == won_type],
                                              [r for r in mine if r.stage_type == lost_type], target,
                                              f.drill(state="closed", closed_period=period.key, geography_id=geo.id)))
                    for region in sorted((r for r in cfg.regions.values() if r.geography_id == geo.id), key=lambda r: r.name):
                        reg = [r for r in mine if r.si.region_id == region.id]
                        r_target = index.total(an.signature(region_id=region.id), slots)
                        if reg or r_target is not None:
                            data.append(_perf_row(f"  {geo.name} › {region.name}", [r for r in reg if r.stage_type == won_type],
                                                  [r for r in reg if r.stage_type == lost_type], r_target,
                                                  f.drill(state="closed", closed_period=period.key, geography_id=geo.id, region_id=region.id)))
            else:
                cls = cfg.classification(classification_id) if classification_id else cfg.classification_by_code("SBU")
                if cls is None:
                    raise unprocessable("Select a classification.")
                values = sorted((v for v in cfg.values.values() if v.classification_id == cls.id), key=lambda v: v.sort_order)
                if cfg.is_line_level(cls):
                    # Line-level (2026-11-27): each opportunity's booked value is split over its lines' values in
                    # proportion, so the buckets add up to the bookings even where the lines don't.
                    shares = await opp_lines.line_shares(db, [r.si.id for r in closed], cls)

                    def bucket(value_id: UUID) -> list[an.Row]:
                        return [replace(r, value=r.value * s, weighted=r.weighted * s, l0x=r.l0x * s) for r in closed
                                if (s := shares.get(r.si.id, {}).get(value_id, 0)) > 0]
                else:
                    maps = await common.classification_map(db, opp_svc.MODELS, [r.si.id for r in closed])

                    def bucket(value_id: UUID) -> list[an.Row]:
                        return [r for r in closed if maps[r.si.id].get(cls.id) == value_id]
                for value in values:
                    mine = bucket(value.id)
                    target = index.total(an.signature(classes={cls.id: value.id}), slots)
                    if mine or target is not None:
                        data.append(_perf_row(value.name, [r for r in mine if r.stage_type == won_type],
                                              [r for r in mine if r.stage_type == lost_type], target,
                                              {**f.drill(state="closed", closed_period=period.key), "cls": f"{cls.id}:{value.id}"}))
                info_desc = f"Bookings and {cls.name}-only targets per {cls.name} value."
                return result(_PERF_COLS, data, description=info_desc)
            return result(_PERF_COLS, data, description=info.description + " Targets shown are those defined for that dimension alone.")

        case "activities":
            conditions = activity_scope_conditions(scope) + [
                Activity.activity_at >= an_datetime(period.start), Activity.activity_at < an_datetime(period.end, end=True),
            ]
            if f.owner_id:
                conditions.append(Activity.owner_id == f.owner_id)
            acts = list((await db.execute(select(Activity).where(*conditions).order_by(Activity.activity_at.desc()))).scalars())
            names = await user_names(db, [a.owner_id for a in acts])
            accounts = await _account_names(db, [a.account_id for a in acts])
            data = [{"code": a.code, "date": a.activity_at.date(), "type": cfg.lookup_label(a.type_id),
                     "purpose": cfg.lookup_label(a.purpose_id), "subject": a.subject, "account": accounts.get(a.account_id, ""),
                     "owner": names.get(a.owner_id, ""), "_link": f"/activities?open={a.id}"} for a in acts]
            data, truncated = _cap(data)
            by_type: dict[str, int] = {}
            for a in acts:
                by_type[cfg.lookup_label(a.type_id)] = by_type.get(cfg.lookup_label(a.type_id), 0) + 1
            return result(_cols(("code", "Activity", "text"), ("date", "Date", "date"), ("type", "Type", "text"),
                                ("purpose", "Purpose", "text"), ("subject", "Subject", "text"), ("account", "Account", "text"),
                                ("owner", "Owner", "text")), data,
                          [Kpi(key=k, label=k, value=v, kind="count") for k, v in sorted(by_type.items(), key=lambda kv: -kv[1])],
                          truncated=truncated)

        case "task-status":
            conditions = task_filter_conditions(scope, assignee_id=f.owner_id, due_from=period.start, due_to=period.end)
            tasks = list((await db.execute(select(Task).where(*conditions).order_by(Task.due_date))).scalars())
            names = await user_names(db, [t.assignee_id for t in tasks])
            today = date.today()
            open_ = OPEN_TASK
            data = [{"code": t.code, "title": t.title, "owner": names.get(t.assignee_id, ""), "status": t.status,
                     "due": t.due_date, "overdue": "Overdue" if t.status in open_ and t.due_date < today else "",
                     "_link": f"/tasks?open={t.id}"} for t in tasks]
            data, truncated = _cap(data)
            counts: dict[str, int] = {}
            for t in tasks:
                counts[t.status] = counts.get(t.status, 0) + 1
            overdue = sum(1 for t in tasks if t.status in open_ and t.due_date < today)
            return result(_cols(("code", "Task", "text"), ("title", "Title", "text"), ("owner", "Owner", "text"),
                                ("status", "Status", "text"), ("due", "Due Date", "date"), ("overdue", "Overdue", "text")), data,
                          [*[Kpi(key=k, label=k, value=v, kind="count") for k, v in counts.items()],
                           Kpi(key="overdue", label="Overdue", value=overdue, kind="count")],
                          description="Tasks due in the period.", truncated=truncated)

        case "order-register":
            conditions = order_scope_conditions(scope)
            orders = list((await db.execute(select(CustomerOrder).where(*conditions).order_by(CustomerOrder.created_at.desc()))).scalars())
            orders = [o for o in orders if o.order_date is None or an.in_period(o.order_date, period)]
            if f.owner_id:
                orders = [o for o in orders if o.salesperson_id == f.owner_id]
            accounts = await _account_names(db, [o.account_id for o in orders])
            si_codes = dict((await db.execute(select(Opportunity.id, Opportunity.code).where(
                Opportunity.id.in_({o.opportunity_id for o in orders if o.opportunity_id})
            ))).tuples().all()) if orders else {}
            data = [{"code": o.code, "account": accounts.get(o.account_id, ""), "opportunity": si_codes.get(o.opportunity_id, ""),
                     "reference": o.customer_reference or "", "order_date": o.order_date, "status": o.status,
                     "type": o.order_type, "currency": o.currency, "order_value": o.order_value,
                     "value": o.order_value_usd, "_link": f"/orders?open={o.id}"} for o in orders]
            data, truncated = _cap(data)
            confirmed = sum(float(o.order_value_usd or 0) for o in orders if o.status in ("Open", "Completed"))
            return result(_cols(("code", "Order", "text"), ("account", "Account", "text"), ("opportunity", "Opportunity", "text"),
                                ("reference", "PO / Contract", "text"), ("order_date", "Order Date", "date"),
                                ("status", "Status", "text"), ("type", "Type", "text"), ("currency", "Currency", "text"),
                                ("order_value", "Order Value", "number"), ("value", "Value", "money")), data,
                          [Kpi(key="count", label="Orders", value=len(orders), kind="count"),
                           Kpi(key="confirmed", label="Confirmed order value", value=confirmed)],
                          description="Orders dated in the period, plus Draft orders not yet dated.", truncated=truncated)
    raise unprocessable(f"Unknown report '{report_id}'.")


def an_datetime(d: date, *, end: bool = False) -> datetime:
    """Start of d (or of the day after d, for an exclusive upper bound), UTC."""
    return datetime.combine(d + timedelta(days=1) if end else d, datetime.min.time(), UTC)
