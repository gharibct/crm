"""S1 Sales performance (screen permission analysis.view): won value or revenue in a period, grouped, from
services/analysis.summary (Sales Insights) with outcome Won."""

from app.schemas.enums import AnalysisOutcome, AnalysisOutput
from app.services import analysis as analysis_svc
from app.services.assistant import answer as A
from app.services.assistant.errors import NoData
from app.services.assistant.handlers.common import Context, measure_chip, period_chip, subject, who_chip
from app.services.assistant.params import SALES_GROUP_BY, Measure, SalesPerformanceParams, WhoKind


def _group_key(ctx: Context, p: SalesPerformanceParams, single_person: bool, period_full: bool) -> str:
    if p.group_by:
        word = p.group_by.lower()
        if word in SALES_GROUP_BY:
            return SALES_GROUP_BY[word]
        cls = ctx.resolver.classification_by_code(p.group_by)
        if cls is not None:
            return f"cls:{cls.id}"
    # Defaults: one person's figures by period (quarters over a year, months within a quarter); several by salesperson.
    if single_person:
        return "quarter" if period_full else "month"
    return "owner"


async def handle(ctx: Context, p: SalesPerformanceParams) -> A.Parts:
    r = ctx.resolver
    measure = p.measure or Measure.SALES
    output = AnalysisOutput.REVENUE_VALUE if measure == Measure.REVENUE else AnalysisOutput.SALES_VALUE
    period = r.period(p.period)
    who = await r.who(p.who)
    geo = r.geography(p.geography)
    region = r.region(p.region, geo[0] if geo else None)
    account = await r.account(p.account)
    cls = r.classification(p.classification)
    single = who.kind in (WhoKind.ME, WhoKind.PERSON)
    key = _group_key(ctx, p, single, period.full_fy or len(period.months) > 3)

    selected: dict[str, frozenset[str]] = {"fy": frozenset({str(period.fy.id)}),
                                           "outcome": frozenset({AnalysisOutcome.WON.value})}
    if period.months:
        selected["month"] = frozenset(str(m) for m in period.months)
    elif period.quarters:
        selected["quarter"] = frozenset(str(q) for q in period.quarters)
    if who.owner_id:
        selected["owner"] = frozenset({str(who.owner_id)})
    if geo:
        selected["geography"] = frozenset({str(geo[0])})
    if region:
        selected["region"] = frozenset({str(region[0])})
    if account:
        selected["account"] = frozenset({str(account[0])})
    if cls:
        selected[f"cls:{cls[0]}"] = frozenset({str(cls[1])})
    s = await analysis_svc.summary(ctx.db, ctx.cfg, ctx.scope,
                                   analysis_svc.AnalysisQuery(output=output, group_by=key, selected=selected))

    filters = [period_chip(period), who_chip(ctx, who), measure_chip(measure), A.flt("outcome", "Status", "Won")]
    filters += [A.flt(k, label, v[1]) for k, label, v in (("geography", "Geography", geo), ("region", "Region", region),
                                                          ("account", "Account", account)) if v]
    if cls:
        filters.append(A.flt("classification", "Classification", cls[2]))
    filters.append(A.flt("group_by", "Grouped by", s.group_label))
    value_label = "Revenue" if measure == Measure.REVENUE else "Won value"
    if s.total == 0 and s.deals == 0:
        raise NoData(f"No {'revenue' if measure == Measure.REVENUE else 'won deals'} for {period.label} with these "
                     "filters.", filters)

    change = A.pct_change(s.total, s.prior_total)
    tiles = [A.tile("total", value_label, s.total, "money"), A.tile("deals", "Deals", s.deals, "count")]
    if s.prior_total is not None and s.prior_label:
        tiles.append(A.tile("prior", f"vs {s.prior_label}", change, "percent",
                            sub=f"{A.money(s.prior_total)} in {s.prior_label}", tone_=A.tone(change)))
    with_target = [row for row in s.rows if row.target is not None]
    if s.has_targets and len(with_target) == 1:  # never a sum of several targets (decision 2026-12-11)
        row = with_target[0]
        tiles.append(A.tile("achievement", "Target achievement", row.achievement_pct, "percent",
                            sub=f"{A.money(row.target)} target · {row.label}",
                            tone_="pos" if (row.achievement_pct or 0) >= 100 else "neutral"))

    has_target = any(row.target is not None for row in s.rows)
    periodic = key in ("quarter", "month")
    points = A.top_points(((row.label, {"value": row.total, **({"target": row.target} if has_target else {})}, None)
                           for row in s.rows), "value", limit=12 if periodic else A.CHART_POINTS)
    charts = [A.AnswerChart(
        id="by_group", title=f"{value_label} by {s.group_label.lower()}", kind="column" if periodic else "bar",
        unit="money", points=points, marker_key="target" if has_target else None,
        series=[A.series("value", value_label, A.TOKEN_VALUE)]
        + ([A.series("target", "Target", A.TOKEN_TARGET)] if has_target else []))]
    if period.full_fy and key != "quarter":
        charts.append(A.AnswerChart(
            id="by_quarter", title=f"{value_label} by quarter, {period.fy.label}", kind="column", unit="money",
            series=[A.series("value", value_label, A.TOKEN_VALUE)],
            points=[A.ChartPoint(label=f"Q{n}", values={"value": v}) for n, v in enumerate(s.quarter_totals, start=1)]))

    columns = [("label", s.group_label, "text"), ("value", value_label, "money"), ("share", "Share", "percent")]
    if has_target:
        columns += [("target", "Target", "money"), ("achievement", "Achievement", "percent")]
    rows = [{"label": row.label, "value": row.total, "share": row.share, "target": row.target,
             "achievement": row.achievement_pct} for row in s.rows]

    who_words = subject(ctx, who)
    trend = f", {A.change_words(change)} vs {s.prior_label}" if change is not None else ""
    summary = (f"Revenue of {A.money(s.total)} in {period.label}{trend}." if measure == Measure.REVENUE
               else f"{who_words} won {A.money(s.total)} in {period.label}{trend}.")
    href = A.link("/analysis", {
        "output": output.value, "group_by": key, "fy": str(period.fy.id),
        "quarter": [str(q) for q in period.quarters] if not period.months else None,
        "month": [str(m) for m in period.months] or None, "outcome": AnalysisOutcome.WON.value,
        "owner": str(who.owner_id) if who.owner_id else None, "geography": str(geo[0]) if geo else None,
        "region": str(region[0]) if region else None, "account": str(account[0]) if account else None,
        "cls": f"{cls[0]}:{cls[1]}" if cls else None})
    return A.Parts(title="Sales performance" if measure == Measure.SALES else "Revenue performance", summary=summary,
                   filters=filters, tiles=tiles, charts=charts,
                   table=A.table(f"{value_label} by {s.group_label.lower()}", columns, rows),
                   link=A.AnswerLink(label="Open in Sales Insights", href=href))
