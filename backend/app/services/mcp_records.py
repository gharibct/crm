"""Record tools of the Claude connector (docs/MCP_SERVER.md 8.1): thin, read-only lists and details over the existing
services and scope conditions. No figure is calculated here.

Rules: scope conditions always apply; an out-of-scope code or id is "not found", like an unknown one; rows are capped at
MCP_MAX_ROWS with the total and the next offset; names instead of ids except the record's own; money in USD; ISO dates.
Parts of a record that belong to another screen (activities, contacts, leads, opportunities) need that screen's
permission and are left out without it."""

from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select

from app.api.deps import activity_scope_conditions, opportunity_scope_conditions
from app.core.config import settings
from app.models.accounts import Account, Contact
from app.models.engagement import Activity
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.schemas.enums import ContactStatus, LeadStatus, LineStatus, LookupCategory, MainStatus, OpportunityState
from app.schemas.mcp import (
    GetAccountParams,
    GetOpportunityParams,
    ListActivitiesParams,
    ListLeadsParams,
    ListOpportunitiesParams,
    NoParams,
    OpportunitySortParam,
    OpportunityStateParam,
    SearchAccountsParams,
)
from app.schemas.opportunity import OpportunityRead
from app.services import accounts as account_svc
from app.services import leads as lead_svc
from app.services import opportunities as opp_svc
from app.services import opportunity_delivery as delivery
from app.services import opportunity_lines as lines
from app.services.assistant.errors import Clarify, NoData, Option
from app.services.assistant.handlers.common import Context
from app.services.assistant.params import LeadStatusParam, Period, Who, WhoKind
from app.services.assistant.periods import ResolvedPeriod
from app.services.engagement import activity_filter_conditions
from app.services.reference import REPORTING_CURRENCY, fy_months, fy_quarters, user_names

RECENT_ACTIVITIES = 10
TOP_OPPORTUNITIES = 10

_STATES = {OpportunityStateParam.OPEN: OpportunityState.OPEN, OpportunityStateParam.WON: OpportunityState.WON,
           OpportunityStateParam.LOST: OpportunityState.LOST, OpportunityStateParam.HOLD: OpportunityState.ON_HOLD,
           OpportunityStateParam.ANY: None}
_LEAD_STATES = {LeadStatusParam.OPEN: LeadStatus.OPEN, LeadStatusParam.CONVERTED: LeadStatus.CONVERTED,
                LeadStatusParam.DISQUALIFIED: LeadStatus.DISQUALIFIED, LeadStatusParam.ANY: None}


# --- shared ---------------------------------------------------------------------------------------------------------

def _iso(value: date | datetime | None) -> str | None:
    if value is None:
        return None
    return (value.date() if isinstance(value, datetime) else value).isoformat()


def _usd(value: float | None) -> float:
    return round(float(value or 0), 2)


def _cap(limit: int) -> int:
    return min(limit, settings.mcp_max_rows)


def _page(rows: list[dict], total: int, offset: int, filters: dict[str, str | None]) -> dict[str, Any]:
    end = offset + len(rows)
    return {"filters": {k: v for k, v in filters.items() if v}, "total": total, "returned": len(rows),
            "next_offset": end if rows and end < total else None, "reporting_currency": REPORTING_CURRENCY, "rows": rows}


def _dates(period: ResolvedPeriod) -> tuple[date, date]:
    if period.months:
        parts = [fy_months(period.fy)[m - 1] for m in period.months]
    elif period.quarters:
        parts = [fy_quarters(period.fy)[q - 1] for q in period.quarters]
    else:
        return period.fy.start_date, period.fy.end_date
    return min(p.start for p in parts), max(p.end for p in parts)


def _period(ctx: Context, period: Period | None) -> tuple[date | None, date | None, str | None]:
    if period is None:
        return None, None, None
    resolved = ctx.resolver.period(period)
    start, end = _dates(resolved)
    return start, end, f"{resolved.label} ({start.isoformat()} to {end.isoformat()})"


