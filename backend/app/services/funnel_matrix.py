"""Funnel & Performance Matrix (dashboard, 2026-12-02): every opportunity of the caller's scope (or their branch / their
own) counted and valued by salesperson, funnel bucket and financial period, with the deals behind the figures. Meant
for checking migrated data person by person. Built on analytics.fetch, so visibility, filters and USD conversion are
those of the other dashboards, and dropped lines never count.

A deal falls in the period of its actual close date when closed, its expected close date when open or on hold.
Open / hold deals without an expected close date sit in "No date" so counts still add up."""

from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import date
from enum import StrEnum
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.models.users import User
from app.schemas.analytics import FunnelMatrix, MatrixCell, MatrixColumn, MatrixRow, ReportColumn
from app.schemas.enums import FunnelCode, Measure, StageType
from app.services import analytics as an
from app.services import reports as report_svc
from app.services.reference import ConfigSnapshot, fy_months, fy_quarters, quarter_of_month, unprocessable, user_names

HOLD = "Hold"
# Pivot rows of the funnel view, top of the funnel first; every deal is in exactly one bucket.
BUCKETS = [FunnelCode.L3.value, FunnelCode.L2.value, FunnelCode.L1.value, HOLD, FunnelCode.L0.value, FunnelCode.L0X.value, FunnelCode.LOST.value]
NO_DATE, OTHER = "none", "other"


class Outcome(StrEnum):
    FUNNEL = "funnel"  # every bucket as its own row
    WON = "won"
    LOST = "lost"
    HOLD = "hold"


class Grain(StrEnum):
    YEAR = "year"
    QUARTER = "quarter"
    MONTH = "month"
    ALL = "all"


class TeamView(StrEnum):
    ME = "me"  # the caller's own deals
    TEAM = "team"  # the caller and every reportee
    ALL = "all"  # everything the caller's scope allows (whole-organisation users)


@dataclass
class MatrixParams:
    outcome: Outcome = Outcome.FUNNEL
    grain: Grain = Grain.YEAR
    all_years: bool = False
    team: TeamView | None = None  # None: My records (decision 2026-12-02; was the widest view the caller has)
    by_person: bool = True


_OUTCOME_BUCKETS = {
    Outcome.FUNNEL: BUCKETS, Outcome.WON: [FunnelCode.L0.value, FunnelCode.L0X.value], Outcome.LOST: [FunnelCode.LOST.value],
    Outcome.HOLD: [HOLD],
}


def bucket_of(row: an.Row) -> str:
    """The deal's funnel bucket: Hold beats its funnel level, so held deals are never counted twice."""
    if row.stage_type == StageType.OPEN.value and row.si.on_hold:
        return HOLD
    return row.funnel or FunnelCode.L3.value


def placements(cfg: ConfigSnapshot, row: an.Row, grain: "Grain",
               measure: Measure = Measure.REVENUE) -> list[tuple[an.Row, date | None, str, str]]:
    """Where a deal sits, as (row, date, basis, bucket), under the page's measure (decision 2026-12-11): a lost deal
    at its actual close date; a won deal at its bookings (services/bookings.split: sales = the whole value at the
    actual close date; revenue = each revenue row at its date, L0-X per the l0x_mode setting); an open deal at its
    expected close date (sales) or in the periods of its revenue rows (revenue), one entry per period valued at what
    is dated in it (dated at its first date there), or once with no date when it has none ("Not scheduled")."""
    bucket = bucket_of(row)
    if row.stage_type == StageType.WON.value and row.bookings:
        return [(replace(row, value=v, weighted=v, funnel=code), d,
                 "Actual close" if measure == Measure.SALES or d == row.si.actual_close_date else "Revenue date", code)
                for i, (d, v, code) in enumerate(row.bookings) if v > 0 or i == 0]
    if row.stage_type != StageType.OPEN.value:
        return [(row, row.si.actual_close_date, "Actual close", bucket)]
    if not row.scheduled:
        return [(row, None, "Not scheduled", bucket)]
    by_period: dict[str, list[tuple[date, float]]] = defaultdict(list)
    for d, v in row.slices:
        by_period[_period(cfg, d, grain)[0]].append((d, v))
    out = []
    for slices in by_period.values():
        value = sum(v for _, v in slices)
        out.append((replace(row, value=value, weighted=value * row.si.probability / 100), min(d for d, _ in slices),
                    "Expected close" if measure == Measure.SALES else "Revenue date", bucket))
    return out


def widest_team(scope: Scope) -> TeamView:
    return TeamView.ALL if scope.whole_org else TeamView.TEAM if scope.has_reportees else TeamView.ME


def _narrow(scope: Scope, f: an.DashFilters, team: TeamView) -> an.DashFilters:
    """My records / My team narrow the scope, never widen it. An explicit Salesperson or Reporting Manager filter wins."""
    if f.owner_id or f.manager_id or team == TeamView.ALL:
        return f
    if team == TeamView.ME or not scope.has_reportees:
        return replace(f, owner_id=scope.user_id)
    return replace(f, manager_id=scope.user_id)


