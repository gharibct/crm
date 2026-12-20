"""Names the model wrote -> payload values, inside the acting user's scope (decision G4). Ids from the model are never
used; an option id from /choose is looked up again among the same candidates.

Accounts are shared reference data, like on the screens: everyone works with every account that is not hidden."""

import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select

from app.api.deps import lead_scope_conditions, opportunity_scope_conditions
from app.models.accounts import Account, Contact
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.models.users import User
from app.schemas.enums import ContactStatus, LeadStatus, MainStatus, StageType
from app.schemas.enums import DraftEntity as E
from app.services import accounts as account_svc
from app.services import opportunities as opp_svc
from app.services.agents.capture.draft import ITEM_REF, Choice, Draft, DraftItem, Missing, Question, Row
from app.services.agents.capture.fields import Field, Kind
from app.services.agents.deps import AgentDeps
from app.services.assistant.errors import Clarify
from app.services.assistant.resolve import Candidate, Resolver, pick
from app.services.reference import ConfigSnapshot

MAX_OPTIONS = 60  # a list field's allowed values sent to the model or the card
MAX_TEXT = 5000
_UNITS = {"k": 1e3, "thousand": 1e3, "lakh": 1e5, "lakhs": 1e5, "lac": 1e5, "m": 1e6, "mn": 1e6, "million": 1e6,
          "cr": 1e7, "crore": 1e7, "crores": 1e7, "b": 1e9, "bn": 1e9, "billion": 1e9}


class Invalid(Exception):
    """The value can't be used; the message goes to the model and the user."""


@dataclass
class Resolved:
    value: Any  # goes into the payload
    label: str


def show_date(value: date) -> str:
    return f"{value.day} {value:%b %Y}"


def number(raw: Any) -> float:
    if isinstance(raw, bool):
        raise Invalid("that is not a number")
    if isinstance(raw, int | float):
        return float(raw)
    m = re.fullmatch(r"[^\d-]*(-?[\d,]*\.?\d+)\s*%?\s*([a-zA-Z]*)\.?", str(raw).strip())
    unit = m.group(2).lower() if m else ""
    if not m or (unit and unit not in _UNITS):
        raise Invalid(f"'{raw}' is not a number")
    return float(m.group(1).replace(",", "")) * _UNITS.get(unit, 1)


def iso_date(raw: Any) -> date:
    try:
        return datetime.fromisoformat(str(raw).strip()).date()
    except ValueError as exc:
        raise Invalid(f"'{raw}' is not a date (use YYYY-MM-DD)") from exc


def moment(raw: Any, sent_at: datetime) -> datetime:
    text = str(raw).strip()
    try:
        value = datetime.fromisoformat(text)
    except ValueError as exc:
        raise Invalid(f"'{raw}' is not a date (use YYYY-MM-DD)") from exc
    if len(text) <= 10:  # only a day was given: midday keeps it on that day in every time zone
        return sent_at if value.date() == sent_at.date() else datetime.combine(value.date(), time(12), UTC)
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def choices_of(candidates: list[Candidate]) -> list[Choice]:
    return [Choice(id=c.id, label=c.label, sub=c.sub) for c in candidates if c.active][:MAX_OPTIONS]


def stages(cfg: ConfigSnapshot, status: MainStatus, flow_id: UUID | None) -> list:
    """Open stages of a flow, in order: where a record can start or move without the closing rules."""
    return [s for s in cfg.flow_stages(status, flow_id) if s.is_active and s.stage_type == StageType.OPEN.value]


def config_candidates(cfg: ConfigSnapshot, f: Field, *, main_status: MainStatus = MainStatus.OPPORTUNITY,
                      flow_id: UUID | None = None) -> list[Candidate]:
    if f.kind == Kind.LOOKUP and f.category:
        return [Candidate(str(v.id), v.label, v.is_active) for v in cfg.lookups_of(f.category)]
    if f.kind == Kind.VALUE:
        cls = cfg.classification_by_code(f.code)
        values = sorted(cfg.values.values(), key=lambda v: (v.sort_order, v.name))
        return [Candidate(str(v.id), v.name, v.is_active) for v in values if cls and v.classification_id == cls.id]
    if f.kind == Kind.GEOGRAPHY:
        return [Candidate(str(g.id), g.name, g.is_active) for g in cfg.geographies.values()]
    if f.kind == Kind.REGION:
        return [Candidate(str(r.id), r.name, r.is_active, cfg.geographies[r.geography_id].name)
                for r in sorted(cfg.regions.values(), key=lambda r: r.name)]
    if f.kind == Kind.STAGE:
        return [Candidate(str(s.id), s.name) for s in stages(cfg, main_status, cfg.flow_of(main_status, flow_id))]
    if f.kind == Kind.FLOW:
        return [Candidate(str(x.id), x.name, x.is_active) for x in cfg.flows.values() if x.main_status == main_status.value]
    if f.kind == Kind.CURRENCY:
        return [Candidate(code, code) for code in sorted(cfg.rates)]
    return []