async def _owner(ctx: Context, owner: str | None) -> tuple[UUID | None, str]:
    """Matched like Ask CRMpulse: only the caller and their reporting branch, the people the screens' filters offer."""
    if owner is None or not owner.strip():
        return None, "everyone the user can see"
    me = owner.strip().lower() in ("me", "myself")
    who = await ctx.resolver.who(Who(kind=WhoKind.ME) if me else Who(kind=WhoKind.PERSON, name=owner))
    return who.owner_id, who.label


def _as_uuid(text: str) -> UUID | None:
    try:
        return UUID(text.strip())
    except ValueError:
        return None


async def _account_where(ctx: Context, *conditions) -> list[Account]:
    return list((await ctx.db.execute(
        select(Account).where(Account.is_hidden.is_(False), *conditions).order_by(Account.code).limit(8)
    )).scalars())


async def _account(ctx: Context, text: str | None) -> tuple[UUID | None, str | None]:
    """A filter value: a code or an id, else a name matched like Ask CRMpulse (asks back when several match)."""
    if text is None or not text.strip():
        return None, None
    account_id = _as_uuid(text)
    found = await _account_where(
        ctx, Account.id == account_id if account_id else func.lower(Account.code) == text.strip().lower())
    if found:
        return found[0].id, found[0].name
    if account_id:
        raise NoData("Account not found.")
    hit = await ctx.resolver.account(text)
    return hit if hit else (None, None)


async def _opportunity(ctx: Context, *, code: str | None = None, opp_id: UUID | None = None) -> Opportunity:
    condition = Opportunity.id == opp_id if opp_id else func.lower(Opportunity.code) == (code or "").strip().lower()
    found = (await ctx.db.execute(
        select(Opportunity).where(condition, *opportunity_scope_conditions(ctx.scope))
    )).scalar_one_or_none()
    if found is None:
        raise NoData("Opportunity not found.")
    return found


# --- reference data -------------------------------------------------------------------------------------------------

async def reference_data(ctx: Context, _: NoParams) -> dict[str, Any]:
    cfg, current = ctx.cfg, ctx.cfg.current_fy
    values: dict[UUID, list[str]] = {}
    for v in sorted(cfg.values.values(), key=lambda v: (v.sort_order, v.name)):
        if v.is_active:
            values.setdefault(v.classification_id, []).append(v.name)

    def labels(category: LookupCategory) -> list[str]:
        return [lv.label for lv in cfg.lookups_of(category) if lv.is_active]

    def stages(status: MainStatus) -> list[dict]:
        return [{"name": s.name, "type": s.stage_type, "funnel": s.funnel_code, "probability": s.probability}
                for s in cfg.stages_of(status) if s.is_active]

    return {
        "today": ctx.today.isoformat(),
        "reporting_currency": REPORTING_CURRENCY,
        "current_financial_year": current.label if current else None,
        "financial_years": [
            {"label": fy.label, "start": _iso(fy.start_date), "end": _iso(fy.end_date),
             "quarters": [{"label": q.label, "start": _iso(q.start), "end": _iso(q.end)} for q in fy_quarters(fy)]}
            for fy in cfg.financial_years if fy.is_active],
        "geographies": sorted(g.name for g in cfg.geographies.values() if g.is_active),
        "regions": sorted(({"name": r.name, "geography": cfg.geographies[r.geography_id].name}
                           for r in cfg.regions.values() if r.is_active), key=lambda r: (r["geography"], r["name"])),
        "classifications": [{"code": c.code, "name": c.name, "values": values.get(c.id, [])}
                            for c in cfg.classifications if c.is_active],
        "lead_sources": labels(LookupCategory.LEAD_SOURCE),
        "lead_types": labels(LookupCategory.LEAD_TYPE),
        "opportunity_stages": stages(MainStatus.OPPORTUNITY),
        "lead_stages": stages(MainStatus.LEAD),
    }


# --- accounts -------------------------------------------------------------------------------------------------------

