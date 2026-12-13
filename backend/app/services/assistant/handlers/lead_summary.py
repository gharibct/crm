"""L1 Lead summary (screen permission lead_analysis.view): leads created in a period, from
services/lead_analysis.summary (Lead Insights)."""

from app.schemas.enums import AnalysisOutput, LookupCategory
from app.services import analysis as analysis_svc
from app.services import lead_analysis as lead_svc
from app.services.assistant import answer as A
from app.services.assistant.errors import NoData
from app.services.assistant.handlers.common import Context, period_chip, subject, who_chip
from app.services.assistant.params import LEAD_GROUP_KEYS, LeadGroupBy, LeadStatusParam, LeadSummaryParams

STATUS_WORDS = {LeadStatusParam.OPEN: "open ", LeadStatusParam.CONVERTED: "converted ",
                LeadStatusParam.DISQUALIFIED: "disqualified ", LeadStatusParam.ANY: ""}


async def handle(ctx: Context, p: LeadSummaryParams) -> A.Parts:
    r = ctx.resolver
    period = r.period(p.period)
    who = await r.who(p.who)
    source = r.lookup("lead_source", LookupCategory.LEAD_SOURCE, "lead source", p.lead_source)
    lead_type = r.lookup("lead_type", LookupCategory.LEAD_TYPE, "lead type", p.lead_type)
    status = p.status or LeadStatusParam.ANY
    group = p.group_by or LeadGroupBy.LEAD_SOURCE
    key = LEAD_GROUP_KEYS[group]

    selected: dict[str, frozenset[str]] = {"fy": frozenset({str(period.fy.id)}),
                                           "status": frozenset({analysis_svc.ANY if status == LeadStatusParam.ANY
                                                                else status.value})}
    if period.months:
        selected["month"] = frozenset(str(m) for m in period.months)
    elif period.quarters:
        selected["quarter"] = frozenset(str(q) for q in period.quarters)
    if who.owner_id:
        selected["owner"] = frozenset({str(who.owner_id)})
    if source:
        selected["lead_source"] = frozenset({str(source[0])})
    if lead_type:
        selected["lead_type"] = frozenset({str(lead_type[0])})
    s = await lead_svc.summary(ctx.db, ctx.cfg, ctx.scope, analysis_svc.AnalysisQuery(
        output=AnalysisOutput.SALES_COUNT, group_by=key, selected=selected))

    status_label = {LeadStatusParam.ANY: "Any status"}.get(status, status.value.title())
    filters = [period_chip(period), who_chip(ctx, who), A.flt("status", "Lead status", status_label)]
    filters += [A.flt(k, label, v[1]) for k, label, v in (("lead_source", "Lead source", source),
                                                          ("lead_type", "Lead type", lead_type)) if v]
    filters.append(A.flt("group_by", "Grouped by", s.group_label))
    words = STATUS_WORDS[status]
    if s.total == 0:
        raise NoData(f"No {words}leads were created in {period.label} with these filters.", filters)

    total = int(s.total)
    change = A.pct_change(s.total, s.prior_total)
    tiles = [A.tile("leads", f"{words.strip().title() or 'All'} leads", total, "count")]
    if s.prior_total is not None and s.prior_label:
        tiles.append(A.tile("prior", f"vs {s.prior_label}", change, "percent",
                            sub=f"{int(s.prior_total)} in {s.prior_label}", tone_=A.tone(change)))
    periodic = key in ("quarter", "month")
    charts = [A.AnswerChart(
        id="by_group", title=f"Leads by {s.group_label.lower()}", kind="column" if periodic else "bar", unit="count",
        series=[A.series("value", "Leads", A.TOKEN_VALUE)],
        points=A.top_points(((row.label, {"value": row.total}, None) for row in s.rows), "value",
                            limit=12 if periodic else A.CHART_POINTS))]
    if period.full_fy and key != "quarter":
        charts.append(A.AnswerChart(
            id="by_quarter", title=f"Leads by quarter, {period.fy.label}", kind="column", unit="count",
            series=[A.series("value", "Leads", A.TOKEN_VALUE)],
            points=[A.ChartPoint(label=f"Q{n}", values={"value": v}) for n, v in enumerate(s.quarter_totals, start=1)]))
    table = A.table(f"Leads by {s.group_label.lower()}",
                    [("label", s.group_label, "text"), ("value", "Leads", "count"), ("share", "Share", "percent")],
                    [{"label": row.label, "value": row.total, "share": row.share} for row in s.rows])

    who_words = subject(ctx, who)
    trend = f", {A.change_words(change)} vs {s.prior_label}" if change is not None else ""
    verb = "have" if who_words == "You" else "has"
    summary = f"{who_words} {verb} {total} {words}lead{'s' if total != 1 else ''} created in {period.label}{trend}."
    href = A.link("/lead-insights", {
        "group_by": key, "fy": str(period.fy.id),
        "quarter": [str(q) for q in period.quarters] if not period.months else None,
        "month": [str(m) for m in period.months] or None,
        "status": analysis_svc.ANY if status == LeadStatusParam.ANY else status.value,
        "lead_source": str(source[0]) if source else None, "lead_type": str(lead_type[0]) if lead_type else None,
        "owner": str(who.owner_id) if who.owner_id else None})
    return A.Parts(title="Lead summary", summary=summary, filters=filters, tiles=tiles, charts=charts, table=table,
                   link=A.AnswerLink(label="Open in Lead Insights", href=href))
