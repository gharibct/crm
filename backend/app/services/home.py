"""Home page summary (docs/REQUIREMENTS.md, "Home page"). No new business rules: every figure reuses the
definition the dedicated page already uses (analytics forecast / target roll-up, the one Need attention rule,
the account stale rule, the task views), over the caller's scope. The layout is one for everyone; the caller's
place in the reporting hierarchy decides which sections are filled and at which scope (view_of)."""

from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from math import ceil
from uuid import UUID

from sqlalchemy import case, distinct, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope, activity_scope_conditions
from app.models.accounts import Account
from app.models.config import LookupValue
from app.models.engagement import Activity, Task
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.order import CustomerOrder
from app.schemas.enums import (
    AccountStatus,
    ForecastCategory,
    Measure,
    OpportunityState,
    OrderStatus,
    OrderType,
)
from app.schemas.home import (
    HomeActivity,
    HomeActivityRow,
    HomeDeals,
    HomeDraftOrder,
    HomeDraftOrders,
    HomeFreshAccount,
    HomeFreshAccounts,
    HomeMemberActivity,
    HomePeople,
    HomePersonRow,
    HomeQuarter,
    HomeQuiet,
    HomeQuietAccount,
    HomeSummary,
    HomeTaskRow,
    HomeTasks,
    HomeWaiting,
)
from app.services import accounts as account_svc
from app.services import analytics as an
from app.services import opportunities as si_svc
from app.services.engagement import OPEN_TASK, task_filter_conditions
from app.services.access import manager_names
from app.services.reference import REPORTING_CURRENCY, ConfigSnapshot, Period, user_names

# Each list card shows at most this many rows (UX Home, 2026-11-30: lists show at most 4 rows).
SECTION_ROWS = 4
TASK_ROWS = 4
RECENT_ACTIVITY_DAYS = 7
# The salesperson's task list also shows what is due in the coming week (UX Home: "In 3 days").
TASK_AHEAD_DAYS = 7


VIEWS = ("head", "manager", "salesperson")


def view_of(scope: Scope) -> str:
    """Whole organization (its Sales Head, or an all-data grant) -> head; anyone with reportees -> manager;
    everyone else -> their own work."""
    if scope.whole_org:
        return "head"
    if scope.has_reportees:
        return "manager"
    return "salesperson"


def _utc_midnight(d: date) -> datetime:
    return datetime.combine(d, datetime.min.time(), UTC)


def _week_of(period: Period, today: date) -> tuple[int, int]:
    """("week 8 of 14"): weeks elapsed and in the quarter, rounded up."""
    total_days = (period.end - period.start).days + 1
    elapsed = min(max((today - period.start).days + 1, 1), total_days)
    return ceil(elapsed / 7), ceil(total_days / 7)


# --- Quarter summary and the people / team table --------------------------------------------


def _coverage(open_value: float, target: float | None, won: float) -> float | None:
    remaining = (target - won) if target is not None else None
    return open_value / remaining if remaining and remaining > 0 else None


async def _quarter(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, view: str, f: an.DashFilters, today: date,
    open_rows: list[an.Row], won_rows: list[an.Row],
) -> tuple[HomeQuarter, Period, an.TargetIndex, list[Period], UUID, int]:
    _, quarters = an.resolve_period(cfg, f)
    fy_id = UUID(quarters[0].key.split("|")[0])
    current = cfg.quarter_of(today)
    forecast_q = next((q for q in quarters if current and q.key == current.key), quarters[0])
    q_no = quarters.index(forecast_q) + 1
    index = await an.target_index(db, cfg, {fy_id}, f.measure)
    basis = an.resolve_target(index, an.filter_signature(f), scope, an.fy_slots(quarters))
    targets = [basis.amount(index, [(fy_id, i)]) for i in range(1, 5)]
    quarter_rows = an.quarter_forecasts(open_rows, won_rows, quarters, f, targets, today)
    q = quarter_rows[q_no - 1]
    summary = an.forecast_summary(q)

    def deals(categories: tuple[ForecastCategory, ...]) -> int:
        # Open deals counting in the quarter under Home's measure (sales: expected to close in it).
        in_q = an.windowed(open_rows, lambda d: an.in_period(d, forecast_q))
        return sum(1 for r in in_q if r.category in categories)

    elapsed = (min(today, forecast_q.end) - forecast_q.start).days + 1
    pace = max(0.0, min(elapsed / ((forecast_q.end - forecast_q.start).days + 1), 1.0)) * 100
    open_value = q.commit + q.best_case + q.pipeline
    scope_label = {"salesperson": "your quota", "manager": "team", "head": "company"}[view]
    return (
        HomeQuarter(
            label=forecast_q.label, scope_label=scope_label, won=q.won, won_l0x=q.won_l0x, commit=q.commit,
            best_case=q.best_case,
            pipeline=q.pipeline, forecast=summary.forecast, target=q.target, gap=summary.gap, open_value=open_value,
            remaining=(q.target - q.won) if q.target is not None else None, coverage=summary.coverage,
            won_deals=sum(1 for r in won_rows if r.closed_in(forecast_q)),  # only deals closed in the quarter are wins
            commit_deals=deals((ForecastCategory.COMMIT,)), best_case_deals=deals((ForecastCategory.BEST_CASE,)),
            pace_pct=round(pace), drill=q.drill,
        ),
        forecast_q, index, quarters, fy_id, q_no,
    )