async def search_accounts(ctx: Context, p: SearchAccountsParams) -> dict[str, Any]:
    """The Accounts register (shared reference data), by name or code."""
    pattern = f"%{p.query.strip()}%"
    conditions = [Account.is_hidden.is_(False), or_(Account.name.ilike(pattern), Account.code.ilike(pattern))]
    total = (await ctx.db.execute(select(func.count()).select_from(Account).where(*conditions))).scalar_one()
    rows = list((await ctx.db.execute(
        select(Account).where(*conditions).order_by(*account_svc.account_order_by(ctx.cfg, "name", False)).limit(_cap(p.limit))
    )).scalars())
    figures = await account_svc.account_figures(ctx.db, ctx.cfg, rows)
    names = await user_names(ctx.db, [a.owner_id for a in rows])
    out = _page([{"id": str(a.id), "code": a.code, "name": a.name, "lifecycle": a.lifecycle_status,
                  "owner": names.get(a.owner_id, ""), "open_pipeline": _usd(figures[a.id].open_pipeline),
                  "customer_value": _usd(figures[a.id].customer_value)} for a in rows], total, 0, {"query": p.query.strip()})
    out["next_offset"] = None  # a search, not a list: narrow the query instead of paging
    return out


async def _find_account(ctx: Context, p: GetAccountParams) -> Account:
    if p.id:
        found = await _account_where(ctx, Account.id == p.id)
    elif p.code is not None:
        found = await _account_where(ctx, func.lower(Account.code) == p.code.strip().lower())
    else:
        found = await _account_where(ctx, func.lower(Account.name) == " ".join((p.name or "").split()).lower())
    if not found:
        raise NoData("Account not found." + (" Use search_accounts to find the exact name." if p.name else ""))
    if len(found) > 1:
        raise Clarify("account", f"{len(found)} accounts are named '{found[0].name}'. Call again with the code.", [
            Option(str(a.id), f"{a.name} ({a.code})", " · ".join(filter(None, (a.lifecycle_status, a.hq))) or None)
            for a in found])
    return found[0]


async def _key_contacts(ctx: Context, account: Account) -> list[dict]:
    key_roles = {lv.id for lv in ctx.cfg.lookups_of(LookupCategory.CONTACT_ROLE) if lv.is_key_role}
    rows = (await ctx.db.execute(
        select(Contact).where(Contact.account_id == account.id, Contact.status == ContactStatus.ACTIVE.value,
                              Contact.account_role_id.in_(key_roles))
        .order_by(Contact.first_name, Contact.last_name).limit(settings.mcp_max_rows)
    )).scalars()
    out = []
    for c in rows:
        row = {"name": c.full_name, "role": ctx.cfg.lookup_label(c.account_role_id), "designation": c.designation}
        if settings.mcp_include_contact_details:
            row |= {"email": c.email, "phone": c.mobile or c.office_phone}
        out.append(row)
    return out


async def get_account(ctx: Context, p: GetAccountParams) -> dict[str, Any]:
    account = await _find_account(ctx, p)
    cfg, scope = ctx.cfg, ctx.scope
    fig = (await account_svc.account_figures(ctx.db, cfg, [account], by_fy=True))[account.id]
    parent = await ctx.db.get(Account, account.parent_account_id) if account.parent_account_id else None
    geography, region = cfg.geographies.get(account.geography_id), cfg.regions.get(account.region_id)
    vertical = cfg.values.get(account.vertical_value_id)
    out: dict[str, Any] = {
        "id": str(account.id), "code": account.code, "name": account.name, "account_status": account.account_status,
        "lifecycle": account.lifecycle_status, "engagement": account.engagement_status,
        "owner": (await user_names(ctx.db, [account.owner_id])).get(account.owner_id, ""),
        "type": cfg.lookup_label(account.account_type_id) or None, "parent_account": parent.name if parent else None,
        "headquarters": account.hq, "geography": geography.name if geography else None,
        "region": region.name if region else None, "vertical": vertical.name if vertical else None,
        "website": account.website, "description": account.description, "strategic": account.is_strategic,
        "customer_since": _iso(fig.customer_since), "last_interaction": _iso(account.last_interaction_date),
        "reporting_currency": REPORTING_CURRENCY,
        "figures_cover": "the whole account, as on the Accounts screen; the opportunity and lead lists below only "
                         "what this user can see",
        "figures": {
            "customer_value": _usd(fig.customer_value), "current_financial_year": fig.current_fy,
            "won_this_fy": _usd(fig.won_this_fy), "won_this_fy_count": fig.won_this_fy_count,
            "open_pipeline": _usd(fig.open_pipeline), "weighted_pipeline": _usd(fig.weighted_pipeline),
            "open_opportunity_count": fig.open_opportunity_count, "open_order_value": _usd(fig.open_order_value),
            "open_order_count": fig.open_order_count, "contact_count": fig.contact_count,
            "order_value_by_fy": [{"fy": r["fy"], "value": _usd(r["value"])} for r in fig.order_value_by_fy],
        },
    }
    if scope.can("contact.view"):
        out["key_contacts"] = await _key_contacts(ctx, account)
    if scope.can("opportunity.view"):
        conditions = opp_svc.scoped_conditions(cfg, scope, opp_svc.OpportunityFilters(
            account_id=account.id, state=OpportunityState.OPEN))
        out["open_opportunities"] = await _opportunity_rows(ctx, conditions, _value_order(), _cap(TOP_OPPORTUNITIES), 0)
        out["open_opportunities_visible"] = await _count(ctx, Opportunity, conditions)
    if scope.can("lead.view"):
        out["open_leads_visible"] = await _count(ctx, Lead, lead_svc.scoped_conditions(
            scope, lead_svc.LeadFilters(account_id=account.id, status=LeadStatus.OPEN)))
    if scope.can("activity.view"):
        out["recent_activities"] = await _recent_activities(ctx, Activity.account_id == account.id)
    return out