@dataclass
class ItemResolver:
    """Resolves one item's fields. What can't be resolved lands on the item as missing / question / problem."""

    deps: AgentDeps
    draft: Draft
    item: DraftItem
    values: dict[str, Any] = field(default_factory=dict)  # payload key -> value

    # --- results ----------------------------------------------------------------------------------------------------
    def row(self, name: str, label: str, value: str, *, default: bool = False) -> None:
        self.item.rows.append(Row(field=name, label=label, value=value, default=default))

    def missing(self, f: Field, name: str | None = None, label: str | None = None, options: list[Choice] | None = None) -> None:
        self.item.missing.append(Missing(field=name or f.name, label=label or f.label, options=options or []))

    def put(self, f: Field, hit: Resolved, *, default: bool = False) -> None:
        self.values[f.key] = hit.value
        self.row(f.name, f.label, hit.label, default=default)

    def given(self, name: str) -> bool:
        return bool(self.item.choices.get(name)) or str(self.item.fields.get(name) or "").strip() != ""

    def _ask(self, name: str, c: Clarify) -> None:
        self.item.questions.append(Question(field=name, prompt=c.prompt, options=[
            Choice(id=o.id, label=o.label, sub=o.sub) for o in c.options]))

    async def read(self, f: Field, candidates: list[Candidate] | None = None, *, name: str | None = None) -> Resolved | None:
        """The field's value, or None when it wasn't given or can't be used (then recorded on the item)."""
        name = name or f.name
        if not self.given(name):
            return None
        raw, chosen = self.item.fields.get(name), self.item.choices.get(name)
        try:
            if f.kind == Kind.ACCOUNT:
                return await self._account(raw, chosen)
            if f.kind in (Kind.LEAD, Kind.OPPORTUNITY):
                return await self._record(name, f, raw, chosen)
            if f.kind == Kind.PERSON:
                return await self._person(name, raw, chosen)
            if candidates is not None:
                return self.choose(name, f.label.lower(), raw, chosen, candidates)
            return self._plain(f, raw)
        except Invalid as exc:
            self.item.problems.append(f"{f.label}: {exc}.")
        except Clarify as c:
            if c.options:
                self._ask(name, c)
            else:
                self.item.problems.append(c.prompt)
        return None

    # --- values -----------------------------------------------------------------------------------------------------
    def _plain(self, f: Field, raw: Any) -> Resolved:
        if f.kind == Kind.NUMBER:
            value = number(raw)
            whole = value == int(value)
            return Resolved(int(value) if whole else value, f"{value:,.0f}" if whole else f"{value:,.2f}")
        if f.kind == Kind.DATE:
            day = iso_date(raw)
            return Resolved(day.isoformat(), show_date(day))
        if f.kind == Kind.DATETIME:
            when = moment(raw, self.deps.sent_at)
            return Resolved(when.isoformat(), show_date(when.date()))
        if f.kind == Kind.BOOL:
            yes = raw is True or str(raw).strip().lower() in ("yes", "true", "y", "1")
            return Resolved(yes, "Yes" if yes else "No")
        text = str(raw).strip()
        if len(text) > MAX_TEXT:
            raise Invalid(f"longer than {MAX_TEXT} characters")
        return Resolved(text, text)

    @staticmethod
    def choose(param: str, what: str, raw: Any, chosen: str | None, candidates: list[Candidate],
               where: str = "in CRMpulse") -> Resolved:
        if chosen is not None:
            hit = next((c for c in candidates if c.id == chosen), None)
            if hit is None:
                raise Invalid("that choice is no longer available")
        else:
            hit = pick(param, what, str(raw).strip(), candidates, where)
        return Resolved(hit.id, hit.label)

    def _draft_item(self, raw: Any, entity: E) -> DraftItem | None:
        """A reference to another item of this draft: its key, or the name it will have."""
        wanted = str(raw or "").strip().lower()
        for other in self.draft.items:
            if other.entity == entity and other.key != self.item.key and wanted:
                if wanted in (other.key.lower(), str(other.fields.get("name", "")).strip().lower()):
                    return other
        return None

    @staticmethod
    def _ref(other: DraftItem) -> Resolved:
        name = other.record.name if other.record else f"{other.fields.get('name', other.key)} (new)"
        return Resolved(ITEM_REF + other.key, name)

    async def _account(self, raw: Any, chosen: str | None) -> Resolved:
        if chosen is None:
            if other := self._draft_item(raw, E.ACCOUNT):
                return self._ref(other)
            found = (await self.deps.db.execute(select(Account).where(
                func.lower(Account.code) == str(raw).strip().lower(), Account.is_hidden.is_(False)))).scalar_one_or_none()
            if found is not None:
                return Resolved(str(found.id), found.name)
        resolver = Resolver(db=self.deps.db, cfg=self.deps.cfg, scope=self.deps.scope,
                            choices={"account": chosen} if chosen else {})
        hit = await resolver.account(str(raw or ""))
        if hit is None:
            raise Invalid("not found")
        return Resolved(str(hit[0]), hit[1])

    async def _record(self, param: str, f: Field, raw: Any, chosen: str | None) -> Resolved:
        lead = f.kind == Kind.LEAD
        if chosen is None and (other := self._draft_item(raw, E.LEAD if lead else E.OPPORTUNITY)):
            return self._ref(other)
        found = await find_records(self.deps, lead=lead, text=None if chosen else str(raw), record_id=chosen)
        if chosen or (len(found) == 1 and found[0].code.lower() == str(raw).strip().lower()):
            if not found:
                raise Invalid("not found")
            return Resolved(str(found[0].id), f"{found[0].code} · {found[0].name}")
        names = await account_names(self.deps, found)
        hit = pick(param, "lead" if lead else "opportunity", str(raw).strip(), [
            Candidate(str(r.id), r.name, is_open(self.deps.cfg, r), f"{r.code} · {names.get(r.account_id, '')}") for r in found],
            "among the records you can see")
        record = next(r for r in found if str(r.id) == hit.id)
        return Resolved(hit.id, f"{record.code} · {record.name}")

    async def _person(self, param: str, raw: Any, chosen: str | None) -> Resolved:
        """Any active user, like the screens' people picker; whether they may be the owner is the service's rule."""
        if chosen is None and str(raw).strip().lower() in ("me", "myself", "i", self.deps.user.full_name.lower()):
            return Resolved(str(self.deps.scope.user_id), "You")
        rows = (await self.deps.db.execute(select(User.id, User.full_name).where(User.is_active.is_(True)))).tuples()
        return self.choose(param, "person", raw, chosen, [Candidate(str(uid), name) for uid, name in rows])

    async def contacts(self, f: Field, account: str | None) -> list[str]:
        """Comma-separated names; each one a contact of the account, or a new contact in this draft."""
        names = [n.strip() for n in re.split(r"[,;\n]|\band\b", str(self.item.fields.get(f.name) or "")) if n.strip()]
        people: list[Candidate] = []
        if names and account and not account.startswith(ITEM_REF):
            rows = (await self.deps.db.execute(select(Contact).where(Contact.account_id == UUID(account)))).scalars()
            people = [Candidate(str(c.id), c.full_name, c.status == ContactStatus.ACTIVE.value, c.designation) for c in rows]
        out: list[str] = []
        labels: list[str] = []
        for name in names:
            param = f"{f.name}:{name.lower()}"
            new = next((i for i in self.draft.items if i.entity == E.CONTACT and i.key != self.item.key
                        and name.lower() in (i.key.lower(), person_name(i).lower())), None)
            if new is not None:
                out.append(ITEM_REF + new.key)
                labels.append(new.record.name if new.record else f"{person_name(new)} (new)")
                continue
            try:
                hit = self.choose(param, "contact", name, self.item.choices.get(param), people, "on this account")
                out.append(hit.value)
                labels.append(hit.label)
            except Invalid as exc:
                self.item.problems.append(f"{f.label}: {exc}.")
            except Clarify as c:
                if c.options:
                    self._ask(param, c)
                else:
                    self.item.problems.append(f"{c.prompt} Add {name} as a new contact, or leave them out.")
        if out:
            self.row(f.name, f.label, ", ".join(labels))
        return list(dict.fromkeys(out))


