"""Analysis Explorer (decision 2026-12-11, docs/REQUIREMENTS.md "Analysis Explorer"): one slice-and-dice page for
heads, over the caller's visibility scope.

Every figure is built from *facts*: one dated amount of one deal under the chosen output.
- Sales Value / Sales Count / Weighted Pipeline (the sales measure): a closed deal at its actual close date, an open or
  on-hold deal at its expected close date, at its whole USD value (weighted = value x probability; open deals only).
- Revenue Value (the revenue measure): a won deal's bookings (services/bookings.split, its L0 / L0-X tag following the
  L0-X setting), an open or on-hold deal's revenue rows (none: its value with no date), a lost deal's value at its
  actual close date.
Leads have their own page (services/lead_analysis.py), built on the same Dataset / Explorer / facet code below.

Filters are sets per group (values within a group are OR-ed, groups AND-ed). A deal's line-level classifications
(SBU, Service Offering, Product, ...) live on its lines: under such a filter a deal counts the share of its line value
on matching lines, and a revenue row on one line counts only when that line matches (as the dashboards do).
Facet totals show each value's figure under every *other* filter, so the lists say what a click would give.

Everything is computed in memory over the scoped deals, like the dashboards; Customer Order values never count.
The loaded deals are cached per visibility until something they are built from changes (analysis_cache.py)."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope
from app.models.accounts import Account
from app.models.analysis import AnalysisSavedView
from app.models.opportunity import Opportunity, OpportunityLineItem
from app.models.users import User
from app.schemas.analysis import (
    AnalysisRecord,
    AnalysisSummary,
    Facet,
    FacetValue,
    QuarterKpi,
    SavedViewIn,
    SavedViewUpdate,
    SummaryRow,
)
from app.schemas.common import Page
from app.schemas.enums import AnalysisOutcome, AnalysisOutput, FunnelCode, Measure, StageType
from app.services import analysis_cache
from app.services import analytics as an
from app.services import bookings as booking_svc
from app.services import opportunities as opp_svc
from app.services import opportunity_lines as opp_lines
from app.services import sales_common as common
from app.services.reference import REPORTING_CURRENCY, ConfigSnapshot, fy_months, fy_quarters, unprocessable

NONE = "none"
HOLD = "hold"  # funnel bucket of a deal on hold (user decision 2026-12-11), as in the Funnel Matrix
INACTIVE = "inactive"  # one filter option per group: every record whose value is inactive (like "Not set")
ANY = "any"  # outcome=any: every deal status (the default Won removed)
COUNTS = {AnalysisOutput.SALES_COUNT}
# Groups whose values have a natural order (the rest are listed largest first).
ORDERED = ("fy", "quarter", "month", "outcome", "funnel")
FIXED_GROUPS: tuple[tuple[str, str], ...] = (
    # Plain sales words (decision 2026-12-11): "Deal status", not "Outcome"; "Funnel", not "Funnel code".
    ("fy", "Financial year"), ("quarter", "Quarter"), ("month", "Month"), ("outcome", "Deal status"),
    ("funnel", "Funnel"), ("geography", "Geography"), ("region", "Region"), ("owner", "Salesperson"),
    ("manager", "Manager"), ("account", "Account"), ("lead_source", "Lead source"),
    ("business_category", "Business category"),
)
OUTCOME_LABELS = {AnalysisOutcome.WON.value: "Won", AnalysisOutcome.OPEN.value: "Open",
                  AnalysisOutcome.HOLD.value: "On hold", AnalysisOutcome.LOST.value: "Lost"}
# The code stays visible (salespeople know L1 / L2) next to what it means.
FUNNEL_LABELS = {FunnelCode.L0.value: "L0 · Won", FunnelCode.L0X.value: "L0-X · Won, extension / later year",
                 FunnelCode.L1.value: "L1 · Commit", FunnelCode.L2.value: "L2 · Best case",
                 FunnelCode.L3.value: "L3 · Pipeline", HOLD: "Hold", FunnelCode.LOST.value: "Lost"}
FUNNEL_ORDER = [c.value for c in (FunnelCode.L0, FunnelCode.L0X, FunnelCode.L1, FunnelCode.L2, FunnelCode.L3)] + [
    HOLD, FunnelCode.LOST.value]
# Long lists (accounts, salespeople) show this many values; the rest are counted in Facet.more.
FACET_LIMIT = 60
SUMMARY_LIMIT = 50


@dataclass
class AnalysisQuery:
    output: AnalysisOutput = AnalysisOutput.SALES_VALUE
    group_by: str = "owner"
    selected: dict[str, frozenset[str]] = field(default_factory=dict)


def chosen_values(groups: dict[str, list[str] | None]) -> dict[str, set[str]]:
    """{group: values} from the repeatable / comma-joined query parameters, groups with nothing left out."""
    return {key: {v for item in values for v in item.split(",") if v} for key, values in groups.items() if values}


def require_single_year(chosen: dict[str, set[str]]) -> None:
    """The financial year is mandatory and single (user decision 2026-12-11)."""
    if len(chosen.get("fy", ())) > 1 or NONE in chosen.get("fy", ()):
        raise unprocessable("Pick one financial year.")


def query_params(
    output: AnalysisOutput = Query(default=AnalysisOutput.SALES_VALUE),
    group_by: str = Query(default="owner", description="A filter group key: owner, geography, cls:<id>, ..."),
    fy: list[str] | None = Query(default=None, description="ONE financial year (mandatory; default the current year)."),
    quarter: list[str] | None = Query(default=None),
    month: list[str] | None = Query(default=None, description="FY month 1..12."),
    outcome: list[str] | None = Query(default=None, description="won / open / hold / lost (default won); 'any': every status."),
    funnel: list[str] | None = Query(default=None),
    geography: list[str] | None = Query(default=None),
    region: list[str] | None = Query(default=None),
    owner: list[str] | None = Query(default=None),
    manager: list[str] | None = Query(default=None),
    account: list[str] | None = Query(default=None),
    lead_source: list[str] | None = Query(default=None),
    business_category: list[str] | None = Query(default=None),
    cls: list[str] | None = Query(default=None, description="Repeatable '<classification id>:<value id or none>'."),
) -> AnalysisQuery:
    chosen = chosen_values({"fy": fy, "quarter": quarter, "month": month, "outcome": outcome, "funnel": funnel,
                            "geography": geography, "region": region, "owner": owner, "manager": manager,
                            "account": account, "lead_source": lead_source, "business_category": business_category})
    for item in cls or []:
        cls_id, sep, value = item.partition(":")
        if not sep or not value:
            raise unprocessable("cls must be '<classification id>:<value id>'")
        chosen.setdefault(f"cls:{cls_id}", set()).add(value)
    require_single_year(chosen)
    return AnalysisQuery(output=output, group_by=group_by, selected={k: frozenset(v) for k, v in chosen.items() if v})


@dataclass
class Item:
    """One opportunity (or lead: services/lead_analysis.py) with its dimension values."""

    id: UUID
    dims: dict[str, str]
    # Active lines: {line id: (USD line value, {"cls:<id>": value id} of the line-level classifications)}.
    lines: dict[UUID, tuple[float, dict[str, str]]] = field(default_factory=dict)
    row: an.Row | None = None
    lead: Any = None  # the lead's row, for Lead Insights


@dataclass
class Fact:
    item: Item
    amount: float
    dims: dict[str, str]  # fy, quarter, month, outcome, funnel
    line_id: UUID | None = None  # a revenue row on one line


@dataclass
class Dataset:
    """What one load produces. Independent of the filters, so it is cached and shared between requests."""

    facts: list[Fact]
    line_keys: set[str]
    users: dict[UUID, str]
    accounts: dict[UUID, str]
    inactive_users: set[UUID]
    by_fy: dict[str, list[Fact]] = field(default_factory=dict)
    # Filled on first use: every group's totals with no filter, and each deal's split over a line-level group.
    unfiltered: dict[str, dict] = field(default_factory=dict)
    splits: dict[tuple[UUID, str], list[tuple[str, float]]] = field(default_factory=dict)

    def __post_init__(self):
        for fact in self.facts:
            self.by_fy.setdefault(fact.dims["fy"], []).append(fact)


Tally = dict[str, tuple[float, set[UUID]]]  # {value: (amount, deals)}


class Explorer:
    """The facts of one output plus the filter arithmetic over them."""

    def __init__(self, cfg: ConfigSnapshot, q: AnalysisQuery, data: Dataset):
        self.cfg, self.q, self.data = cfg, q, data
        self.facts, self.line_keys = data.facts, data.line_keys
        self.is_count = q.output in COUNTS
        self._fractions: dict[tuple, float] = {}

    # --- filter arithmetic -------------------------------------------------------------------------------------
    def value_of(self, fact: Fact, key: str) -> str:
        return fact.dims.get(key) or fact.item.dims.get(key, NONE)

    def values_of(self, key: str) -> set[str]:
        """Every value `key` takes in the facts (line values for line-level groups)."""
        if key in self.line_keys:
            return {values.get(key, NONE) for f in self.facts for _, values in f.item.lines.values()} | {NONE}
        return {self.value_of(f, key) for f in self.facts}

    def fraction(self, fact: Fact, line_sel: dict[str, frozenset[str]]) -> float:
        """Share of the fact that matches the line-level filters (1 without any)."""
        if not line_sel:
            return 1.0
        item = fact.item
        if fact.line_id is not None and fact.line_id in item.lines:
            values = item.lines[fact.line_id][1]
            return 1.0 if all(values.get(k, NONE) in s for k, s in line_sel.items()) else 0.0
        cache_key = (item.id, tuple(sorted(line_sel.items())))
        if cache_key in self._fractions:
            return self._fractions[cache_key]
        if not item.lines:
            share = 1.0 if all(NONE in s for s in line_sel.values()) else 0.0
        else:
            lines = list(item.lines.values())
            hit = [v for v, values in lines if all(values.get(k, NONE) in s for k, s in line_sel.items())]
            total = sum(v for v, _ in lines)
            share = (sum(hit) / total) if total > 0 else len(hit) / len(lines)
        self._fractions[cache_key] = share
        return share

    def split(self, fact: Fact, key: str, others: dict[str, frozenset[str]]) -> list[tuple[str, float]]:
        """[(value of the line-level group `key`, share of the fact on it)] under the other line-level filters."""
        item = fact.item
        on_line = fact.line_id is not None and fact.line_id in item.lines
        reusable = not others and not on_line
        if reusable and (found := self.data.splits.get((item.id, key))) is not None:
            return found
        if on_line:
            candidates = {item.lines[fact.line_id][1].get(key, NONE)}
        else:
            candidates = {values.get(key, NONE) for _, values in item.lines.values()} or {NONE}
        shares = [(v, self.fraction(fact, {**others, key: frozenset({v})})) for v in candidates]
        out = [(v, share) for v, share in shares if share > 0]
        if reusable:
            self.data.splits[(item.id, key)] = out
        return out

    def matching(self, sel: dict[str, frozenset[str]]) -> Iterable[Fact]:
        """The facts passing the filters of `sel` that are not line-level."""
        plain = [(k, s) for k, s in sel.items() if k not in self.line_keys]
        pool = self.facts
        # One year is almost always chosen: walk only its facts.
        if len(years := sel.get("fy", frozenset())) == 1:
            pool = self.data.by_fy.get(next(iter(years)), [])
            plain = [(k, s) for k, s in plain if k != "fy"]
        for fact in pool:
            dims, item_dims = fact.dims, fact.item.dims
            for k, wanted in plain:
                if (dims.get(k) or item_dims.get(k, NONE)) not in wanted:
                    break
            else:
                yield fact

    def tally(self, sel: dict[str, frozenset[str]], key: str | None) -> Tally:
        """{value of `key`: (amount, deals)} over the facts passing `sel` (key None: one bucket "")."""
        line_sel = {k: s for k, s in sel.items() if k in self.line_keys}
        by_line = key in self.line_keys
        others = {k: s for k, s in line_sel.items() if k != key}
        wanted = sel.get(key) if by_line else None
        amounts: dict[str, float] = defaultdict(float)
        deals: dict[str, set[UUID]] = defaultdict(set)
        for fact in self.matching(sel):
            if by_line:
                for value, share in self.split(fact, key, others):
                    if wanted is None or value in wanted:
                        amounts[value] += fact.amount * share
                        deals[value].add(fact.item.id)
            else:
                share = self.fraction(fact, line_sel)
                if share > 0:
                    value = "" if key is None else self.value_of(fact, key)
                    amounts[value] += fact.amount * share
                    deals[value].add(fact.item.id)
        return {v: (amounts[v], deals[v]) for v in amounts}

    def tally_each(self, sel: dict[str, frozenset[str]], keys: list[str]) -> dict[str, Tally]:
        """For every group in `keys`, what `tally(sel without that group, group)` gives, in ONE walk over the facts
        (one walk per group took longer than the web proxy waits). A fact failing exactly one filter still counts in
        that filter's own list; failing two, it counts nowhere."""
        plain = [(k, s) for k, s in sel.items() if k not in self.line_keys]
        line_sel = {k: s for k, s in sel.items() if k in self.line_keys}
        plain_groups = [k for k in keys if k not in self.line_keys]
        line_groups = [(k, {o: s for o, s in line_sel.items() if o != k}) for k in keys if k in self.line_keys]
        amounts: dict[str, dict[str, float]] = {k: defaultdict(float) for k in keys}
        deals: dict[str, dict[str, set[UUID]]] = {k: defaultdict(set) for k in keys}
        for fact in self.facts:
            dims, item_dims, deal = fact.dims, fact.item.dims, fact.item.id
            failed: str | None = None
            misses = 0
            for k, wanted in plain:
                if (dims.get(k) or item_dims.get(k, NONE)) not in wanted:
                    failed = k
                    misses += 1
                    if misses > 1:
                        break
            if misses > 1:
                continue
            groups = plain_groups if failed is None else [failed] if failed in plain_groups else []
            if groups and (share := self.fraction(fact, line_sel)) > 0:
                amount = fact.amount * share
                for k in groups:
                    value = dims.get(k) or item_dims.get(k, NONE)
                    amounts[k][value] += amount
                    deals[k][value].add(deal)
            if failed is None:
                for k, others in line_groups:
                    for value, share in self.split(fact, k, others):
                        amounts[k][value] += fact.amount * share
                        deals[k][value].add(deal)
        return {k: {v: (amounts[k][v], deals[k][v]) for v in amounts[k]} for k in keys}

    def figure(self, bucket: tuple[float, set[UUID]] | None) -> float:
        if bucket is None:
            return 0.0
        return float(len(bucket[1])) if self.is_count else round(bucket[0], 2)