# --- opportunities --------------------------------------------------------------------------------------------------

async def _count(ctx: Context, model, conditions: list) -> int:
    return (await ctx.db.execute(select(func.count()).select_from(model).where(*conditions))).scalar_one()


def _value_order() -> list:
    return [opp_svc.value_usd_expr().desc(), Opportunity.code]


def _opportunity_row(ctx: Context, opp: Opportunity, r: OpportunityRead) -> dict[str, Any]:
    return {"id": str(r.id), "code": r.code, "name": r.name, "account": r.account_name, "owner": r.owner_name,
            "stage": r.sub_stage_name, "funnel": r.funnel_code, "value": _usd(r.estimated_value_usd),
            "probability": r.probability, "expected_close": _iso(r.expected_close_date),
            "actual_close": _iso(r.actual_close_date),
            "days_open": opp_svc.days_open(opp, ctx.today) if r.is_open else None,
            "attention": opp_svc.attention_flags(opp, ctx.today) if r.needs_attention else []}


async def _opportunity_rows(ctx: Context, conditions: list, order: list, limit: int, offset: int) -> list[dict]:
    rows = list((await ctx.db.execute(
        select(Opportunity).where(*conditions).order_by(*order).offset(offset).limit(limit)
    )).scalars())
    reads = await opp_svc.serialize(ctx.db, ctx.cfg, ctx.scope, rows, ctx.today)
    return [_opportunity_row(ctx, o, r) for o, r in zip(rows, reads, strict=True)]


async def list_opportunities(ctx: Context, p: ListOpportunitiesParams) -> dict[str, Any]:
    account_id, account = await _account(ctx, p.account)
    owner_id, owner = await _owner(ctx, p.owner)
    start, end, period = _period(ctx, p.close_period)
    conditions = opp_svc.scoped_conditions(ctx.cfg, ctx.scope, opp_svc.OpportunityFilters(
        state=_STATES[p.state], account_id=account_id, owner_id=owner_id, funnel_code=p.funnel))
    closed = p.state in (OpportunityStateParam.WON, OpportunityStateParam.LOST)
    if start and end:
        # An open deal has no actual close date, so "any" reads the actual date of closed deals, else the expected one.
        conditions.append(func.coalesce(Opportunity.actual_close_date, Opportunity.expected_close_date).between(start, end)
                          if p.state == OpportunityStateParam.ANY
                          else (Opportunity.actual_close_date if closed else Opportunity.expected_close_date).between(start, end))
    if p.min_value is not None:
        conditions.append(opp_svc.value_usd_expr() >= p.min_value)
    order = _value_order()
    if p.sort == OpportunitySortParam.CLOSE_DATE:
        column = Opportunity.actual_close_date if closed else Opportunity.expected_close_date
        order = [column.is_(None), column.desc() if closed else column.asc(), Opportunity.code]
    total = await _count(ctx, Opportunity, conditions)
    rows = await _opportunity_rows(ctx, conditions, order, _cap(p.limit), p.offset)
    return _page(rows, total, p.offset, {
        "state": p.state.value, "owner": owner, "account": account, "close_period": period,
        "funnel": p.funnel.value if p.funnel else None,
        "min_value": f"{REPORTING_CURRENCY} {p.min_value:,.0f}" if p.min_value is not None else None})