def _person_row(
    key: str, label: str, target: float | None, rows: list[an.Row], won_rows: list[an.Row], attention_count: int,
    period: Period, drill: dict[str, str],
) -> HomePersonRow:
    in_q = an.windowed(rows, lambda d: an.in_period(d, period))  # open value counting in the quarter
    booked = an.booked(won_rows, period)
    won = an._sum(booked)  # won value booked in the quarter
    commit = an._sum([r for r in in_q if r.category == ForecastCategory.COMMIT])
    return HomePersonRow(
        key=key, label=label, target=target, won=won, won_l0x=an._l0x(booked), commit=commit,
        attainment=(won / target) if target else None, coverage=_coverage(an._sum(in_q), target, won),
        open_count=len(rows), attention_count=attention_count, drill=drill,
    )


async def _people(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, view: str, today: date, period: Period, index: an.TargetIndex,
    fy_id: UUID, q_no: int, open_rows: list[an.Row], won_rows: list[an.Row], attention_by_key: dict[UUID, int],
) -> HomePeople | None:
    if view == "salesperson":
        return None
    slots = [(fy_id, q_no)]
    # One row per direct reportee, each rolling up their whole reporting branch (no sales teams any more).
    _anchor, ids = await an.branch_roots(db, an.DashFilters(), scope)
    names = await user_names(db, ids)
    branch_of = {o: i for i in ids for o in index.branches.get(i, {i})}

    def key_of(r):
        return branch_of.get(r.si.owner_id)

    def target_of(i):
        return index.sum_of([an.signature(salesperson_id=m) for m in sorted(index.branches.get(i, {i}))], slots)

    def mine(rows, i):
        return [r for r in rows if key_of(r) == i]

    attention_by_root: dict[UUID, int] = defaultdict(int)
    for owner, n in attention_by_key.items():
        if owner in branch_of:
            attention_by_root[branch_of[owner]] += n
    group = "By direct report"
    rows = [
        _person_row(str(i), names.get(i, ""), target_of(i), mine(open_rows, i), mine(won_rows, i), attention_by_root.get(i, 0),
                    period, {"manager_id": str(i)})
        for i in ids
    ]
    # Best attainment first, rows without a target after (as on Sales Performance).
    rows.sort(key=lambda p: (p.target is None, -(p.attainment or 0)))
    in_view = {i for i in ids}
    total_target = sum(p.target for p in rows if p.target is not None) if any(p.target is not None for p in rows) else None
    total = _person_row(
        "total", "Company" if view == "head" else "My team",
        total_target, [r for r in open_rows if key_of(r) in in_view], [r for r in won_rows if key_of(r) in in_view],
        sum(attention_by_root.get(i, 0) for i in in_view), period, {},
    )
    return HomePeople(group_label=group, rows=rows, total=total)


# --- Deals needing attention (computed in SQL) --------------------------------------------------


