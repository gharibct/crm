"""Names the LLM returned -> ids, only inside the caller's visibility (docs/AI_ASSISTANT.md 8.4).

Matching: case-insensitive exact, then starts-with, then contains (accounts also on their normalized name), active
values first. One match is used; several -> Clarify with up to 8 options; none -> Clarify with up to 5 nearest. A
name outside the caller's scope is simply "not found" (never "no access"), so ids cannot be probed.

Choices from /run (param -> option id) are never trusted: each is re-checked against the same scope or config."""

import difflib
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.models.accounts import Account
from app.models.users import User
from app.schemas.enums import LookupCategory
from app.services import accounts as account_svc
from app.services import home as home_svc
from app.services.assistant.errors import Clarify, Option
from app.services.assistant.params import ClassificationParam, Period, Who, WhoKind
from app.services.assistant.periods import ResolvedPeriod, resolve_period
from app.services.reference import ConfigSnapshot

MAX_OPTIONS = 8
MAX_NEAREST = 5


@dataclass(frozen=True)
class Candidate:
    id: str
    label: str
    active: bool = True
    sub: str | None = None
    alt: str = ""  # a second form to match on (an account's normalized name)


def _options(found: list[Candidate], limit: int) -> list[Option]:
    return [Option(id=c.id, label=c.label, sub=c.sub) for c in found[:limit]]


def best_matches(name: str, candidates: list[Candidate]) -> list[Candidate]:
    """The first non-empty stage of exact / starts-with / contains, active candidates first within it."""
    wanted = " ".join(name.lower().split())
    alt = account_svc.normalize_name(name)
    stages = (
        lambda c: c.label.lower() == wanted or (alt and c.alt == alt),
        lambda c: c.label.lower().startswith(wanted) or (alt and c.alt.startswith(alt)),
        lambda c: wanted in c.label.lower() or (alt and alt in c.alt),
    )
    for test in stages:
        hits = [c for c in candidates if test(c)]
        if hits:
            active = [c for c in hits if c.active]
            return active or hits
    return []


def pick(param: str, what: str, name: str, candidates: list[Candidate], where: str) -> Candidate:
    """One candidate, or Clarify. `where` ends the not-found prompt ("in your accounts")."""
    hits = best_matches(name, candidates)
    if len(hits) == 1:
        return hits[0]
    if hits:
        hits.sort(key=lambda c: (not c.active, c.label.lower()))
        return _raise(param, f"Which {what} did you mean by '{name}'?", _options(hits, MAX_OPTIONS))
    labels = {c.label: c for c in candidates}
    near = difflib.get_close_matches(name, list(labels), n=MAX_NEAREST, cutoff=0.5)
    near_list = [labels[n] for n in near]
    return _raise(param, f"No {what} matching '{name}' {where}." + (" Did you mean one of these?" if near_list else ""),
                  _options(near_list, MAX_NEAREST))


def _raise(param: str, prompt: str, options: list[Option]):
    raise Clarify(param=param, prompt=prompt, options=options)


@dataclass
class ResolvedWho:
    kind: WhoKind
    owner_id: UUID | None = None  # None: no owner filter (the scope already limits the records)
    label: str = ""


