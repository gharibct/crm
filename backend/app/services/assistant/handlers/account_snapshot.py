"""A1 Account snapshot (screen permission account.view): one account's figures from accounts.account_figures (the
Account 360 figures; accounts are shared reference data), plus the caller's visible open deals and leads on it
(opportunity / lead scope)."""

from sqlalchemy import func, select

from app.models.accounts import Account
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.schemas.enums import LeadStatus, OpportunityState
from app.services import accounts as account_svc
from app.services import leads as lead_svc
from app.services import opportunities as opp_svc
from app.services.assistant import answer as A
from app.services.assistant.handlers.common import Context
from app.services.assistant.params import AccountSnapshotParams

OPEN_DEALS = 5


async def handle(ctx: Context, p: AccountSnapshotParams) -> A.Parts:
    found = await ctx.resolver.account(p.account)
    assert found is not None  # the account is required, so resolve either finds one or asks
    account = await ctx.db.get(Account, found[0])
    fig = (await account_svc.account_figures(ctx.db, ctx.cfg, [account], by_fy=True))[account.id]

    deal_filter = opp_svc.OpportunityFilters(account_id=account.id, state=OpportunityState.OPEN)
    conditions = opp_svc.scoped_conditions(ctx.cfg, ctx.scope, deal_filter)
    visible_open = (await ctx.db.execute(select(func.count()).select_from(Opportunity).where(*conditions))).scalar_one()
    deals = list((await ctx.db.execute(
        select(Opportunity).where(*conditions).order_by(Opportunity.estimated_value_usd.desc().nulls_last(),
                                                        Opportunity.code).limit(OPEN_DEALS)
    )).scalars())
    open_leads = (await ctx.db.execute(select(func.count()).select_from(Lead).where(
        *lead_svc.scoped_conditions(ctx.scope, lead_svc.LeadFilters(account_id=account.id, status=LeadStatus.OPEN)))
    )).scalar_one()

    days = account_svc.days_since_interaction(account, ctx.today) if account.last_interaction_date else None
    tiles = [
        A.tile("customer_value", "Customer value", fig.customer_value, "money"),
        A.tile("won_fy", f"Won {fig.current_fy}", fig.won_this_fy, "money",
               sub=f"{fig.won_this_fy_count} deal{'s' if fig.won_this_fy_count != 1 else ''}"),
        A.tile("pipeline", "Open pipeline", fig.open_pipeline, "money",
               sub=f"{fig.open_opportunity_count} deal{'s' if fig.open_opportunity_count != 1 else ''}"),
        A.tile("weighted", "Weighted", fig.weighted_pipeline, "money"),
        A.tile("orders", "Open orders", fig.open_order_value, "money",
               sub=f"{fig.open_order_count} order{'s' if fig.open_order_count != 1 else ''}"),
        A.tile("last_interaction", "Last interaction", days if days is not None else "Never",
               "days" if days is not None else "text"),
        A.tile("contacts", "Contacts", fig.contact_count, "count"),
        A.tile("open_leads", "Open leads (visible to you)", open_leads, "count"),
    ]
    charts = []
    if fig.order_value_by_fy:
        charts.append(A.AnswerChart(
            id="orders_by_fy", title="Order value by financial year", kind="column", unit="money",
            series=[A.series("value", "Order value", A.TOKEN_VALUE)],
            points=[A.ChartPoint(label=row["fy"], values={"value": row["value"]}) for row in fig.order_value_by_fy]))
    rows = [{"code": d.code, "name": d.name, "stage": ctx.cfg.stage(d.sub_stage_id).name,
             "value": float(d.estimated_value_usd or 0),
             "expected_close": d.expected_close_date.isoformat() if d.expected_close_date else None,
             "href": f"/opportunities/{d.id}"} for d in deals]
    table = A.table("Open deals visible to you", [("code", "ID", "text"), ("name", "Opportunity", "text"),
                                                  ("stage", "Stage", "text"), ("value", "Value", "money"),
                                                  ("expected_close", "Expected close", "date")],
                    rows, total_rows=visible_open, row_href_key="href")
    last = f"last interaction {days} day{'s' if days != 1 else ''} ago" if days is not None else "no interaction yet"
    summary = (f"{account.name}: {account.lifecycle_status}, {A.money(fig.won_this_fy)} won {fig.current_fy}, "
               f"{A.money(fig.open_pipeline)} open pipeline in {fig.open_opportunity_count} "
               f"deal{'s' if fig.open_opportunity_count != 1 else ''}; {last}.")
    return A.Parts(title="Account snapshot", summary=summary,
                   filters=[A.flt("account", "Account", account.name), A.flt("status", "Lifecycle", account.lifecycle_status)],
                   tiles=tiles, charts=charts, table=table,
                   link=A.AnswerLink(label="Open the account", href=f"/accounts/{account.id}"))