async def _attention(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, f: an.DashFilters, view: str, today: date
) -> tuple[int, list[an.Row], dict[UUID, int]]:
    """(count, the top SECTION_ROWS rows in the section's order, count per owner for the people table).
    Nearly every open record can need attention, so this must never load them all: count, LIMIT and GROUP BY in SQL
    with the same rule (si_svc.attention_conditions) as the opportunity list."""
    conditions = si_svc.scoped_conditions(cfg, scope, f.opportunity_filters(attention=True))
    count = (await db.execute(select(func.count()).select_from(Opportunity).where(*conditions))).scalar_one()
    if view == "salesperson":
        # Close date passed (longest overdue first), then no next step, then longest in stage (see _urgency).
        past_close = Opportunity.expected_close_date < today
        no_step = or_(Opportunity.next_step.is_(None), func.trim(Opportunity.next_step) == "")
        order = [case((past_close, 0), else_=1), case((past_close, Opportunity.expected_close_date)),
                 case((no_step, 0), else_=1), Opportunity.stage_effective_date]
    else:
        order = [si_svc.value_usd_expr().desc()]
    top = (await db.execute(
        select(Opportunity).where(*conditions).order_by(*order, Opportunity.code).limit(SECTION_ROWS)
    )).scalars()
    by_key: dict[UUID, int] = {}
    if view != "salesperson":
        by_key = {k: n for k, n in (await db.execute(
            select(Opportunity.owner_id, func.count()).where(*conditions).group_by(Opportunity.owner_id)
        )).tuples() if k is not None}
    return count, an.to_rows(cfg, top), by_key


# --- Tasks and follow-ups --------------------------------------------------------------------


async def _context_labels(db: AsyncSession, rows: list[Task]) -> dict[UUID, str]:
    account_ids = {t.account_id for t in rows if t.account_id}
    accounts = dict((await db.execute(select(Account.id, Account.name).where(Account.id.in_(account_ids)))).tuples().all()) if account_ids else {}
    records: dict[UUID, str] = {}
    for model, ids in ((Lead, {t.lead_id for t in rows if t.lead_id}), (Opportunity, {t.opportunity_id for t in rows if t.opportunity_id})):
        if ids:
            records.update((await db.execute(select(model.id, model.name).where(model.id.in_(ids)))).tuples().all())
    return {t.id: " · ".join(x for x in (accounts.get(t.account_id), records.get(t.lead_id or t.opportunity_id)) if x) for t in rows}