def _fy_of(cfg: ConfigSnapshot, d: date):
    return next((fy for fy in cfg.financial_years if fy.start_date <= d <= fy.end_date), None)


def _period(cfg: ConfigSnapshot, d: date | None, grain: Grain) -> tuple[str, str, tuple]:
    """(key, label, sort key) of the period holding d at the grain; the sort key keeps columns in time order."""
    if grain == Grain.ALL:
        return "all", "All", (0, date.min, 0)
    if d is None:
        return NO_DATE, "No date", (2, date.min, 0)
    fy = _fy_of(cfg, d)
    if fy is None:
        return OTHER, "Outside financial years", (1, date.max, 0)
    month_no = (d.year - fy.start_date.year) * 12 + d.month - fy.start_date.month + 1
    if grain == Grain.YEAR:
        return str(fy.id), fy.label, (0, fy.start_date, 0)
    if grain == Grain.QUARTER:
        q = quarter_of_month(month_no)
        return f"{fy.id}|Q{q}", f"Q{q} {fy.label}", (0, fy.start_date, q)
    return f"{fy.id}|M{month_no}", fy_months(fy)[month_no - 1].label, (0, fy.start_date, month_no)


def _all_periods_of(cfg: ConfigSnapshot, fy, grain: Grain) -> list[tuple[str, str, tuple]]:
    """Every column of one financial year, so an empty month still shows as a column."""
    if grain == Grain.YEAR:
        return [(str(fy.id), fy.label, (0, fy.start_date, 0))]
    if grain == Grain.QUARTER:
        return [(f"{fy.id}|Q{i}", f"Q{i} {fy.label}", (0, fy.start_date, i)) for i in range(1, len(fy_quarters(fy)) + 1)]
    return [(f"{fy.id}|M{i}", p.label, (0, fy.start_date, i)) for i, p in enumerate(fy_months(fy), start=1)]


def _add(cell: MatrixCell, value: float) -> None:
    cell.count += 1  # one entry per deal and period (placements), so a cell counts distinct deals
    cell.value += value