async def get_opportunity(ctx: Context, p: GetOpportunityParams) -> dict[str, Any]:
    cfg, cap = ctx.cfg, settings.mcp_max_rows
    opp = await _opportunity(ctx, code=p.code, opp_id=p.id)
    read = (await opp_svc.serialize(ctx.db, cfg, ctx.scope, [opp], ctx.today))[0]
    items = await lines.line_item_reads(ctx.db, cfg, await lines.line_items(ctx.db, opp.id))
    # A dropped line's schedule is kept in the app but not counted; left out here so the rows agree with the total.
    dropped = {i.id for i in items if i.status == LineStatus.DROPPED.value}
    revenue = await delivery.revenue_summary(ctx.db, cfg, opp)
    revenue_rows = [r for r in revenue.items if r.line_item_id not in dropped]
    history = await opp_svc.history(ctx.db, cfg, opp, ctx.today)
    journey = opp_svc.journey_summary(opp, history, ctx.today)
    out = _opportunity_row(ctx, opp, read) | {
        "reporting_currency": REPORTING_CURRENCY, "weighted_value": _usd(read.weighted_value_usd),
        "deal_currency": read.currency, "value_in_deal_currency": _usd(read.estimated_value),
        "state": "on_hold" if read.on_hold and read.is_open else read.stage_type.value,
        "days_in_stage": read.days_in_stage, "reporting_manager": read.manager_name or None,
        "geography": read.geography_name or None, "region": read.region_name or None,
        "lead": read.lead_code or None, "lead_type": read.lead_type or None, "lead_source": read.lead_source or None,
        "business_category": read.business_category or None, "description": read.description,
        "next_step": read.next_step, "next_follow_up": _iso(read.next_follow_up_date),
        "loss_reason": read.loss_reason or None, "hold_reason": read.hold_reason or None,
        "created": _iso(read.created_at), "classifications": _classifications(ctx, read.classifications),
        "contributors": [{"name": c.user_name, "role": c.role} for c in read.contributors],
        "line_items": [
            {"line": i.line_number, "type": i.item_type, "sbu": i.sbu, "offering": i.offering or None,
             "product": i.product or None, "classifications": _classifications(ctx, i.classifications),
             "description": i.description, "value": _usd(i.line_value_usd), "status": i.status} for i in items[:cap]],
        "line_item_total_rows": len(items),
        "revenue": [
            {"date": _iso(r.revenue_date), "type": r.revenue_type or None, "line": r.line_number,
             "description": r.description, "value": _usd(r.amount_usd), "status": r.status} for r in revenue_rows[:cap]],
        "revenue_total_rows": len(revenue_rows), "revenue_total": _usd(revenue.total_usd),
        "stage_history": [
            {"from": h.from_sub_stage or None, "to": h.to_sub_stage, "date": _iso(h.effective_date),
             "days_in_stage": h.days_in_stage, "probability": h.probability, "moved_back": h.is_backward,
             "current": h.is_current, "changed_by": h.changed_by_name or None} for h in history[-cap:]],
        "journey": {"start": _iso(journey.start_date), "end": _iso(journey.end_date), "total_days": journey.total_days,
                    "outcome": journey.outcome, "longest_stage": journey.longest_stage or None,
                    "longest_stage_days": journey.longest_days,
                    "days_by_funnel": {f.funnel_code: f.days for f in journey.by_funnel}},
    }
    if ctx.scope.can("activity.view"):
        out["recent_activities"] = await _recent_activities(ctx, Activity.opportunity_id == opp.id)
    return out


def _classifications(ctx: Context, chosen: dict[UUID, UUID]) -> dict[str, str]:
    out = {}
    for cls_id, value_id in chosen.items():
        cls, value = ctx.cfg.classification(cls_id), ctx.cfg.values.get(value_id)
        if cls and value:
            out[cls.name] = value.name
    return out