async def _tasks(db: AsyncSession, scope: Scope, view: str, today: date) -> HomeTasks:
    """Salesperson: own tasks overdue or due within the coming week, the planned activities of today and the
    opportunities whose follow-up date has come. Manager: the team's overdue tasks, oldest first."""
    if view == "manager":
        conditions = task_filter_conditions(scope, view="overdue", today=today)
        total = (await db.execute(select(func.count()).select_from(Task).where(*conditions))).scalar_one()
        tasks = list((await db.execute(
            select(Task).where(*conditions).order_by(Task.due_date, Task.title).limit(SECTION_ROWS)
        )).scalars())
        names = await user_names(db, [t.assignee_id for t in tasks])
        labels = await _context_labels(db, tasks)
        rows = [
            HomeTaskRow(kind="task", id=t.id, title=t.title, context=labels[t.id], due_date=t.due_date,
                        days_overdue=(today - t.due_date).days, assignee_name=names.get(t.assignee_id, ""),
                        can_progress=t.assignee_id == scope.user_id or t.assigned_by == scope.user_id
                        or t.assignee_id in scope.reportee_ids)
            for t in tasks
        ]
        oldest = rows[0].days_overdue if rows else 0
        return HomeTasks(overdue=total, due_today=0, open_total=total, oldest_overdue_days=oldest, rows=rows)

    mine = [Task.assignee_id == scope.user_id, Task.status.in_(OPEN_TASK)]
    overdue = (await db.execute(select(func.count()).select_from(Task).where(*mine, Task.due_date < today))).scalar_one()
    due_today = (await db.execute(select(func.count()).select_from(Task).where(*mine, Task.due_date == today))).scalar_one()
    open_total = (await db.execute(select(func.count()).select_from(Task).where(*mine))).scalar_one()
    tasks = list((await db.execute(
        select(Task).where(*mine, Task.due_date <= today + timedelta(days=TASK_AHEAD_DAYS))
        .order_by(Task.due_date, Task.title).limit(TASK_ROWS)
    )).scalars())
    labels = await _context_labels(db, tasks)
    rows = [
        HomeTaskRow(kind="task", id=t.id, title=t.title, context=labels[t.id], due_date=t.due_date,
                    days_overdue=(today - t.due_date).days, can_progress=True)
        for t in tasks
    ]

    # Planned activities dated today (not yet happened) that the caller owns.
    now = datetime.now(UTC)
    planned = list((await db.execute(
        select(Activity).where(
            Activity.owner_id == scope.user_id, Activity.activity_at > now,
            Activity.activity_at < _utc_midnight(today + timedelta(days=1)),
        ).order_by(Activity.activity_at).limit(TASK_ROWS)
    )).scalars())
    account_names = dict((await db.execute(
        select(Account.id, Account.name).where(Account.id.in_({a.account_id for a in planned}))
    )).tuples().all()) if planned else {}
    rows += [
        HomeTaskRow(kind="activity", id=a.id, title=a.subject, context=account_names.get(a.account_id, ""),
                    due_date=today, days_overdue=0)
        for a in planned
    ]

    # Own open leads and opportunities whose follow-up date is today or earlier (on hold opportunities wait).
    follow: list[tuple[str, Lead | Opportunity]] = []
    for kind, model, live in (("lead_follow_up", Lead, account_svc.open_lead_conditions()),
                              ("follow_up", Opportunity, account_svc.open_opportunity_conditions())):
        follow += [(kind, x) for x in (await db.execute(
            select(model).where(
                model.owner_id == scope.user_id, *live,
                model.next_follow_up_date.is_not(None), model.next_follow_up_date <= today,
            ).order_by(model.next_follow_up_date).limit(TASK_ROWS)
        )).scalars()]
    follow_accounts = dict((await db.execute(
        select(Account.id, Account.name).where(Account.id.in_({x.account_id for _, x in follow}))
    )).tuples().all()) if follow else {}
    rows += [
        HomeTaskRow(kind=kind, id=x.id, title=x.name, context=follow_accounts.get(x.account_id, ""),
                    due_date=x.next_follow_up_date, days_overdue=(today - x.next_follow_up_date).days,
                    next_step=x.next_step)
        for kind, x in follow
    ]
    rows.sort(key=lambda r: (r.due_date, r.kind != "task"))
    oldest = max((r.days_overdue for r in rows), default=0)
    return HomeTasks(overdue=overdue, due_today=due_today, open_total=open_total, oldest_overdue_days=oldest, rows=rows[:TASK_ROWS])


# --- Deals needing attention -------------------------------------------------------------------


# --- Waiting on you ----------------------------------------------------------------------------


async def _draft_orders(db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, today: date, own_only: bool) -> HomeDraftOrders:
    """Current orders still Draft on a won opportunity: won business not yet counted in Customer Value."""
    conditions = [CustomerOrder.status == OrderStatus.DRAFT.value, CustomerOrder.order_type == OrderType.CURRENT.value]
    if own_only:
        conditions.append(CustomerOrder.salesperson_id == scope.user_id)
    orders = list((await db.execute(select(CustomerOrder).where(*conditions))).scalars())
    opportunities = {s.id: s for s in (await db.execute(
        select(Opportunity).where(Opportunity.id.in_({o.opportunity_id for o in orders if o.opportunity_id}))
    )).scalars()} if orders else {}
    accounts = dict((await db.execute(
        select(Account.id, Account.name).where(Account.id.in_({o.account_id for o in orders}))
    )).tuples().all()) if orders else {}

    def waiting(o: CustomerOrder) -> int:
        si = opportunities.get(o.opportunity_id)
        since = (si.actual_close_date if si else None) or o.created_at.date()
        return max((today - since).days, 0)

    orders.sort(key=lambda o: -waiting(o))
    return HomeDraftOrders(
        count=len(orders), total_value=sum(float(o.order_value_usd or 0) for o in orders),
        oldest_days=waiting(orders[0]) if orders else 0,
        rows=[
            HomeDraftOrder(
                id=o.id, code=o.code, account_name=accounts.get(o.account_id, ""), opportunity_id=o.opportunity_id,
                opportunity_name=opportunities[o.opportunity_id].name if o.opportunity_id in opportunities else "",
                value=float(o.order_value_usd or 0), days_waiting=waiting(o),
            )
            for o in orders[:SECTION_ROWS]
        ],
    )