def person_name(item: DraftItem) -> str:
    return f"{item.fields.get('first_name', '')} {item.fields.get('last_name', '')}".strip()


async def account_names(deps: AgentDeps, records: list[Any]) -> dict[UUID, str]:
    ids = {r.account_id for r in records}
    if not ids:
        return {}
    return dict((await deps.db.execute(select(Account.id, Account.name).where(Account.id.in_(ids)))).tuples().all())


def is_open(cfg: ConfigSnapshot, record: Lead | Opportunity) -> bool:
    return record.status == LeadStatus.OPEN.value if isinstance(record, Lead) else opp_svc.is_open(cfg, record)


async def find_records(deps: AgentDeps, *, lead: bool, text: str | None = None, record_id: str | None = None,
                       account_id: UUID | None = None, limit: int = 50) -> list[Any]:
    """Leads / opportunities the acting user can see, by id, code or words of the name. Newest first."""
    model = Lead if lead else Opportunity
    conditions = list((lead_scope_conditions if lead else opportunity_scope_conditions)(deps.scope))
    if record_id:
        try:
            conditions.append(model.id == UUID(record_id))
        except ValueError:
            return []
    if text and text.strip():
        exact = list((await deps.db.execute(select(model).where(
            func.lower(model.code) == text.strip().lower(), *conditions))).scalars())
        if exact:
            return exact
        words = [w for w in re.split(r"\W+", text) if len(w) >= 3][:4]
        conditions.append(or_(model.name.ilike(f"%{text.strip()}%"), *(model.name.ilike(f"%{w}%") for w in words)))
    if account_id:
        conditions.append(model.account_id == account_id)
    return list((await deps.db.execute(
        select(model).where(*conditions).order_by(model.created_at.desc()).limit(limit))).scalars())


def same_name(a: str, b: str) -> bool:
    x, y = (account_svc.normalize_name(n) for n in (a, b))
    return bool(x and y) and (x == y or (min(len(x), len(y)) >= 6 and (x in y or y in x)))