@dataclass
class Resolver:
    db: AsyncSession
    cfg: ConfigSnapshot
    scope: Scope
    choices: dict[str, str] = field(default_factory=dict)
    today: date | None = None
    # What was resolved, for the answer's "Understood as" chips and the query log.
    resolved: dict[str, Any] = field(default_factory=dict)

    @property
    def view(self) -> str:
        return home_svc.view_of(self.scope)

    def chosen(self, param: str) -> str | None:
        return self.choices.get(param)

    # --- period --------------------------------------------------------------------------------------------------
    def period(self, p: Period | None) -> ResolvedPeriod:
        out = resolve_period(self.cfg, p, today=self.today, chosen_fy_id=self.chosen("period"))
        self.resolved["period"] = {"fy_id": str(out.fy.id), "quarters": list(out.quarters), "months": list(out.months),
                                   "label": out.label}
        return out

    # --- who -----------------------------------------------------------------------------------------------------
    def default_who(self) -> WhoKind:
        return WhoKind.ME if self.view == "salesperson" else WhoKind.MY_TEAM

    async def who(self, who: Who | None) -> ResolvedWho:
        kind = who.kind if who else self.default_who()
        if self.chosen("who"):
            kind = WhoKind.PERSON
        if kind == WhoKind.ME:
            out = ResolvedWho(kind, self.scope.user_id, "You")
        elif kind == WhoKind.MY_TEAM:
            out = ResolvedWho(kind, None, "Your team" if self.scope.has_reportees else "Your visible records")
        elif kind == WhoKind.EVERYONE:
            out = ResolvedWho(kind, None, "Everyone you can see")
        else:
            user_id, name = await self.person((who.name if who else None) or "")
            out = ResolvedWho(kind, user_id, name) if user_id != self.scope.user_id else ResolvedWho(
                WhoKind.ME, user_id, "You")
        self.resolved["who"] = {"kind": out.kind.value, "user_id": str(out.owner_id) if out.owner_id else None,
                                "label": out.label}
        return out

    async def person(self, name: str) -> tuple[UUID, str]:
        """A user whose records the caller can see: the reporting branch (scope.people), plus every user when the caller
        sees all sales data (all-data Corporate Team grant or edit_all), or the users of an organization they have an
        all-data grant on. The deals themselves are still cut down by the scope conditions, so naming someone never
        shows a record the screens would hide."""
        scope = self.scope
        people = scope.people
        rows = (await self.db.execute(select(User.id, User.full_name, User.is_active, User.sales_org_id))).tuples().all()

        def visible(uid: UUID, org: UUID | None) -> bool:
            return scope.sees_all or uid in people or (org is not None and org in scope.all_data_orgs)

        candidates = [Candidate(str(uid), full_name, bool(active)) for uid, full_name, active, org in rows
                      if visible(uid, org)]
        chosen = self.chosen("who")
        if chosen:
            hit = next((c for c in candidates if c.id == chosen), None)
            if hit is None:
                _raise("who", "That person is not in your team.", [])
            return UUID(hit.id), hit.label
        if not name.strip():
            _raise("who", "Whose figures do you mean?", _options(sorted(candidates, key=lambda c: c.label), MAX_OPTIONS))
        hit = pick("who", "person", name, candidates, "in your team")
        return UUID(hit.id), hit.label

    # --- accounts (shared reference data: the same accounts the Accounts screen lists) ----------------------------
    async def account(self, name: str | None) -> tuple[UUID, str] | None:
        chosen = self.chosen("account")
        if chosen:
            try:
                account = await self.db.get(Account, UUID(chosen))
            except ValueError:
                account = None
            if account is None or account.is_hidden:
                _raise("account", "Account not found.", [])
            self.resolved["account"] = {"id": str(account.id), "label": account.name}
            return account.id, account.name
        if not name or not name.strip():
            return None
        needle = name.strip()
        words = account_svc.normalize_name(needle).split()
        terms = [Account.name.ilike(f"%{needle}%")] + [Account.name.ilike(f"%{w}%") for w in words[:1] if len(w) >= 3]
        rows = (await self.db.execute(
            select(Account.id, Account.name, Account.lifecycle_status, Account.hq)
            .where(Account.is_hidden.is_(False), or_(*terms))
            .order_by(func.lower(Account.name)).limit(200)
        )).tuples().all()
        candidates = [Candidate(str(aid), aname, True, " · ".join(filter(None, (lifecycle, hq))) or None,
                                account_svc.normalize_name(aname)) for aid, aname, lifecycle, hq in rows]
        hit = pick("account", "account", needle, candidates, "in your accounts")
        self.resolved["account"] = {"id": hit.id, "label": hit.label}
        return UUID(hit.id), hit.label

    # --- configuration names -------------------------------------------------------------------------------------
    def _config(self, param: str, what: str, name: str | None, candidates: list[Candidate]) -> tuple[UUID, str] | None:
        chosen = self.chosen(param)
        if chosen:
            hit = next((c for c in candidates if c.id == chosen), None)
            if hit is None:
                _raise(param, f"Unknown {what}.", [])
        elif not name or not name.strip():
            return None
        else:
            hit = pick(param, what, name.strip(), candidates, "in the configuration")
        self.resolved[param] = {"id": hit.id, "label": hit.label}
        return UUID(hit.id), hit.label

    def geography(self, name: str | None) -> tuple[UUID, str] | None:
        return self._config("geography", "geography", name, [
            Candidate(str(g.id), g.name, g.is_active) for g in self.cfg.geographies.values()])

    def region(self, name: str | None, geography_id: UUID | None = None) -> tuple[UUID, str] | None:
        regions = [r for r in self.cfg.regions.values() if geography_id is None or r.geography_id == geography_id]
        return self._config("region", "region", name, [
            Candidate(str(r.id), r.name, r.is_active,
                      self.cfg.geographies[r.geography_id].name if r.geography_id in self.cfg.geographies else None)
            for r in regions])

    def lookup(self, param: str, category: LookupCategory, what: str, name: str | None) -> tuple[UUID, str] | None:
        return self._config(param, what, name, [
            Candidate(str(lv.id), lv.label, lv.is_active) for lv in self.cfg.lookups_of(category)])

    def classification(self, c: ClassificationParam | None) -> tuple[UUID, UUID, str] | None:
        """(classification id, value id, "SBU: Digital")."""
        chosen = self.chosen("classification")
        if chosen:
            try:
                value = self.cfg.values.get(UUID(chosen))
            except ValueError:
                value = None
            if value is None:
                _raise("classification", "Unknown classification value.", [])
            cls = self.cfg.classification(value.classification_id)
        elif c is None:
            return None
        else:
            cls = next((x for x in self.cfg.classifications if x.code.lower() == c.code.strip().lower()
                        or x.name.lower() == c.code.strip().lower()), None)
            if cls is None:
                _raise("classification", f"No classification '{c.code}'.", [])
            hit = pick("classification", cls.name, c.value, [
                Candidate(str(v.id), v.name, v.is_active, cls.name) for v in self.cfg.values.values()
                if v.classification_id == cls.id], "in the configuration")
            value = self.cfg.values[UUID(hit.id)]
        label = f"{cls.name}: {value.name}" if cls else value.name
        self.resolved["classification"] = {"classification_id": str(value.classification_id), "id": str(value.id),
                                           "label": label}
        return value.classification_id, value.id, label

    def classification_by_code(self, code: str):
        return next((c for c in self.cfg.classifications if c.code.lower() == code.lower()), None)
