"""H1 My summary (screen permission home.view): the Home page figures from services/home.home_summary (the same call
as GET /home), as tiles."""

from app.services import analytics as an
from app.services import home as home_svc
from app.services.assistant import answer as A
from app.services.assistant.handlers.common import Context
from app.services.assistant.params import MySummaryParams


async def handle(ctx: Context, p: MySummaryParams) -> A.Parts:
    h = await home_svc.home_summary(ctx.db, ctx.cfg, ctx.scope, ctx.today)
    q = h.quarter
    attainment = an.pct(q.won, q.target)
    tiles = [A.tile("won", f"Won {q.label}", q.won, "money", sub=q.scope_label),
             A.tile("target", "Target", q.target, "money"),
             A.tile("attainment", "Attainment", attainment, "percent",
                    tone_="pos" if (attainment or 0) >= 100 else "neutral"),
             A.tile("open", "Open pipeline", q.open_value, "money", sub=f"closing in {q.label}")]
    if h.tasks is not None:
        tiles += [A.tile("due_today", "Tasks due today", h.tasks.due_today, "count"),
                  A.tile("overdue", "Overdue tasks", h.tasks.overdue, "count", tone_="neg" if h.tasks.overdue else "neutral")]
    tiles.append(A.tile("attention", "Deals needing attention", h.deals.attention_count, "count",
                        tone_="neg" if h.deals.attention_count else "neutral"))
    if h.quiet is not None:
        tiles.append(A.tile("quiet", "Quiet accounts", h.quiet.count, "count",
                            sub=f"no interaction for {h.quiet.stale_days}+ days"))
    charts = [A.AnswerChart(
        id="quarter", title=f"{q.label}: won, target and open", kind="bar", unit="money",
        series=[A.series("value", "Value", A.TOKEN_VALUE)],
        points=[A.ChartPoint(label="Won", values={"value": q.won}),
                A.ChartPoint(label="Target", values={"value": q.target}),
                A.ChartPoint(label="Open pipeline", values={"value": q.open_value})])]
    table = None
    if h.deals.rows:
        table = A.table("Deals needing attention", [
            ("code", "ID", "text"), ("name", "Opportunity", "text"), ("account", "Account", "text"),
            ("stage", "Stage", "text"), ("value", "Value", "money"), ("flags", "Why", "text")],
            [{"code": d.code, "name": d.name, "account": d.account_name, "stage": d.sub_stage_name, "value": d.value,
              "flags": ", ".join(d.attention_flags), "href": f"/opportunities/{d.id}"} for d in h.deals.rows],
            total_rows=h.deals.attention_count, row_href_key="href")
    target = f" of a {A.money(q.target)} target ({attainment}%)" if q.target and attainment is not None else ""
    attention = (f"; {h.deals.attention_count} deal{'s' if h.deals.attention_count != 1 else ''} need"
                 f"{'s' if h.deals.attention_count == 1 else ''} attention") if h.deals.attention_count else ""
    summary = f"{q.label} ({q.scope_label}): {A.money(q.won)} won{target}, {A.money(q.open_value)} open{attention}."
    return A.Parts(title="My summary", summary=summary,
                   filters=[A.flt("period", "Period", q.label), A.flt("who", "Who", q.scope_label)],
                   tiles=tiles, charts=charts, table=table, link=A.AnswerLink(label="Open Home", href="/home"))