def _fy_of(cfg: ConfigSnapshot, d: date | None) -> tuple[str, str, str]:
    """(fy id, quarter 1..4, FY month 1..12) of a date, "none" outside every financial year."""
    if d is not None:
        for fy in cfg.financial_years:
            if fy.start_date <= d <= fy.end_date:
                month = (d.year - fy.start_date.year) * 12 + d.month - fy.start_date.month + 1
                if d.day < fy.start_date.day:
                    month -= 1
                month = min(max(month, 1), 12)
                return str(fy.id), str((month - 1) // 3 + 1), str(month)
    return NONE, NONE, NONE


def _period(cfg: ConfigSnapshot, d: date | None) -> dict[str, str]:
    fy, quarter, month = _fy_of(cfg, d)
    return {"fy": fy, "quarter": quarter, "month": month}


def _str(v) -> str:
    return str(v) if v else NONE


async def _manager_ids(db: AsyncSession, owner_ids: Iterable[UUID]) -> dict[UUID, UUID | None]:
    wanted = list({u for u in owner_ids if u})
    out: dict[UUID, UUID | None] = {}
    for start in range(0, len(wanted), 500):
        out.update((await db.execute(
            select(User.id, User.reports_to_id).where(User.id.in_(wanted[start:start + 500]))
        )).tuples().all())
    return out


async def _lines(db: AsyncSession, cfg: ConfigSnapshot, ids: list[UUID]) -> dict[UUID, dict[UUID, tuple[float, dict[str, str]]]]:
    """Active lines per opportunity with their line-level classification values."""
    by_code = {c.code: c for c in cfg.classifications}
    builtin = [(f"cls:{by_code[code].id}", getattr(OpportunityLineItem, col))
               for code, col in opp_lines.LINE_COLUMN.items() if code in by_code]
    out: dict[UUID, dict[UUID, tuple[float, dict[str, str]]]] = defaultdict(dict)
    for start in range(0, len(ids), 500):
        found = (await db.execute(
            select(OpportunityLineItem.id, OpportunityLineItem.opportunity_id, OpportunityLineItem.line_value_usd,
                   *(col for _, col in builtin))
            .where(OpportunityLineItem.opportunity_id.in_(ids[start:start + 500]), opp_lines.ACTIVE)
        )).tuples().all()
        extra = await opp_lines.extra_values(db, [r[0] for r in found])
        for line_id, opp_id, amount, *values in found:
            dims = {key: str(v) for (key, _), v in zip(builtin, values, strict=True) if v}
            dims.update({f"cls:{c}": str(v) for c, v in extra.get(line_id, {}).items()})
            out[opp_id][line_id] = (float(amount or 0), dims)
    return out


def _outcome(row: an.Row) -> str:
    if row.stage_type == StageType.WON.value:
        return AnalysisOutcome.WON.value
    if row.stage_type == StageType.LOST.value:
        return AnalysisOutcome.LOST.value
    return AnalysisOutcome.HOLD.value if row.si.on_hold else AnalysisOutcome.OPEN.value


async def _deal_facts(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, output: AnalysisOutput) -> tuple[list[Fact], set[str]]:
    found = list((await db.execute(
        select(Opportunity).where(*opp_svc.scoped_conditions(cfg, scope, opp_svc.OpportunityFilters()))
    )).scalars())
    for opportunity in found:
        db.expunge(opportunity)  # cached beyond this request: must not expire with its session
    rows = an.to_rows(cfg, found)
    ids = [r.si.id for r in rows]
    managers = await _manager_ids(db, (r.si.owner_id for r in rows))
    header = await common.classification_map(db, opp_svc.MODELS, ids)
    lines = await _lines(db, cfg, ids)
    line_keys = {f"cls:{c.id}" for c in cfg.classifications if cfg.is_line_level(c)}
    revenue = await booking_svc.revenue_terms(db, ids) if output == AnalysisOutput.REVENUE_VALUE else {}

    facts: list[Fact] = []
    for r in rows:
        si = r.si
        dims = {
            "geography": _str(si.geography_id), "region": _str(si.region_id), "owner": _str(si.owner_id),
            "manager": _str(managers.get(si.owner_id)), "account": _str(si.account_id),
            "lead_source": _str(si.lead_source_id), "business_category": _str(si.business_category_id),
            **{f"cls:{c}": str(v) for c, v in header.get(si.id, {}).items() if f"cls:{c}" not in line_keys},
        }
        item = Item(id=si.id, dims=dims, lines=lines.get(si.id, {}), row=r)
        outcome = _outcome(r)
        # A held deal leaves its funnel level for Hold, so it is never counted under both (as the Funnel Matrix).
        funnel = (HOLD if outcome == AnalysisOutcome.HOLD.value else
                  r.funnel or (FunnelCode.LOST.value if outcome == AnalysisOutcome.LOST.value else NONE))
        closed = outcome in (AnalysisOutcome.WON.value, AnalysisOutcome.LOST.value)

        def fact(when: date | None, amount: float, code: str = funnel, line_id: UUID | None = None) -> Fact:
            return Fact(item=item, amount=amount, line_id=line_id,
                        dims={**_period(cfg, when), "outcome": outcome, "funnel": code})

        if output == AnalysisOutput.WEIGHTED_PIPELINE:
            if outcome == AnalysisOutcome.OPEN.value:
                facts.append(fact(si.expected_close_date, r.weighted))
        elif output == AnalysisOutput.REVENUE_VALUE and outcome != AnalysisOutcome.LOST.value:
            terms = revenue.get(si.id, [])
            if outcome == AnalysisOutcome.WON.value:
                # Bookings carry no line: under a line filter each row's line decides (zip keeps the order).
                slices = [(when, amount) for _, when, amount in terms]
                booked = booking_svc.split(cfg, Measure.REVENUE, si.actual_close_date, r.value, slices, r.funnel)
                if len(booked) == len(terms) and terms:
                    facts.extend(fact(d, v, code, line) for (d, v, code), (line, _, _) in zip(booked, terms, strict=True))
                else:
                    facts.extend(fact(d, v, code) for d, v, code in booked)
            elif terms:
                facts.extend(fact(when, amount, line_id=line) for line, when, amount in terms)
            else:
                facts.append(fact(None, r.value))  # Not scheduled
        else:
            facts.append(fact(si.actual_close_date if closed else si.expected_close_date, r.value))
    return facts, line_keys


def _effective(cfg: ConfigSnapshot, q: AnalysisQuery) -> dict[str, frozenset[str]]:
    """The filters as applied: one financial year (default the current one); Outcome defaults to Won, 'any' = every
    status (the user removed the default; Weighted Pipeline: Open)."""
    sel = dict(q.selected)
    if "fy" not in sel:
        current = cfg.current_fy
        if current is None:
            raise unprocessable("Configure a financial year first.", "NO_FINANCIAL_YEAR")
        sel["fy"] = frozenset({str(current.id)})
    if q.output == AnalysisOutput.WEIGHTED_PIPELINE:
        sel["outcome"] = frozenset({AnalysisOutcome.OPEN.value})
    elif "outcome" not in sel:
        sel["outcome"] = frozenset({AnalysisOutcome.WON.value})
    elif ANY in sel["outcome"]:
        sel.pop("outcome")
    return sel


def visibility_key(scope: Scope, label: str) -> tuple:
    """Which records the caller sees, as api/deps._sales_visibility reads it: all whole-organization viewers share one
    key (`label` is "opportunity" or "lead")."""
    if None in scope.all_data_orgs or scope.edits_all(label):
        return ("all",)

    def frozen(grants: dict) -> frozenset:
        return frozenset((org, frozenset(ids)) for org, ids in grants.items())

    return (scope.people, scope.all_data_orgs, frozen(scope.value_grants), frozen(scope.geography_grants),
            frozen(scope.region_grants))


async def _load(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, output: AnalysisOutput) -> Dataset:
    facts, line_keys = await _deal_facts(db, cfg, scope, output)
    return Dataset(facts, line_keys, *(await _names(db, facts)))


def with_inactive(cfg: ConfigSnapshot, ex: "Explorer", sel: dict[str, frozenset[str]]) -> None:
    """"Inactive" (user decision 2026-12-11) stands for every inactive value of the group: filter on those values,
    keeping the option itself so it shows as chosen (no record carries it)."""
    wanting = [k for k, s in sel.items() if INACTIVE in s]
    if wanting:
        labels = _labels(cfg, ex.data)
        for key in wanting:
            sel[key] = sel[key] | {v for v in ex.values_of(key) if not labels.active(key, v)}


async def _explorer(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: AnalysisQuery) -> tuple[Explorer, dict]:
    # Sales Value and Count share their facts; Revenue and Weighted Pipeline date and value a deal differently.
    kind = q.output if q.output in (AnalysisOutput.REVENUE_VALUE, AnalysisOutput.WEIGHTED_PIPELINE) else "sales"
    data = await analysis_cache.get(analysis_cache.DEALS, (kind, *visibility_key(scope, "opportunity")),
                                    lambda: _load(db, cfg, scope, q.output))
    ex, sel = Explorer(cfg, q, data), _effective(cfg, q)
    with_inactive(cfg, ex, sel)
    return ex, sel


def _without(sel: dict[str, frozenset[str]], *keys: str) -> dict[str, frozenset[str]]:
    return {k: s for k, s in sel.items() if k not in keys}


class Labels:
    """Display names for group values."""

    def __init__(self, cfg: ConfigSnapshot, users: dict[UUID, str], accounts: dict[UUID, str],
                 inactive_users: set[UUID] | None = None, group_names: dict[str, str] | None = None,
                 value_names: dict[str, dict[str, str]] | None = None):
        self.cfg, self.users, self.accounts = cfg, users, accounts
        # Groups and fixed value lists a page adds to the shared ones (Lead Insights: Lead status, Lead type).
        self.group_names, self.value_names = group_names or {}, value_names or {}
        self.inactive_users = inactive_users or set()
        current = cfg.current_fy or (cfg.financial_years[0] if cfg.financial_years else None)
        self.months = [m.start.strftime("%b") for m in fy_months(current)] if current else []

    def group(self, key: str) -> str:
        if key.startswith("cls:"):
            cls = self._cls(key)
            return cls.name if cls else "Classification"
        return {**dict(FIXED_GROUPS), **self.group_names}.get(key, key)

    def _cls(self, key: str):
        try:
            return self.cfg.classification(UUID(key[4:]))
        except ValueError:
            return None

    def active(self, key: str, value: str) -> bool:
        """Whether the value's master record is active (periods, statuses, funnel codes and "Not set" always are)."""
        if value in (NONE, INACTIVE):
            return True
        try:
            match key:
                case "fy":
                    fy = self.cfg.fy(UUID(value))
                    return fy.is_active if fy else True
                case "geography":
                    g = self.cfg.geographies.get(UUID(value))
                    return g.is_active if g else True
                case "region":
                    r = self.cfg.regions.get(UUID(value))
                    return r.is_active if r else True
                case "owner" | "manager":
                    return UUID(value) not in self.inactive_users
                case "lead_source" | "business_category" | "lead_type":
                    lk = self.cfg.lookups.get(UUID(value))
                    return lk.is_active if lk else True
            if key.startswith("cls:"):
                v = self.cfg.values.get(UUID(value))
                return v.is_active if v else True
        except ValueError:
            pass
        return True

    def value(self, key: str, value: str) -> str:
        if value == INACTIVE:
            return "Inactive"
        if value == NONE:
            return "No date" if key in ("fy", "quarter", "month") else "Not set"
        if key in self.value_names:
            return self.value_names[key].get(value, value)
        try:
            match key:
                case "fy":
                    fy = self.cfg.fy(UUID(value))
                    return fy.label if fy else value
                case "quarter":
                    return f"Q{value}"
                case "month":
                    n = int(value)
                    return self.months[n - 1] if self.months else f"Month {n}"
                case "outcome":
                    return OUTCOME_LABELS.get(value, value)
                case "funnel":
                    return FUNNEL_LABELS.get(value, value)
                case "geography":
                    g = self.cfg.geographies.get(UUID(value))
                    return g.name if g else value
                case "region":
                    r = self.cfg.regions.get(UUID(value))
                    return r.name if r else value
                case "owner" | "manager":
                    return self.users.get(UUID(value), "Unknown user")
                case "account":
                    return self.accounts.get(UUID(value), "Unknown account")
                case "lead_source" | "business_category" | "lead_type":
                    return self.cfg.lookup_label(UUID(value)) or value
            if key.startswith("cls:"):
                v = self.cfg.values.get(UUID(value))
                return v.name if v else value
        except (ValueError, IndexError):
            pass
        return value


def _sort_key(key: str, value: str, total: float):
    if key == "status":  # a lead's status: open, converted, disqualified
        return (["open", "converted", "disqualified"].index(value) if value in ("open", "converted", "disqualified") else 99,)
    if key == "funnel":
        return (FUNNEL_ORDER.index(value) if value in FUNNEL_ORDER else 99,)
    if key == "outcome":
        order = list(OUTCOME_LABELS)
        return (order.index(value) if value in order else 99,)
    if key in ("quarter", "month"):
        return (int(value) if value.isdigit() else 99,)
    return (-total,)


def group_keys(cfg: ConfigSnapshot) -> list[str]:
    """Every filter group: the fixed ones, then each active classification in its order."""
    classes = sorted((c for c in cfg.classifications if c.is_active), key=lambda c: c.sort_order)
    return [k for k, _ in FIXED_GROUPS] + [f"cls:{c.id}" for c in classes]


async def _names(db: AsyncSession, facts: list[Fact]) -> tuple[dict[UUID, str], dict[UUID, str], set[UUID]]:
    """(user names, account names, inactive users) for everyone and every account in the facts."""
    people: set[UUID] = set()
    accounts: set[UUID] = set()
    for item in {f.item.id: f.item for f in facts}.values():
        for key in ("owner", "manager"):
            v = item.dims.get(key, NONE)
            if v != NONE:
                people.add(UUID(v))
        if (a := item.dims.get("account", NONE)) != NONE:
            accounts.add(UUID(a))
    names: dict[UUID, str] = {}
    inactive: set[UUID] = set()
    wanted_people = list(people)
    for start in range(0, len(wanted_people), 500):
        for uid, name, is_active in (await db.execute(
            select(User.id, User.full_name, User.is_active).where(User.id.in_(wanted_people[start:start + 500]))
        )).tuples():
            names[uid] = name
            if not is_active:
                inactive.add(uid)
    account_names: dict[UUID, str] = {}
    wanted = list(accounts)
    for start in range(0, len(wanted), 500):
        account_names.update((await db.execute(
            select(Account.id, Account.name).where(Account.id.in_(wanted[start:start + 500]))
        )).tuples().all())
    return names, account_names, inactive


def _labels(cfg: ConfigSnapshot, data: Dataset, **names) -> Labels:
    return Labels(cfg, data.users, data.accounts, data.inactive_users, **names)


def _fy_ordered(cfg: ConfigSnapshot, ids: Iterable[str]) -> list[str]:
    order = {str(fy.id): i for i, fy in enumerate(cfg.financial_years)}
    return sorted(ids, key=lambda v: order.get(v, len(order)))


def _previous_fy(cfg: ConfigSnapshot, fy_id: str):
    fys = cfg.financial_years
    for i, fy in enumerate(fys):
        if str(fy.id) == fy_id:
            return fys[i - 1] if i > 0 else None
    return None


def _target_dimension(key: str) -> bool:
    return key in ("geography", "region", "owner") or key.startswith("cls:")


@dataclass
class Breakdown:
    """The KPIs and the grouped figures both insight pages show, before anything page-specific (targets)."""

    key: str
    total: float
    deals: int
    fys: list[str]
    prior_total: float | None
    prior_label: str | None
    quarters: list[QuarterKpi]
    quarter_totals: list[float]
    grouped: Tally
    by_quarter: dict[str, Tally]
    ordered: list[str]


QUARTER_KEYS = ["1", "2", "3", "4"]


def breakdown(ex: Explorer, cfg: ConfigSnapshot, sel: dict[str, frozenset[str]], key: str) -> Breakdown:
    total_bucket = ex.tally(sel, None).get("")
    fys = _fy_ordered(cfg, sel.get("fy", frozenset()))

    # Previous year and the four quarters: one year selected only.
    prior_total = prior_label = None
    quarters: list[QuarterKpi] = []
    if len(fys) == 1 and fys[0] != NONE:
        fy = cfg.fy(UUID(fys[0]))
        prev = _previous_fy(cfg, fys[0])
        if prev is not None:
            prior_total = ex.figure(ex.tally({**sel, "fy": frozenset({str(prev.id)})}, None).get(""))
            prior_label = prev.label
        by_quarter = ex.tally(_without(sel, "quarter", "month"), "quarter")
        chosen = sel.get("quarter")
        quarters = [QuarterKpi(quarter=n, label=p.label.split(" ")[0], total=ex.figure(by_quarter.get(str(n))),
                               selected=chosen is None or str(n) in chosen)
                    for n, p in enumerate(fy_quarters(fy), start=1)]

    # Q1..Q4 and Total per row (user decision 2026-12-11, as the sample). A quarter the filters exclude is 0, so the
    # quarters add up to the total (except amounts with no date yet, e.g. unscheduled open revenue).
    grouped = ex.tally(sel, key)

    def in_quarter(n: str) -> dict[str, frozenset[str]] | None:
        return None if "quarter" in sel and n not in sel["quarter"] else {**sel, "quarter": frozenset({n})}

    by_q = {n: (ex.tally(s, key) if (s := in_quarter(n)) is not None else {}) for n in QUARTER_KEYS}
    quarter_totals = [ex.figure(ex.tally(s, None).get("")) if (s := in_quarter(n)) is not None else 0.0
                      for n in QUARTER_KEYS]
    return Breakdown(
        key=key, total=ex.figure(total_bucket), deals=len(total_bucket[1]) if total_bucket else 0, fys=fys,
        prior_total=prior_total, prior_label=prior_label, quarters=quarters, quarter_totals=quarter_totals,
        grouped=grouped, by_quarter=by_q,
        ordered=sorted(grouped, key=lambda v: _sort_key(key, v, ex.figure(grouped[v]))),
    )


def summary_rows(ex: Explorer, labels: Labels, b: Breakdown, targets: dict[str, float | None] | None = None
                 ) -> tuple[list[SummaryRow], int]:
    """The first SUMMARY_LIMIT values, the rest summed as Others: (rows, how many values Others holds)."""
    targets = targets or {}
    split_counts = ex.is_count and b.key in ex.line_keys
    rows: list[SummaryRow] = []
    for value in b.ordered[:SUMMARY_LIMIT]:
        figure = ex.figure(b.grouped[value])
        target = targets.get(value)
        rows.append(SummaryRow(
            value=value, label=labels.value(b.key, value), total=figure,
            share=None if split_counts or not b.total else round(figure * 100 / b.total, 1),
            quarters=[ex.figure(b.by_quarter[n].get(value)) for n in QUARTER_KEYS],
            target=target, achievement_pct=an.pct(figure, target),
            variance=None if target is None else round(figure - target, 2),
        ))
    rest = b.ordered[SUMMARY_LIMIT:]
    if rest:
        if ex.is_count:
            people: set[UUID] = set().union(*(b.grouped[v][1] for v in rest))
            rest_total = float(len(people))
        else:
            rest_total = round(sum(b.grouped[v][0] for v in rest), 2)
        rows.append(SummaryRow(value="__others__", label=f"Others ({len(rest)})", total=rest_total,
                               share=None if split_counts or not b.total else round(rest_total * 100 / b.total, 1),
                               quarters=[sum(ex.figure(b.by_quarter[n].get(v)) for v in rest) for n in QUARTER_KEYS]))
    return rows, len(rest)


async def summary(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: AnalysisQuery) -> AnalysisSummary:
    keys = group_keys(cfg)
    if q.group_by not in keys:
        raise unprocessable(f"Group by one of: {', '.join(keys)}.")
    ex, sel = await _explorer(db, cfg, scope, q)
    labels = _labels(cfg, ex.data)
    key = q.group_by
    b = breakdown(ex, cfg, sel, key)

    targets: dict[str, float | None] = {}
    # Visibility (decision 2026-12-11, Sales Insights is open to every role): a geography / region / classification
    # target covers the whole organization, so it is shown only to whole-organization viewers; everyone else sees
    # salesperson targets, and only their own and their reportees' (scope.people).
    has_targets = (q.output in (AnalysisOutput.SALES_VALUE, AnalysisOutput.REVENUE_VALUE)
                   and sel.get("outcome") == frozenset({AnalysisOutcome.WON.value})
                   and _target_dimension(key) and bool(b.fys) and NONE not in b.fys
                   and (scope.whole_org or key == "owner"))
    if has_targets:
        measure = Measure.SALES if q.output == AnalysisOutput.SALES_VALUE else Measure.REVENUE
        index = await an.target_index(db, cfg, {UUID(f) for f in b.fys}, measure)
        months = [m for m in range(1, 13)
                  if ("quarter" not in sel or str((m - 1) // 3 + 1) in sel["quarter"])
                  and ("month" not in sel or str(m) in sel["month"])]
        slots = [(UUID(f), m) for f in b.fys for m in months]
        for value in b.ordered:
            if value == NONE or value == "__others__":
                continue
            vid = UUID(value)
            if key == "owner" and not scope.whole_org and vid not in scope.people:
                continue
            sig = (an.signature(geography_id=vid) if key == "geography" else an.signature(region_id=vid)
                   if key == "region" else an.signature(salesperson_id=vid) if key == "owner"
                   else an.signature(classes={UUID(key[4:]): vid}))
            targets[value] = index.total(sig, slots)

    rows, others = summary_rows(ex, labels, b, targets)
    applying = [k for k in keys if not (q.output == AnalysisOutput.WEIGHTED_PIPELINE and k == "outcome")]
    return AnalysisSummary(
        output=q.output, is_count=ex.is_count, reporting_currency=REPORTING_CURRENCY,
        fy_label=", ".join(labels.value("fy", f) for f in b.fys) if b.fys else "All years",
        total=b.total, deals=b.deals,
        prior_total=b.prior_total, prior_label=b.prior_label, quarters=b.quarters,
        group_by=key, group_label=labels.group(key),
        quarter_totals=b.quarter_totals,
        rows=rows, others=others, has_targets=has_targets,
        facets=facets(ex, sel, labels, keys, applying, FIXED_VALUES),
    )


# The values every list always offers, whatever the data (the rest come from the caller's visible records).
FIXED_VALUES = {"quarter": ["1", "2", "3", "4"], "month": [str(m) for m in range(1, 13)],
                "outcome": list(OUTCOME_LABELS), "funnel": FUNNEL_ORDER}
LONG_LISTS = {"account"}  # only these are cut to FACET_LIMIT (search finds the rest)


def facets(ex: Explorer, sel: dict[str, frozenset[str]], labels: Labels, keys: list[str], applying: list[str],
           fixed_values: dict[str, list[str]]) -> list[Facet]:
    """Every value of every filter (user decision 2026-12-11: never hide one), from the fixed lists and the caller's
    visible records regardless of the other filters; `available` says whether anything is left under the others.
    `applying`: the filters that apply to the chosen figure (the others are listed, disabled)."""
    if any(key not in ex.data.unfiltered for key in keys):
        ex.data.unfiltered.update(ex.tally_each({}, keys))
    everything = ex.data.unfiltered
    under_others = ex.tally_each(sel, applying)
    out = []
    for key in keys:
        applies = key in applying
        grouped = under_others.get(key, {})
        chosen = sel.get(key, frozenset())
        universe = set(fixed_values.get(key, [])) | set(chosen)
        if applies:  # one that doesn't apply lists only its fixed values, all disabled
            universe |= set(everything[key])
        if key == "fy":  # real years only: one must be picked, so "No date" isn't one
            universe = {str(fy.id) for fy in ex.cfg.financial_years} | set(chosen)
            values = _fy_ordered(ex.cfg, universe)
        else:
            values = sorted(universe, key=lambda v: _sort_key(key, v, ex.figure(everything[key].get(v))))
        # Inactive values aren't listed (user decision 2026-12-11): one "Inactive" option at the end stands for them
        # all. A year is picked on its own, so the financial year keeps its list (an inactive year only if chosen).
        dormant = [v for v in values if v != INACTIVE and not labels.active(key, v)]
        values = [v for v in values if v != INACTIVE and labels.active(key, v)]
        if key == "fy":
            values = [v for v in _fy_ordered(ex.cfg, set(values) | set(chosen))]
            dormant = []
        shown = values
        if key in LONG_LISTS:
            shown = [v for v in values if v in chosen] + [v for v in values if v not in chosen][:FACET_LIMIT]
        cls = labels._cls(key) if key.startswith("cls:") else None
        rows = [FacetValue(value=v, label=labels.value(key, v), total=ex.figure(grouped.get(v)), selected=v in chosen,
                           available=applies and bool(grouped.get(v) and grouped[v][1]), active=labels.active(key, v))
                for v in shown]
        if dormant or INACTIVE in chosen:
            deals = set().union(*(grouped[v][1] for v in dormant if v in grouped))
            amount = sum(grouped[v][0] for v in dormant if v in grouped)
            rows.append(FacetValue(value=INACTIVE, label="Inactive", total=ex.figure((amount, deals)),
                                   selected=INACTIVE in chosen, available=applies and bool(deals)))
        out.append(Facet(key=key, label=labels.group(key), code=cls.code if cls else None, applies=applies,
                         more=len(values) - len(shown), values=rows))
    return out


async def facet_search(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: AnalysisQuery, key: str, search: str) -> Facet:
    """One long facet narrowed by name (accounts, salespeople, ...)."""
    if key not in group_keys(cfg):
        raise unprocessable("Unknown filter group.")
    ex, sel = await _explorer(db, cfg, scope, q)
    labels = _labels(cfg, ex.data)
    grouped = ex.tally(_without(sel, key), key)
    needle = search.strip().lower()
    chosen = sel.get(key, frozenset())
    hits = [v for v in grouped if labels.active(key, v) and needle in labels.value(key, v).lower()]
    hits.sort(key=lambda v: _sort_key(key, v, ex.figure(grouped.get(v))))
    return Facet(key=key, label=labels.group(key), more=max(len(hits) - FACET_LIMIT, 0),
                 values=[FacetValue(value=v, label=labels.value(key, v), total=ex.figure(grouped.get(v)), selected=v in chosen)
                         for v in hits[:FACET_LIMIT]])


RECORD_SORTS = {"amount", "-amount", "name", "-name", "close", "-close", "created", "-created"}


async def records(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: AnalysisQuery, search: str | None,
                  sort: str, page: PaginationParams) -> Page[AnalysisRecord]:
    """The deals behind the figures, each with what it adds under the filters."""
    if sort not in RECORD_SORTS:
        raise unprocessable(f"sort must be one of: {', '.join(sorted(RECORD_SORTS))}.")
    ex, sel = await _explorer(db, cfg, scope, q)
    labels = _labels(cfg, ex.data)
    amounts: dict[UUID, float] = defaultdict(float)
    items: dict[UUID, Item] = {}
    line_sel = {k: s for k, s in sel.items() if k in ex.line_keys}
    for fact in ex.matching(sel):
        share = ex.fraction(fact, line_sel)
        if share > 0:
            amounts[fact.item.id] += fact.amount * share
            items[fact.item.id] = fact.item

    out: list[AnalysisRecord] = []
    for item_id, item in items.items():
        amount = 1.0 if ex.is_count else round(amounts[item_id], 2)
        r = item.row
        si = r.si
        out.append(AnalysisRecord(
            id=si.id, kind="opportunity", code=si.code, name=si.name,
            account=labels.value("account", item.dims["account"]), owner=labels.value("owner", item.dims["owner"]),
            stage=r.stage_name, funnel=r.funnel, outcome=OUTCOME_LABELS[_outcome(r)],
            value_usd=round(float(si.estimated_value_usd or 0), 2), amount=amount, probability=si.probability,
            expected_close=si.expected_close_date, actual_close=si.actual_close_date, created=si.created_at.date(),
        ))
    if search and search.strip():
        needle = search.strip().lower()
        out = [r for r in out if needle in r.code.lower() or needle in r.name.lower() or needle in r.account.lower()]

    field_name = sort.lstrip("-")
    reverse = sort.startswith("-")

    def sort_value(r: AnalysisRecord):
        match field_name:
            case "amount":
                return (r.amount, r.value_usd)
            case "name":
                return (r.name.lower(),)
            case "close":
                return (r.actual_close or r.expected_close or date.min,)
            case _:
                return (r.created,)

    out.sort(key=sort_value, reverse=reverse)
    return Page(items=out[page.skip:page.skip + page.limit], total=len(out), skip=page.skip, limit=page.limit)


async def facet_search(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, q: AnalysisQuery, key: str, search: str) -> Facet:
    """One long facet narrowed by name (accounts, salespeople, ...)."""
    if key not in group_keys(cfg):
        raise unprocessable("Unknown filter group.")
    ex, sel = await _explorer(db, cfg, scope, q)
    return narrowed_facet(ex, sel, _labels(cfg, ex.data), key, search)


def narrowed_facet(ex: Explorer, sel: dict[str, frozenset[str]], labels: Labels, key: str, search: str) -> Facet:
    grouped = ex.tally(_without(sel, key), key)
    needle = search.strip().lower()
    chosen = sel.get(key, frozenset())
    hits = [v for v in grouped if labels.active(key, v) and needle in labels.value(key, v).lower()]
    hits.sort(key=lambda v: _sort_key(key, v, ex.figure(grouped.get(v))))
    return Facet(key=key, label=labels.group(key), more=max(len(hits) - FACET_LIMIT, 0),
                 values=[FacetValue(value=v, label=labels.value(key, v), total=ex.figure(grouped.get(v)), selected=v in chosen)
                         for v in hits[:FACET_LIMIT]])


# --- Saved views (owner only) -------------------------------------------------------------------------------------

SALES_PAGE = "sales"  # saved views belong to a page: Sales Insights ("sales") or Lead Insights ("leads")


async def list_views(db: AsyncSession, user_id: UUID, page: str = SALES_PAGE) -> list[AnalysisSavedView]:
    return list((await db.execute(
        select(AnalysisSavedView).where(AnalysisSavedView.user_id == user_id, AnalysisSavedView.page == page)
        .order_by(func.lower(AnalysisSavedView.name))
    )).scalars())


async def _own_view(db: AsyncSession, user_id: UUID, view_id: UUID, page: str) -> AnalysisSavedView:
    view = await db.get(AnalysisSavedView, view_id)
    if view is None or view.user_id != user_id or view.page != page:
        raise HTTPException(status_code=404, detail="Saved view not found.")
    return view


async def _check_name(db: AsyncSession, user_id: UUID, name: str, page: str, exclude: UUID | None = None) -> str:
    name = name.strip()
    if not name:
        raise unprocessable("Enter a name.")
    clash = select(AnalysisSavedView.id).where(
        AnalysisSavedView.user_id == user_id, AnalysisSavedView.page == page,
        func.lower(AnalysisSavedView.name) == name.lower())
    if exclude is not None:
        clash = clash.where(AnalysisSavedView.id != exclude)
    if (await db.execute(clash)).first():
        raise HTTPException(status_code=409, detail={"code": "VIEW_EXISTS", "message": f"You already have a view named “{name}”."})
    return name


async def create_view(db: AsyncSession, user_id: UUID, payload: SavedViewIn, page: str = SALES_PAGE) -> AnalysisSavedView:
    now = datetime.now(UTC)
    view = AnalysisSavedView(id=uuid4(), user_id=user_id, page=page, name=await _check_name(db, user_id, payload.name, page),
                             filters=payload.filters, created_at=now, updated_at=now)
    db.add(view)
    await db.flush()
    return view


async def update_view(db: AsyncSession, user_id: UUID, view_id: UUID, payload: SavedViewUpdate,
                      page: str = SALES_PAGE) -> AnalysisSavedView:
    view = await _own_view(db, user_id, view_id, page)
    if payload.name is not None:
        view.name = await _check_name(db, user_id, payload.name, page, exclude=view.id)
    if payload.filters is not None:
        view.filters = payload.filters
    view.updated_at = datetime.now(UTC)
    await db.flush()
    return view


async def delete_view(db: AsyncSession, user_id: UUID, view_id: UUID, page: str = SALES_PAGE) -> None:
    await db.delete(await _own_view(db, user_id, view_id, page))
    await db.flush()

