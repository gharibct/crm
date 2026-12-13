"""S3 Target vs achievement (screen permission report.view): the "Sales Target vs Achievement" report
(services/reports.run "target-achievement").

Targets are monthly; the report lists one row per month. A target is one dimension value, so the months of one value
are merged (a quarter's target is the sum of its months, the model's rule; decision 2026-12-11); different values or
dimensions are never added together."""

from dataclasses import dataclass

from app.schemas.enums import Measure as ServiceMeasure
from app.services import analytics as an
from app.services import reports as report_svc
from app.services.assistant import answer as A
from app.services.assistant.errors import NoData
from app.services.assistant.handlers.common import Context, measure_chip, period_chip, subject, who_chip
from app.services.assistant.params import Measure, TargetAchievementParams, WhoKind
from app.services.reference import fy_months


@dataclass
class Merged:
    dimension: str
    label: str
    target: float = 0.0
    achieved: float = 0.0
    variance: float = 0.0

    @property
    def pct(self) -> float | None:
        return an.pct(self.achieved, self.target)


async def handle(ctx: Context, p: TargetAchievementParams) -> A.Parts:
    r = ctx.resolver
    measure = p.measure or Measure.SALES
    service_measure = ServiceMeasure.REVENUE if measure == Measure.REVENUE else ServiceMeasure.SALES
    period = r.period(p.period)
    who = await r.who(p.who)
    geo = r.geography(p.geography)
    region = r.region(p.region, geo[0] if geo else None)
    f = an.DashFilters(fy_id=period.fy.id, quarter=period.dash_quarter, owner_id=who.owner_id,
                       geography_id=geo[0] if geo else None, region_id=region[0] if region else None,
                       measure=service_measure)
    report = await report_svc.run(ctx.db, ctx.cfg, ctx.scope, "target-achievement", f)

    rows = report.rows
    if period.months:  # the report is by year or quarter; keep the months asked for
        wanted = {fy_months(period.fy)[m - 1].label for m in period.months}
        rows = [row for row in rows if row["month"] in wanted]
    merged: dict[tuple[str, str], Merged] = {}
    for row in rows:
        m = merged.setdefault((row["dimension"], row["scope"]), Merged(row["dimension"], row["scope"]))
        m.target += row["target"] or 0
        m.achieved += row["achievement"] or 0
        m.variance += row["variance"] or 0
    targets = sorted(merged.values(), key=lambda m: -m.target)

    filters = [period_chip(period), who_chip(ctx, who), measure_chip(measure)]
    filters += [A.flt(k, label, v[1]) for k, label, v in (("geography", "Geography", geo), ("region", "Region", region)) if v]
    word = "revenue" if measure == Measure.REVENUE else "sales"
    if not targets:
        raise NoData(f"No {word} targets are set for {period.label} with these filters.", filters)

    who_words = subject(ctx, who)
    if len(targets) == 1:
        t = targets[0]
        gap = t.target - t.achieved
        tiles = [A.tile("target", "Target", t.target, "money", sub=f"{t.dimension} · {t.label}"),
                 A.tile("achieved", "Achieved", t.achieved, "money"),
                 A.tile("pct", "Achievement", t.pct, "percent", tone_="pos" if (t.pct or 0) >= 100 else "neg"),
                 A.tile("gap", "Gap" if gap > 0 else "Ahead by", abs(gap), "money", tone_="neg" if gap > 0 else "pos")]
        name = who_words if who.kind in (WhoKind.ME, WhoKind.PERSON) else t.label
        summary = (f"{name} achieved {t.pct if t.pct is not None else 'N/A'}% of the {period.label} {word} target "
                   f"({A.money(t.achieved)} of {A.money(t.target)}).")
    else:
        met = sum(1 for t in targets if (t.pct or 0) >= 100)
        tiles = [A.tile("targets", "Targets", len(targets), "count"),
                 A.tile("met", "On or over target", met, "count", tone_="pos" if met else "neutral"),
                 A.tile("below", "Below target", len(targets) - met, "count",
                        tone_="neg" if len(targets) - met else "neutral")]
        summary = f"{met} of {len(targets)} targets are on track for {period.label}."

    charts = [A.AnswerChart(
        id="target_vs_achieved", title="Target vs achieved", kind="bar", unit="money",
        series=[A.series("target", "Target", A.TOKEN_PRIOR), A.series("achieved", "Achieved", A.TOKEN_VALUE)],
        points=[A.ChartPoint(label=t.label, values={"target": t.target, "achieved": t.achieved})
                for t in targets[:A.CHART_POINTS]])]
    table = A.table("Targets", [("dimension", "Dimension", "text"), ("label", "Target for", "text"),
                                ("target", "Target", "money"), ("achieved", "Achieved", "money"),
                                ("pct", "Achievement", "percent"), ("variance", "Variance", "money")],
                    [{"dimension": t.dimension, "label": t.label, "target": t.target, "achieved": t.achieved,
                      "pct": t.pct, "variance": t.variance} for t in targets])
    href = A.link("/reports/target-achievement", {"fy_id": str(period.fy.id),
                               "quarter": str(period.dash_quarter) if period.dash_quarter else None,
                               "owner_id": str(who.owner_id) if who.owner_id else None,
                               "geography_id": str(geo[0]) if geo else None,
                               "region_id": str(region[0]) if region else None, "measure": service_measure.value})
    return A.Parts(title="Sales Target vs Achievement", summary=summary, filters=filters, tiles=tiles, charts=charts,
                   table=table, link=A.AnswerLink(label="Open the report", href=href))
