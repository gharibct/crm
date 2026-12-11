"""Lead Insights (decision 2026-12-11, docs/REQUIREMENTS.md "Lead Insights"): Sales Insights' sibling for leads, over
the caller's visibility scope.

The figure is always the number of leads, dated by their created date (financial year, quarter, month). Filters are
sets per group (values within a group OR-ed, groups AND-ed) exactly as in Sales Insights, whose Dataset / Explorer /
facet code this page reuses (services/analysis.py): Financial year (one, mandatory), Quarter, Month, Lead status (the
default Open, `any` = every status), Lead type, Lead source, Salesperson. Targets don't exist for leads.

Loaded leads are cached per visibility (analysis_cache.py), so filter clicks and the record grid are quick."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from fastapi import Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope
from app.models.lead import Lead
from app.schemas.analysis import Facet
from app.schemas.common import Page
from app.schemas.enums import AnalysisOutput, LeadStatus
from app.schemas.lead_analysis import LeadRecord, LeadSummary
from app.services import analysis as base
from app.services import analysis_cache
from app.services import leads as lead_svc
from app.services.reference import ConfigSnapshot, unprocessable

LEAD_GROUPS: tuple[tuple[str, str], ...] = (
    ("fy", "Financial year"), ("quarter", "Quarter"), ("month", "Month"), ("status", "Lead status"),
    ("lead_type", "Lead type"), ("lead_source", "Lead source"), ("owner", "Salesperson"),
)
LEAD_KEYS = [k for k, _ in LEAD_GROUPS]
STATUS_LABELS = {LeadStatus.OPEN.value: "Open", LeadStatus.CONVERTED.value: "Converted",
                 LeadStatus.DISQUALIFIED.value: "Disqualified"}
FIXED_VALUES = {"quarter": base.FIXED_VALUES["quarter"], "month": base.FIXED_VALUES["month"],
                "status": list(STATUS_LABELS)}
RECORD_SORTS = {"name", "-name", "created", "-created"}


def query_params(
    group_by: str = Query(default="owner", description="A filter group key: owner, lead_source, lead_type, status, ..."),
    fy: list[str] | None = Query(default=None, description="ONE financial year (mandatory; default the current year)."),
    quarter: list[str] | None = Query(default=None),
    month: list[str] | None = Query(default=None, description="FY month 1..12."),
    status: list[str] | None = Query(default=None, description="open / converted / disqualified (default open); 'any': every status."),
    lead_type: list[str] | None = Query(default=None),
    lead_source: list[str] | None = Query(default=None),
    owner: list[str] | None = Query(default=None),
) -> base.AnalysisQuery:
    chosen = base.chosen_values({"fy": fy, "quarter": quarter, "month": month, "status": status,
                                 "lead_type": lead_type, "lead_source": lead_source, "owner": owner})
    base.require_single_year(chosen)
    # A count of leads: the shared explorer's count output (what it adds up per record is 1).
    return base.AnalysisQuery(output=AnalysisOutput.SALES_COUNT, group_by=group_by,
                              selected={k: frozenset(v) for k, v in chosen.items()})


@dataclass(frozen=True)
class LeadRow:
    id: UUID
    code: str
    name: str
    sub_stage_id: UUID
    created: date
    converted_opportunity_id: UUID | None


async def _load(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope) -> base.Dataset:
    """One fact per visible lead, at its created date. Only the columns used (53,000+ leads on live data)."""
    rows = (await db.execute(
        select(Lead.id, Lead.code, Lead.name, Lead.account_id, Lead.owner_id, Lead.sub_stage_id, Lead.lead_type_id,
               Lead.lead_source_id, Lead.status, Lead.created_at, Lead.converted_opportunity_id)
        .where(*lead_svc.scoped_conditions(scope, lead_svc.LeadFilters()))
    )).all()
    facts = []
    for r in rows:
        dims = {"owner": base._str(r.owner_id), "account": base._str(r.account_id), "lead_type": base._str(r.lead_type_id),
                "lead_source": base._str(r.lead_source_id), "status": r.status}
        item = base.Item(id=r.id, dims=dims, lead=LeadRow(r.id, r.code, r.name, r.sub_stage_id, r.created_at.date(), r.converted_opportunity_id))
        facts.append(base.Fact(item=item, amount=1.0, dims=base._period(cfg, r.created_at.date())))
    return base.Dataset(facts, set(), *(await base._names(db, facts)))


def _labels(cfg: ConfigSnapshot, data: base.Dataset) -> base.Labels:
    return base._labels(cfg, data, group_names=dict(LEAD_GROUPS), value_names={"status": STATUS_LABELS})


def _effective(cfg: ConfigSnapshot, q: base.AnalysisQuery) -> dict[str, frozenset[str]]:
    """The filters as applied: one financial year (default the current one); Lead status defaults to Open, 'any' =
    every status (the user removed the default)."""
    sel = dict(q.selected)
    if "fy" not in sel:
        current = cfg.current_fy
        if current is None:
            raise unprocessable("Configure a financial year first.", "NO_FINANCIAL_YEAR")
        sel["fy"] = frozenset({str(current.id)})
    if "status" not in sel:
        sel["status"] = frozenset({LeadStatus.OPEN.value})
    elif base.ANY in sel["status"]:
        sel.pop("status")
    return sel


async def _explorer(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: base.AnalysisQuery) -> tuple[base.Explorer, dict]:
    data = await analysis_cache.get(analysis_cache.LEADS, base.visibility_key(scope, "lead"), lambda: _load(db, cfg, scope))
    ex, sel = base.Explorer(cfg, q, data), _effective(cfg, q)
    base.with_inactive(cfg, ex, sel)
    return ex, sel


async def summary(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: base.AnalysisQuery) -> LeadSummary:
    if q.group_by not in LEAD_KEYS:
        raise unprocessable(f"Group by one of: {', '.join(LEAD_KEYS)}.")
    ex, sel = await _explorer(db, cfg, scope, q)
    labels = _labels(cfg, ex.data)
    b = base.breakdown(ex, cfg, sel, q.group_by)
    rows, others = base.summary_rows(ex, labels, b)
    return LeadSummary(
        fy_label=", ".join(labels.value("fy", f) for f in b.fys) if b.fys else "All years",
        total=b.total, prior_total=b.prior_total, prior_label=b.prior_label, quarters=b.quarters,
        group_by=q.group_by, group_label=labels.group(q.group_by), quarter_totals=b.quarter_totals,
        rows=rows, others=others, facets=base.facets(ex, sel, labels, LEAD_KEYS, LEAD_KEYS, FIXED_VALUES),
    )


async def facet_search(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: base.AnalysisQuery, key: str,
                       search: str) -> Facet:
    """One long facet (the salespeople) narrowed by name."""
    if key not in LEAD_KEYS:
        raise unprocessable("Unknown filter group.")
    ex, sel = await _explorer(db, cfg, scope, q)
    return base.narrowed_facet(ex, sel, _labels(cfg, ex.data), key, search)


async def records(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: base.AnalysisQuery, search: str | None,
                  sort: str, page: PaginationParams) -> Page[LeadRecord]:
    """The leads behind the figures."""
    if sort not in RECORD_SORTS:
        raise unprocessable(f"sort must be one of: {', '.join(sorted(RECORD_SORTS))}.")
    ex, sel = await _explorer(db, cfg, scope, q)
    labels = _labels(cfg, ex.data)
    needle = search.strip().lower() if search and search.strip() else None
    out: list[LeadRecord] = []
    for fact in ex.matching(sel):
        item, lead = fact.item, fact.item.lead
        account = labels.value("account", item.dims["account"])
        if needle and needle not in lead.code.lower() and needle not in lead.name.lower() and needle not in account.lower():
            continue
        out.append(LeadRecord(
            id=lead.id, code=lead.code, name=lead.name, account=account, owner=labels.value("owner", item.dims["owner"]),
            stage=cfg.stage(lead.sub_stage_id).name, lead_type=labels.value("lead_type", item.dims["lead_type"]),
            lead_source=labels.value("lead_source", item.dims["lead_source"]),
            status=labels.value("status", item.dims["status"]), created=lead.created,
            converted_opportunity_id=lead.converted_opportunity_id,
        ))
    key = sort.lstrip("-")
    out.sort(key=(lambda r: r.name.lower()) if key == "name" else (lambda r: (r.created, r.code)), reverse=sort.startswith("-"))
    return Page(items=out[page.skip:page.skip + page.limit], total=len(out), skip=page.skip, limit=page.limit)


# Saved views reuse Sales Insights' (services/analysis.py), kept apart by page.
LEADS_PAGE = "leads"