# --- leads ----------------------------------------------------------------------------------------------------------

async def list_leads(ctx: Context, p: ListLeadsParams) -> dict[str, Any]:
    owner_id, owner = await _owner(ctx, p.owner)
    source = ctx.resolver.lookup("lead_source", LookupCategory.LEAD_SOURCE, "lead source", p.source)
    start, end, period = _period(ctx, p.created_period)
    conditions = lead_svc.scoped_conditions(ctx.scope, lead_svc.LeadFilters(
        status=_LEAD_STATES[p.status], owner_id=owner_id, lead_source_id=source[0] if source else None,
        created_from=start, created_to=end))
    total = await _count(ctx, Lead, conditions)
    rows = list((await ctx.db.execute(
        select(Lead).where(*conditions).order_by(Lead.created_at.desc(), Lead.code).offset(p.offset).limit(_cap(p.limit))
    )).scalars())
    reads = await lead_svc.serialize(ctx.db, ctx.cfg, ctx.scope, rows, ctx.today)
    return _page([{"id": str(r.id), "code": r.code, "name": r.name, "company": r.account_name, "owner": r.owner_name,
                   "stage": r.sub_stage_name, "status": r.status, "source": r.lead_source or None,
                   "created": _iso(r.created_at), "value": _usd(r.indicative_value_usd)} for r in reads],
                 total, p.offset, {"status": p.status.value, "owner": owner, "source": source[1] if source else None,
                                   "created_period": period})


# --- activities -----------------------------------------------------------------------------------------------------

async def _activity_rows(ctx: Context, conditions: list, limit: int, offset: int = 0) -> list[dict]:
    """`conditions` include the activity scope. Subjects only: the notes stay in CRMpulse."""
    rows = list((await ctx.db.execute(
        select(Activity).where(*conditions).order_by(Activity.activity_at.desc(), Activity.code).offset(offset).limit(limit)
    )).scalars())
    names = await user_names(ctx.db, [a.owner_id for a in rows])
    accounts = dict((await ctx.db.execute(
        select(Account.id, Account.name).where(Account.id.in_({a.account_id for a in rows}))
    )).tuples().all()) if rows else {}
    records: dict[UUID, str] = {}
    for model, ids in ((Lead, {a.lead_id for a in rows if a.lead_id}),
                       (Opportunity, {a.opportunity_id for a in rows if a.opportunity_id})):
        if ids:
            found = await ctx.db.execute(select(model.id, model.code, model.name).where(model.id.in_(ids)))
            records.update({i: f"{code} · {name}" for i, code, name in found.tuples()})
    return [{"date": _iso(a.activity_at), "type": ctx.cfg.lookup_label(a.type_id),
             "purpose": ctx.cfg.lookup_label(a.purpose_id) or None, "subject": a.subject,
             "owner": names.get(a.owner_id, ""), "account": accounts.get(a.account_id, ""),
             "related_record": records.get(a.lead_id or a.opportunity_id)} for a in rows]


async def _recent_activities(ctx: Context, condition) -> list[dict]:
    """The last ones that have happened (planned activities are in list_activities)."""
    return await _activity_rows(ctx, [*activity_scope_conditions(ctx.scope), condition,
                                      Activity.activity_at <= datetime.now(UTC)], _cap(RECENT_ACTIVITIES))


async def list_activities(ctx: Context, p: ListActivitiesParams) -> dict[str, Any]:
    account_id, account = await _account(ctx, p.account)
    opp = None
    if p.opportunity and p.opportunity.strip():
        opp_id = _as_uuid(p.opportunity)
        opp = await _opportunity(ctx, opp_id=opp_id, code=None if opp_id else p.opportunity)
    owner_id, owner = await _owner(ctx, p.owner)
    start, end, period = _period(ctx, p.period)
    conditions = activity_filter_conditions(ctx.scope, account_id=account_id, opportunity_id=opp.id if opp else None,
                                            owner_id=owner_id, date_from=start, date_to=end)
    total = await _count(ctx, Activity, conditions)
    return _page(await _activity_rows(ctx, conditions, _cap(p.limit), p.offset), total, p.offset, {
        "account": account, "opportunity": f"{opp.code} · {opp.name}" if opp else None, "owner": owner, "period": period})