async def _fresh_accounts(db: AsyncSession, scope: Scope, today: date, own_scope: bool) -> HomeFreshAccounts:
    # Only accounts their creator has sent for approval (decision 2026-11-24), oldest submission first.
    conditions = [Account.is_hidden.is_(False), Account.account_status == AccountStatus.PENDING_APPROVAL.value]
    if own_scope:
        conditions.append(Account.owner_id.in_(scope.people))
    accounts = list((await db.execute(select(Account).where(*conditions).order_by(Account.submitted_at, Account.name))).scalars())
    names = await user_names(db, [a.created_by for a in accounts[:SECTION_ROWS]])

    def waiting(a: Account) -> int:
        sent = a.submitted_at or a.created_at
        sent = sent if sent.tzinfo else sent.replace(tzinfo=UTC)
        return max((today - sent.date()).days, 0)

    return HomeFreshAccounts(
        count=len(accounts), oldest_days=waiting(accounts[0]) if accounts else 0,
        rows=[HomeFreshAccount(id=a.id, name=a.name, created_by_name=names.get(a.created_by, ""), days_waiting=waiting(a))
              for a in accounts[:SECTION_ROWS]],
    )


# --- Quiet accounts ----------------------------------------------------------------------------


async def _quiet(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, view: str, today: date
) -> HomeQuiet:
    """Approved, visible accounts the caller owns (a manager: their branch's; the Sales Head: Strategic ones only)
    with no qualifying interaction for longer than the "Account stale after" setting."""
    stale_days = cfg.settings.account_stale_days
    conditions = [Account.is_hidden.is_(False), account_svc._stale_condition(account_svc.stale_cutoff(stale_days, today))]
    if view == "head":
        conditions.append(Account.is_strategic.is_(True))
    else:
        conditions.append(Account.owner_id.in_(scope.people))
    count = (await db.execute(select(func.count()).select_from(Account).where(*conditions))).scalar_one()
    # Never-contacted first, then the longest silence (portable: no NULLS FIRST).
    accounts = list((await db.execute(
        select(Account).where(*conditions)
        .order_by(Account.last_interaction_date.is_(None).desc(), Account.last_interaction_date, Account.name)
        .limit(SECTION_ROWS)
    )).scalars())
    names = await user_names(db, [a.owner_id for a in accounts])
    managers = await manager_names(db, {a.owner_id for a in accounts})
    open_value: dict[UUID, float] = defaultdict(float)
    if accounts:
        for si in (await db.execute(select(Opportunity).where(
            Opportunity.account_id.in_([a.id for a in accounts]), *account_svc.open_opportunity_conditions()
        ))).scalars():
            open_value[si.account_id] += float(si.estimated_value_usd or 0)
    return HomeQuiet(
        count=count, stale_days=stale_days, strategic_only=view == "head",
        rows=[
            HomeQuietAccount(
                id=a.id, name=a.name, status_label=a.lifecycle_status, owner_name=names.get(a.owner_id, ""),
                manager_name=managers.get(a.owner_id, ""),
                last_interaction_date=a.last_interaction_date, days_quiet=account_svc.days_since_interaction(a, today),
                never_contacted=a.last_interaction_date is None, open_value=open_value.get(a.id, 0.0),
            )
            for a in accounts
        ],
    )


# --- Activity ----------------------------------------------------------------------------------


