"""S2 Pipeline (screen permission pipeline.view): open pipeline in a period from services/analytics.pipeline_dashboard
(the figures under its filter row), top open deals from analytics.pipeline_opportunities."""

from app.api.deps import PaginationParams
from app.schemas.enums import ForecastCategory, PipelineSort
from app.services import analytics as an
from app.services.assistant import answer as A
from app.services.assistant.errors import NoData
from app.services.assistant.handlers.common import Context, measure_chip, period_chip, subject, who_chip
from app.services.assistant.params import FunnelLevel, Measure, PipelineParams
from app.schemas.enums import Measure as ServiceMeasure

CATEGORY = {FunnelLevel.L1: ForecastCategory.COMMIT, FunnelLevel.L2: ForecastCategory.BEST_CASE,
            FunnelLevel.L3: ForecastCategory.PIPELINE}
CATEGORY_TOKENS = {ForecastCategory.COMMIT.value: A.TOKEN_COMMIT, ForecastCategory.BEST_CASE.value: A.TOKEN_BEST,
                   ForecastCategory.PIPELINE.value: A.TOKEN_PIPELINE}
CATEGORY_LABELS = {ForecastCategory.COMMIT.value: "L1 · Commit", ForecastCategory.BEST_CASE.value: "L2 · Best case",
                   ForecastCategory.PIPELINE.value: "L3 · Pipeline"}


async def handle(ctx: Context, p: PipelineParams) -> A.Parts:
    r = ctx.resolver
    measure = p.measure or Measure.SALES
    service_measure = ServiceMeasure.REVENUE if measure == Measure.REVENUE else ServiceMeasure.SALES
    period = r.period(p.period)
    who = await r.who(p.who)
    geo = r.geography(p.geography)
    region = r.region(p.region, geo[0] if geo else None)
    account = await r.account(p.account)
    cls = r.classification(p.classification)
    categories = frozenset(CATEGORY[f] for f in p.funnel or [])
    f = an.DashFilters(fy_id=period.fy.id, quarter=period.dash_quarter, owner_id=who.owner_id,
                       geography_id=geo[0] if geo else None, region_id=region[0] if region else None,
                       classifications={cls[0]: cls[1]} if cls else {}, categories=categories,
                       measure=service_measure, account_id=account[0] if account else None)
    dash = await an.pipeline_dashboard(ctx.db, ctx.cfg, ctx.scope, f)

    shown = period.dash_label
    filters = [period_chip(period, shown), who_chip(ctx, who), measure_chip(measure)]
    filters += [A.flt(k, label, v[1]) for k, label, v in (("geography", "Geography", geo), ("region", "Region", region),
                                                          ("account", "Account", account)) if v]
    if cls:
        filters.append(A.flt("classification", "Classification", cls[2]))
    if categories:
        filters.append(A.flt("funnel", "Funnel", ", ".join(CATEGORY_LABELS[c.value] for c in sorted(categories))))
    view = dash.in_view
    if view.count == 0:
        raise NoData(f"No open pipeline {'closing' if measure == Measure.SALES else 'with revenue'} in {shown} with "
                     "these filters.", filters)

    coverage = dash.hero.coverage
    tiles = [A.tile("open", "Open value", view.value, "money"), A.tile("weighted", "Weighted", view.weighted, "money"),
             A.tile("deals", "Open deals", view.count, "count")]
    if coverage is not None:
        tiles.append(A.tile("coverage", "Coverage", f"{coverage:.1f}×", "text", sub="open ÷ remaining target",
                            tone_="pos" if coverage >= 1 else "neg"))

    mix = [b for b in dash.by_category]
    charts = [A.AnswerChart(
        id="funnel", title="Open pipeline by funnel", kind="stacked_bar", unit="money",
        series=[A.series(b.key, CATEGORY_LABELS.get(b.key, b.label), CATEGORY_TOKENS.get(b.key, A.TOKEN_PIPELINE))
                for b in mix],
        points=[A.ChartPoint(label="Open value", values={b.key: b.value for b in mix}),
                A.ChartPoint(label="Weighted", values={b.key: b.weighted for b in mix})])]
    if period.dash_quarter is None:
        charts.append(A.AnswerChart(
            id="by_quarter", title=f"Open pipeline by quarter, {period.fy.label}", kind="stacked_column", unit="money",
            series=[A.series("commit", "L1 · Commit", A.TOKEN_COMMIT), A.series("best_case", "L2 · Best case", A.TOKEN_BEST),
                    A.series("pipeline", "L3 · Pipeline", A.TOKEN_PIPELINE)],
            points=[A.ChartPoint(label=q.label.split(" ")[0], values={"commit": q.commit, "best_case": q.best_case,
                                                                      "pipeline": q.pipeline}) for q in dash.quarters]))

    deals = await an.pipeline_opportunities(ctx.db, ctx.cfg, ctx.scope, f, sub_stage_id=None, ageing=None,
                                            attention=False, sort=PipelineSort.VALUE,
                                            page=PaginationParams(skip=0, limit=A.TABLE_ROWS))
    rows = [{"code": d.code, "name": d.name, "account": d.account_name, "owner": d.owner_name, "stage": d.sub_stage_name,
             "funnel": d.funnel_code or "", "value": d.value, "expected_close": d.expected_close_date,
             "href": f"/opportunities/{d.id}"} for d in deals.items]
    table = A.table("Largest open deals", [("code", "ID", "text"), ("name", "Opportunity", "text"),
                                           ("account", "Account", "text"), ("owner", "Owner", "text"),
                                           ("stage", "Stage", "text"), ("funnel", "Funnel", "text"),
                                           ("value", "Value", "money"), ("expected_close", "Expected close", "date")],
                    rows, total_rows=deals.total, row_href_key="href")

    who_words = subject(ctx, who)
    verb = "have" if who_words == "You" else "has"
    window = "closing" if measure == Measure.SALES else "with revenue"
    summary = (f"{who_words} {verb} {A.money(view.value)} open pipeline {window} in {shown}, "
               f"{A.money(view.weighted)} weighted, across {view.count} deal{'s' if view.count != 1 else ''}.")
    base = "/revenue/pipeline" if measure == Measure.REVENUE else "/sales/pipeline"
    # The Pipeline pages have no owner or account filter (user decision 2026-12-11): the link opens the caller's
    # whole visible pipeline with the other filters; `cat` is the page's forecast-category key.
    href = A.link(base, {"fy_id": str(period.fy.id), "quarter": str(period.dash_quarter) if period.dash_quarter else None,
                         "geography_id": str(geo[0]) if geo else None, "region_id": str(region[0]) if region else None,
                         "cls": f"{cls[0]}:{cls[1]}" if cls else None,
                         "cat": [c.value for c in sorted(categories)] or None})
    note = (f"The pipeline is shown by quarter or year: {shown} (you asked for {period.label})."
            if period.widened else None)
    return A.Parts(title="Pipeline", summary=summary, filters=filters, tiles=tiles, charts=charts, table=table,
                   link=A.AnswerLink(label="Open in Pipeline", href=href), message=note)
