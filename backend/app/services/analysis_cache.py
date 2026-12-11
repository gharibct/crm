"""In-memory cache of the data behind Sales Insights and Lead Insights (services/analysis.py, lead_analysis.py).

Loading every visible deal (or lead) takes many seconds on live volumes, while sales data changes rarely, so what was
loaded is kept per visibility and reused by the summary, the record grid and every filter click. It is dropped as soon
as this process commits a change to anything the figures are built from; the TTL (ANALYSIS_CACHE_MINUTES) only covers
changes made outside the app (import scripts, SQL).

Two namespaces, so saving a lead does not throw away the deals (and the other way round).

Per process: the API runs with one worker (deployment.md). With several, a change would clear only the worker that
saved it."""

import asyncio
import time
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Hashable
from typing import Any

from sqlalchemy import event, inspect
from sqlalchemy.orm import Session

from app.core.config import settings

DEALS, LEADS = "deals", "leads"
_BOTH = frozenset({DEALS, LEADS})

# Everything a cached figure, its visibility or its labels come from, and which data sets it affects. Activities,
# notifications, saved views etc. are not here, so saving them keeps the cache.
WATCHED_TABLES: dict[str, frozenset[str]] = {
    **{t: frozenset({DEALS}) for t in (
        "opportunities", "opportunity_classification_values", "opportunity_contributors", "opportunity_line_items",
        "opportunity_line_classification_values", "opportunity_revenue_terms", "sub_stages", "stage_flows",
        "app_settings", "currencies")},
    **{t: frozenset({LEADS}) for t in ("leads", "lead_classification_values")},
    **{t: _BOTH for t in (
        "accounts", "users", "sales_organizations", "financial_years", "lookup_values", "geographies", "regions",
        "classifications", "classification_values", "classification_value_links",
        "access_visible_owners", "access_value_grants", "access_classification_grants", "access_geography_grants",
        "access_region_grants", "access_all_data")},
}
# Written by merely using the app (api/deps.py touches last_seen_at every few minutes): not a data change.
SESSION_ONLY_USER_FIELDS = frozenset({"last_seen_at", "last_login_at", "updated_at", "password_hash", "entra_oid"})
# Tables where only some columns matter: the cache holds an account's name, not its other fields (an opportunity being
# created also updates its account), and a new or deleted account has no deals or leads to relabel.
RELEVANT_FIELDS = {"accounts": frozenset({"name"})}
# Memory bound: one whole-organization revenue data set is about 110,000 facts.
MAX_FACTS = 400_000

_DIRTY = "analysis_cache_dirty"
_entries: OrderedDict[Hashable, tuple[float, Any]] = OrderedDict()  # (namespace, key) -> (expires at, data set)
_locks: dict[Hashable, asyncio.Lock] = {}
_generation: dict[str, int] = {DEALS: 0, LEADS: 0}


def clear(namespaces: frozenset[str] | set[str] = _BOTH) -> None:
    for namespace in namespaces:
        _generation[namespace] += 1
    for entry in [e for e in _entries if e[0] in namespaces]:
        del _entries[entry]
    for entry in [e for e in _locks if e[0] in namespaces]:
        del _locks[entry]


def _fresh(entry: Hashable) -> Any | None:
    found = _entries.get(entry)
    if found is None:
        return None
    if found[0] <= time.monotonic():
        del _entries[entry]
        return None
    _entries.move_to_end(entry)
    return found[1]


async def get(namespace: str, key: Hashable, load: Callable[[], Awaitable[Any]]) -> Any:
    """The cached data set for `key`, loading it if needed. Requests arriving together (the page asks for the summary
    and the records at once) wait for one load instead of each doing their own."""
    ttl = settings.analysis_cache_minutes * 60
    if ttl <= 0:
        return await load()
    entry = (namespace, key)
    if (data := _fresh(entry)) is not None:
        return data
    async with _locks.setdefault(entry, asyncio.Lock()):
        if (data := _fresh(entry)) is not None:
            return data
        started = _generation[namespace]
        data = await load()
        if started == _generation[namespace]:  # something was saved while loading: serve it once, don't keep it
            _entries[entry] = (time.monotonic() + ttl, data)
            while len(_entries) > 1 and sum(len(d.facts) for _, d in _entries.values()) > MAX_FACTS:
                _entries.popitem(last=False)
        return data


# --- Invalidation: note what a session writes, clear once it has committed ----------------------------------------

def _affected(obj: Any, updated: bool) -> frozenset[str]:
    """The data sets an added, deleted (`updated` False) or updated object feeds (none for rows the figures are not
    built from)."""
    table = getattr(obj, "__tablename__", None)
    namespaces = WATCHED_TABLES.get(table, frozenset())
    if not namespaces or table not in ("users", *RELEVANT_FIELDS):
        return namespaces
    if table in RELEVANT_FIELDS and not updated:
        return frozenset()
    changed = {a.key for a in inspect(obj).attrs if a.history.has_changes()}
    if table == "users":
        return namespaces if changed - SESSION_ONLY_USER_FIELDS or not updated else frozenset()
    return namespaces if changed & RELEVANT_FIELDS[table] else frozenset()


def _mark(session: Session, namespaces: frozenset[str]) -> None:
    if namespaces:
        session.info[_DIRTY] = session.info.get(_DIRTY, frozenset()) | namespaces


@event.listens_for(Session, "after_flush")
def _after_flush(session: Session, _context: Any) -> None:
    for obj in (*session.new, *session.deleted):
        _mark(session, _affected(obj, updated=False))
    for obj in session.dirty:
        if session.is_modified(obj, include_collections=False):
            _mark(session, _affected(obj, updated=True))


@event.listens_for(Session, "do_orm_execute")
def _bulk_write(state: Any) -> None:
    """insert() / update() / delete() statements never go through a flush."""
    if state.is_insert or state.is_update or state.is_delete:
        table = getattr(getattr(state.statement, "table", None), "name", None)
        if table not in RELEVANT_FIELDS:  # a bulk statement can't be told apart by column: assume it matters
            _mark(state.session, WATCHED_TABLES.get(table, frozenset()))
        elif state.is_update:
            _mark(state.session, WATCHED_TABLES[table])


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    if namespaces := session.info.pop(_DIRTY, None):
        clear(namespaces)


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop(_DIRTY, None)