async def _activity(db: AsyncSession, scope: Scope, view: str, today: date) -> HomeActivity | None:
    now = datetime.now(UTC)
    if view == "head":
        return None
    if view == "salesperson":
        owned = select(Account.id).where(Account.owner_id == scope.user_id)
        rows = list((await db.execute(
            select(Activity).where(
                *activity_scope_conditions(scope), Activity.account_id.in_(owned), Activity.owner_id != scope.user_id,
                Activity.activity_at <= now, Activity.activity_at >= _utc_midnight(today - timedelta(days=RECENT_ACTIVITY_DAYS)),
            ).order_by(Activity.activity_at.desc()).limit(SECTION_ROWS)
        )).scalars())
        names = await user_names(db, [a.owner_id for a in rows])
        accounts = dict((await db.execute(
            select(Account.id, Account.name).where(Account.id.in_({a.account_id for a in rows}))
        )).tuples().all()) if rows else {}
        return HomeActivity(colleagues=[
            HomeActivityRow(id=a.id, subject=a.subject, account_name=accounts.get(a.account_id, ""),
                            owner_name=names.get(a.owner_id, ""), activity_at=a.activity_at.isoformat())
            for a in rows
        ])
    monday = _utc_midnight(today - timedelta(days=today.weekday()))
    members = sorted(scope.direct_reportee_ids)
    # Customer-facing only (UX Home, 2026-11-30): activity types that count as an interaction, so internal
    # meetings don't make a week look busy.
    customer = Activity.type_id.in_(select(LookupValue.id).where(LookupValue.is_interaction.is_(True)))
    names = await user_names(db, members)
    stats = {
        owner: (n, accounts, last)
        for owner, n, accounts, last in (await db.execute(
            select(Activity.owner_id, func.count(), func.count(distinct(Activity.account_id)), func.max(Activity.activity_at))
            .where(*activity_scope_conditions(scope), Activity.owner_id.in_(members), Activity.activity_at <= now,
                   Activity.activity_at >= monday, customer)
            .group_by(Activity.owner_id)
        )).tuples()
    } if members else {}
    last_any = {
        owner: last for owner, last in (await db.execute(
            select(Activity.owner_id, func.max(Activity.activity_at))
            .where(Activity.owner_id.in_(members), Activity.activity_at <= now, customer).group_by(Activity.owner_id)
        )).tuples()
    } if members else {}
    out = []
    for m in members:
        n, accounts, _ = stats.get(m, (0, 0, None))
        last = last_any.get(m)
        out.append(HomeMemberActivity(user_id=m, name=names.get(m, ""), activities=n, accounts=accounts,
                                      last_activity=last.date() if last else None))
    out.sort(key=lambda r: (-r.activities, r.name))
    return HomeActivity(members=out)


# --- The summary -------------------------------------------------------------------------------


async def home_summary(
    db: AsyncSession, cfg: ConfigSnapshot, scope: Scope, today: date | None = None
) -> HomeSummary:
    today = today or date.today()
    view = view_of(scope)
    # A salesperson's quarter is their own quota; a manager's the team's in their view; the head's the company's.
    # Home uses the sales measure (decision 2026-12-11): whole deal values, won at the actual close date, open at the
    # expected close date, against Sales targets.
    sales = Measure.SALES
    f = an.DashFilters(owner_id=scope.user_id, measure=sales) if view == "salesperson" else an.DashFilters(measure=sales)

    open_rows = await an.pipeline_rows(db, cfg, scope, f)
    # Only what is booked this financial year feeds the quarter figures.
    fy_period, _ = an.resolve_period(cfg, f)
    won_rows = await an.attach_bookings(
        db, cfg, await an.fetch(db, cfg, scope, f, state=OpportunityState.WON, booked_period=fy_period.key,
                                measure=f.measure), f
    )
    attention_count, attention_top, attention_by_key = await _attention(db, cfg, scope, f, view, today)

    quarter, period, index, _quarters, fy_id, q_no = await _quarter(db, cfg, scope, view, f, today, open_rows, won_rows)
    week, weeks = _week_of(period, today)

    deals = HomeDeals(
        attention_count=attention_count, open_count=len(open_rows),
        rows=await an.deal_rows(db, cfg, attention_top), drill=f.drill(attention="true"),
    )

    waiting = HomeWaiting(can_approve=bool((await account_svc.load_approvers(db)).regions_for(scope, cfg.regions)))
    if view in ("salesperson", "head"):
        waiting.draft_orders = await _draft_orders(db, cfg, scope, today, own_only=view == "salesperson")
    if view in ("manager", "head"):
        waiting.fresh_accounts = await _fresh_accounts(db, scope, today, own_scope=view == "manager")

    return HomeSummary(
        view=view, today=today, quarter_label=quarter.label, week=week, weeks=weeks, reporting_currency=REPORTING_CURRENCY,
        quarter=quarter,
        tasks=None if view == "head" else await _tasks(db, scope, view, today),
        deals=deals, waiting=waiting, quiet=await _quiet(db, cfg, scope, view, today),
        activity=await _activity(db, scope, view, today),
        people=await _people(db, cfg, scope, view, today, period, index, fy_id, q_no, open_rows, won_rows, attention_by_key),
        can_create=True,
    )