async def build(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: an.DashFilters, p: MatrixParams) -> FunnelMatrix:
    # Every user starts on their own records (decision 2026-12-02); Everyone needs a whole-organisation view.
    team = p.team or TeamView.ME
    if team == TeamView.ALL and not scope.whole_org:
        team = widest_team(scope)
    fy = None if p.all_years else (cfg.fy(f.fy_id) if f.fy_id else cfg.current_fy)
    if not p.all_years and fy is None:
        raise unprocessable("Configure a financial year first.", "NO_FINANCIAL_YEAR")

    rows = await an.fetch(db, cfg, scope, _narrow(scope, f, team))
    # Only active salespeople are shown; deals of deactivated users are left out of rows, totals and detail alike.
    owner_ids = {r.si.owner_id for r in rows if r.si.owner_id}
    active = set((await db.execute(select(User.id).where(User.id.in_(owner_ids), User.is_active.is_(True)))).scalars()) if owner_ids else set()
    rows = [r for r in rows if r.si.owner_id in active]
    wanted = set(_OUTCOME_BUCKETS[p.outcome])
    # Under the revenue measure a won deal can fall in L0 and L0-X (later years' revenue, l0x_mode), so won deals are
    # kept when either is wanted.
    won_codes = {FunnelCode.L0.value, FunnelCode.L0X.value}
    rows = [r for r in rows if bucket_of(r) in wanted or (r.stage_type == StageType.WON.value and won_codes & wanted)]
    open_rows = await an.attach_open(db, cfg, [r for r in rows if r.stage_type == StageType.OPEN.value], f)
    rows = open_rows + await an.attach_bookings(db, cfg, [r for r in rows if r.stage_type != StageType.OPEN.value], f)
    placed: list[tuple[an.Row, str, date | None, str, tuple[str, str, tuple]]] = []
    for deal in rows:
        for r, d, basis, bucket in placements(cfg, deal, p.grain, f.measure):
            if bucket not in wanted:
                continue
            # One financial year selected: only what is dated in it (no date can't be placed, so it stays).
            if fy is not None and d is not None and not (fy.start_date <= d <= fy.end_date):
                continue
            placed.append((r, bucket, d, basis, _period(cfg, d, p.grain)))

    columns: dict[str, tuple[str, tuple]] = {}
    if fy is not None and p.grain not in (Grain.ALL,):
        columns.update({k: (label, order) for k, label, order in _all_periods_of(cfg, fy, p.grain)})
    for *_, (key, label, order) in placed:
        columns.setdefault(key, (label, order))
    ordered = sorted(columns.items(), key=lambda kv: kv[1][1])
    periods = [MatrixColumn(key=k, label=label) for k, (label, _) in ordered]

    names = await user_names(db, [r.si.owner_id for r, *_ in placed])
    bucket_order = {b: i for i, b in enumerate(BUCKETS)}
    cells: dict[tuple, dict[str, MatrixCell]] = defaultdict(lambda: defaultdict(MatrixCell))
    for r, bucket, _d, _basis, (key, _l, _o) in placed:
        owner = r.si.owner_id if p.by_person else None
        _add(cells[(owner, bucket)][key], r.value)

    # Counts are distinct deals: an open deal with revenue in two periods is one deal in the totals.
    deals_of: dict[tuple, dict[str, set[UUID]]] = defaultdict(lambda: defaultdict(set))
    for r, bucket, _d, _basis, (key, _l, _o) in placed:
        deals_of[(r.si.owner_id if p.by_person else None, bucket)][key].add(r.si.id)

    def total_of(by_period: dict[str, MatrixCell], groups: list[tuple]) -> MatrixCell:
        ids = set().union(*(i for g in groups for i in deals_of[g].values()))
        return MatrixCell(count=len(ids), value=sum(c.value for c in by_period.values()))

    def merge(groups: list[tuple]) -> dict[str, MatrixCell]:
        out: dict[str, MatrixCell] = defaultdict(MatrixCell)
        for g in groups:
            for key, c in cells[g].items():
                out[key].value += c.value
        for key in out:
            out[key].count = len(set().union(*(deals_of[g].get(key, set()) for g in groups)))
        return dict(out)

    pivot: list[MatrixRow] = []
    owners = sorted({o for o, _ in cells}, key=lambda o: (o is None, names.get(o, "") if o else ""))
    for owner in owners:
        mine = sorted([(b, c) for (o, b), c in cells.items() if o == owner], key=lambda bc: bucket_order.get(bc[0], 99))
        label = names.get(owner, "") if owner else "All salespeople"
        for bucket, by_period in mine:
            pivot.append(MatrixRow(kind="row", owner_id=owner, owner=label, bucket=bucket, cells=dict(by_period),
                                   total=total_of(by_period, [(owner, bucket)])))
        if len(mine) > 1:
            groups = [(owner, b) for b, _ in mine]
            merged = merge(groups)
            pivot.append(MatrixRow(kind="subtotal", owner_id=owner, owner=label, bucket="Total", cells=merged,
                                   total=total_of(merged, groups)))
    if len(owners) > 1:
        groups = list(cells)
        grand = merge(groups)
        pivot.append(MatrixRow(kind="grand", owner_id=None, owner="Everyone", bucket="Total", cells=grand,
                               total=total_of(grand, groups)))

    # The deals behind the figures, in the same order as the pivot.
    placed.sort(key=lambda t: (names.get(t[0].si.owner_id, "") if p.by_person else "", bucket_order.get(t[1], 99), t[0].si.code))
    base = await report_svc._opportunity_rows(db, cfg, [t[0] for t in placed])
    detail = []
    for (r, bucket, d, basis, (key, _l, _o)), row in zip(placed, base, strict=True):
        deal_fy = _fy_of(cfg, d) if d else None
        month_no = (d.year - deal_fy.start_date.year) * 12 + d.month - deal_fy.start_date.month + 1 if d and deal_fy else None
        detail.append({
            **row, "funnel": bucket, "date_basis": basis, "period_date": d,
            "fy": deal_fy.label if deal_fy else "", "quarter": f"Q{quarter_of_month(month_no)}" if month_no else "",
            "month": fy_months(deal_fy)[month_no - 1].label if month_no else "", "period": key,
        })
    detail, truncated = report_svc._cap(detail)
    return FunnelMatrix(
        outcome=p.outcome.value, grain=p.grain.value, all_years=p.all_years, team=team.value, by_person=p.by_person,
        fy_label="All years" if p.all_years else (fy.label if fy else ""), periods=periods, pivot=pivot,
        detail_columns=[ReportColumn(key=k, label=label, kind=kind) for k, label, kind in DETAIL_COLUMNS], detail=detail,
        deal_count=len({t[0].si.id for t in placed}), truncated=truncated,
    )


DETAIL_COLUMNS: list[tuple[str, str, str]] = [
    ("code", "Opportunity ID", "text"), ("name", "Name", "text"), ("account", "Account", "text"), ("owner", "Owner", "text"),
    ("manager", "Reporting Manager", "text"), ("funnel", "Funnel", "text"), ("sub_stage", "Sub-Stage", "text"),
    ("fy", "Financial Year", "text"), ("quarter", "Quarter", "text"), ("month", "Month", "text"),
    ("date_basis", "Period Date Is", "text"), ("period_date", "Period Date", "date"), ("value", "Value", "money"),
    ("probability", "Probability %", "number"), ("expected_close", "Expected Close", "date"),
    ("actual_close", "Actual Close", "date"), ("loss_reason", "Loss Reason", "text"),
]
