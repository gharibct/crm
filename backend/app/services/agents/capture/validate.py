"""Dry-run validation: what would happen if the user confirmed now (docs/AI_AGENTS.md 6.4).

Two passes over every unsaved item:
1. resolve: names -> ids, server defaults (6.3), required fields for the entity, stage and flow;
2. dry run: the complete items go through the real services (commit.save_item) inside a savepoint that is always rolled
   back, in dependency order, so a draft is checked by exactly the rules the confirmation will run."""

from datetime import date
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from pydantic import ValidationError

from app.models.accounts import Account
from app.models.lead import Lead
from app.models.opportunity import Opportunity
from app.schemas.enums import AccountStatus, DraftItemStatus, FunnelCode, LineItemType, MainStatus, StageType
from app.schemas.enums import DraftEntity as E
from app.services import opportunities as opp_svc
from app.services.agents.capture import commit
from app.services.agents.capture.draft import ITEM_REF, DraftItem, Missing, Record
from app.services.agents.capture.fields import (
    LABELS,
    MAX_LINES,
    SPECS,
    Field,
    Kind,
    header_classes,
    line_fields,
)
from app.services.agents.capture.resolve import (
    ItemResolver,
    Resolved,
    choices_of,
    config_candidates,
    person_name,
    show_date,
    stages,
)
from app.services.agents.deps import AgentDeps
from app.services.assistant.resolve import Candidate, best_matches
from app.services.reference import REPORTING_CURRENCY

# Saving order; also the order items can refer to each other in.
ORDER = [E.ACCOUNT, E.CONTACT, E.LEAD, E.OPPORTUNITY, E.LEAD_UPDATE, E.OPPORTUNITY_UPDATE, E.LEAD_STAGE,
         E.OPPORTUNITY_STAGE, E.ACTIVITY, E.TASK]
_NEEDS_APPROVED_ACCOUNT = {E.LEAD, E.OPPORTUNITY, E.ACTIVITY}
_LIST_KINDS = {Kind.LOOKUP, Kind.VALUE, Kind.GEOGRAPHY, Kind.REGION, Kind.STAGE, Kind.FLOW, Kind.CURRENCY}
CLOSE_IN_APP = "Won, Lost and On hold need a PO or a reason: do that in CRMpulse."


def ordered(items: list[DraftItem]) -> list[DraftItem]:
    return sorted(items, key=lambda i: ORDER.index(i.entity))


def refs(payload: Any) -> set[str]:
    """Keys of the other draft items a payload points to."""
    if isinstance(payload, str):
        return {payload[len(ITEM_REF):]} if payload.startswith(ITEM_REF) else set()
    values = payload.values() if isinstance(payload, dict) else payload if isinstance(payload, list) else []
    return {key for value in values for key in refs(value)}


async def evaluate(deps: AgentDeps) -> None:
    """Recomputes every unsaved item of deps.draft against current data, configuration and permissions."""
    for item in ordered(deps.draft.open_items):
        item.clear_results()
        item.title = LABELS[item.entity]
        if reason := commit.refused(deps.scope, item.entity):
            item.problems.append(reason)
            continue
        if await commit.link_existing(deps, item):
            continue
        await _Resolve(deps, deps.draft, item).run()
        name = item.fields.get("name") or item.fields.get("subject") or item.fields.get("title") or person_name(item)
        if name:
            item.title = f"{LABELS[item.entity]}: {name}"
    await _dry_run(deps, ordered(deps.draft.open_items))


class _Resolve(ItemResolver):
    """Entity-specific reading, defaults and required fields."""

    async def run(self) -> None:
        match self.item.entity:
            case E.ACCOUNT:
                await self._simple()
                self._region_decides_geography()
            case E.CONTACT:
                await self._simple()
            case E.LEAD | E.OPPORTUNITY:
                await self._sales_item()
            case E.ACTIVITY:
                await self._activity()
            case E.TASK:
                await self._task()
            case E.LEAD_UPDATE | E.OPPORTUNITY_UPDATE:
                await self._update()
            case _:
                await self._stage_move()
        self.item.payload = self.values

    # --- shared -----------------------------------------------------------------------------------------------------
    @property
    def specs(self) -> dict[str, Field]:
        return {f.name: f for f in SPECS[self.item.entity]}

    async def _field(self, f: Field, **where: Any) -> bool:
        """Reads one field into the payload; a required one that wasn't given is reported missing."""
        candidates = config_candidates(self.deps.cfg, f, **where) if f.kind in _LIST_KINDS else None
        hit = await self.read(f, candidates)
        if hit is not None:
            self.put(f, hit)
        elif f.required and not self.given(f.name):
            self.missing(f, options=choices_of(candidates or []))
        return hit is not None

    async def _simple(self) -> None:
        self._link_default()
        for f in self.specs.values():
            await self._field(f)

    def _link_default(self) -> None:
        """depends_on and the "Create from text" context fill the record an item is about when the text didn't."""
        fields, specs = self.item.fields, self.specs
        if any(self.given(k) for k in ("account", "lead", "opportunity")):
            return
        other = self.draft.get(self.item.depends_on or "")
        link = {E.ACCOUNT: "account", E.LEAD: "lead", E.OPPORTUNITY: "opportunity"}.get(other.entity) if other else None
        if other and link in specs:
            fields[link] = other.key
            return
        for key in ("opportunity", "account"):
            if key in specs and self.draft.context.get(key):
                fields[key] = self.draft.context[key]
                return

    async def _account_row(self, token: str | None) -> Account | None:
        """The saved account behind a payload value (None for one this draft will create)."""
        if token and token.startswith(ITEM_REF):
            other = self.draft.get(token[len(ITEM_REF):])
            token = other.record.id if other and other.record else None
        return await self.deps.db.get(Account, UUID(token)) if token else None

    def _region_decides_geography(self) -> None:
        region = self.deps.cfg.regions.get(UUID(self.values["region_id"])) if self.values.get("region_id") else None
        if region and not self.values.get("geography_id") and not self.given("geography"):
            self.values["geography_id"] = str(region.geography_id)
            self.row("geography", "Geography", self.deps.cfg.geographies[region.geography_id].name, default=True)

    # --- lead / opportunity -----------------------------------------------------------------------------------------
    async def _sales_item(self) -> None:
        cfg, specs = self.deps.cfg, self.specs
        status = MainStatus.LEAD if self.item.entity == E.LEAD else MainStatus.OPPORTUNITY
        self._link_default()
        await self._field(specs["account"])
        await self._field(specs["name"])
        if not await self._field(specs["owner"]) and not self.given("owner"):
            self.row("owner", "Owner", "You", default=True)
        await self._field(specs["flow"], main_status=status)
        flow = cfg.flow_of(status, UUID(self.values["flow_id"]) if self.values.get("flow_id") else None)
        if not self._closing_stage(status) and not await self._field(specs["stage"], main_status=status, flow_id=flow):
            first = next(iter(stages(cfg, status, flow)), None)
            if first and not self.given("stage"):
                self.put(specs["stage"], Resolved(str(first.id), first.name), default=True)
        await self._from_account()
        done = {"account", "name", "owner", "flow", "stage", "currency", "geography", "region", "contacts"}
        for f in specs.values():
            if f.name not in done:
                await self._field(f)
        self.values["contacts"] = [{"contact_id": c} for c in await self.contacts(specs["contacts"], self.values.get("account_id"))]
        await self._header_classes()
        if self.item.entity == E.OPPORTUNITY:
            await self._lines()
            self._stage_requirements(flow)

    def _closing_stage(self, status: MainStatus) -> bool:
        """Won / Lost / Hold through the agent is out of scope (decision G7)."""
        wanted = str(self.item.fields.get("stage") or "").strip()
        if not wanted or status != MainStatus.OPPORTUNITY:
            return False
        stages_ = self.deps.cfg.stages_of(status)
        closing = [Candidate(str(s.id), s.name) for s in stages_ if s.stage_type != StageType.OPEN.value]
        if wanted.lower() in ("won", "lost", "hold", "on hold", "closed") or best_matches(wanted, closing):
            self.item.problems.append(CLOSE_IN_APP)
            return True
        return False

    async def _from_account(self) -> None:
        """Currency, geography and region: as given, else the account's."""
        cfg, specs = self.deps.cfg, self.specs
        for name in ("currency", "geography", "region"):
            await self._field(specs[name])
        token = self.values.get("account_id")
        source: dict[str, Any] = {}
        if (account := await self._account_row(token)) is not None:
            source = {"currency": account.currency, "geography_id": account.geography_id, "region_id": account.region_id}
        elif token and token.startswith(ITEM_REF) and (other := self.draft.get(token[len(ITEM_REF):])):
            source = other.payload
        if not self.given("currency"):
            code = source.get("currency") or REPORTING_CURRENCY
            self.put(specs["currency"], Resolved(code, code), default=True)
        if not self.given("geography") and not self.given("region"):
            for name, names in (("geography", cfg.geographies), ("region", cfg.regions)):
                value = source.get(f"{name}_id")
                if value and UUID(str(value)) in names:
                    self.put(specs[name], Resolved(str(value), names[UUID(str(value))].name), default=True)
        self._region_decides_geography()

    async def _header_classes(self) -> None:
        cfg, chosen = self.deps.cfg, {}
        account = await self._account_row(self.values.get("account_id"))
        for f in header_classes(cfg, self.item.entity):
            inherited = account.vertical_value_id if account is not None and f.code == "VERTICAL" else None
            if inherited and not self.given(f.name):
                self.row(f.name, f.label, cfg.values[inherited].name, default=True)  # the service takes it from the account
            elif await self._field(f):
                chosen[str(cfg.classification_by_code(f.code).id)] = self.values.pop(f.key)
        self.values["classifications"] = chosen

    async def _lines(self) -> None:
        """One line from the unprefixed fields, more from line_2_..., line_3_..."""
        cfg = self.deps.cfg
        specs = {f.name: f for f in line_fields(cfg)}
        out = []
        for n in range(1, MAX_LINES + 1):
            prefix = "" if n == 1 else f"line_{n}_"
            if n > 1 and not any(self.given(prefix + name) for name in specs):
                continue
            line: dict[str, Any] = {"classifications": {}}
            for f in specs.values():
                name, label = prefix + f.name, f.label if n == 1 else f"Line {n}: {f.label}"
                options = config_candidates(cfg, f) if f.kind == Kind.VALUE else None
                hit = await self.read(f, options, name=name)
                if hit is None:
                    if f.required and not self.given(name):
                        self.missing(f, name, label, choices_of(options or []))
                    continue
                self.row(name, label, hit.label)
                if f.kind == Kind.VALUE and f.code not in ("SBU", "OFFERING", "PRODUCT"):
                    line["classifications"][str(cfg.classification_by_code(f.code).id)] = hit.value
                else:
                    line[f.key] = hit.value
            where = "" if n == 1 else f"Line {n}: "
            if not self.given(prefix + "offering") and not self.given(prefix + "product"):
                self.missing(specs["offering"], prefix + "offering", where + "What is sold (a service offering, or a product)",
                             choices_of(config_candidates(cfg, specs["offering"])))
            if not self.given(prefix + "line_value"):
                self.missing(specs["line_value"], prefix + "line_value", where + "Value")
            product = line.get("product_value_id") and not line.get("offering_value_id")
            line["item_type"] = (LineItemType.PRODUCT if product else LineItemType.SERVICES).value
            if not product:
                line.pop("product_value_id", None)
            line.setdefault("description", str(self.values.get("name") or ""))
            out.append(line)
        self.values["line_items"] = out

    def _stage_requirements(self, flow: UUID | None) -> None:
        """What opportunities.check_stage_requirements enforces, asked for by name instead of as an error."""
        cfg, specs, stage_id = self.deps.cfg, self.specs, self.values.get("sub_stage_id")
        if not stage_id:
            return
        stage = cfg.stage(UUID(stage_id))
        if not self.given("probability"):
            self.row("probability", "Probability", f"{stage.probability}%", default=True)
        if stage.funnel_code != FunnelCode.L3.value and not self.given("bant_need"):
            self.missing(specs["bant_need"], label="Need (the specific business requirement)")
        if "business_category_id" in opp_svc.required_fields(cfg, stage.id, flow) and not self.given("business_category"):
            self.missing(specs["business_category"], options=choices_of(config_candidates(cfg, specs["business_category"])))

    # --- activity / task --------------------------------------------------------------------------------------------
    async def _about(self) -> str | None:
        """Reads the opportunity, lead or account the item is about: the most specific one given."""
        self._link_default()
        for name in ("opportunity", "lead", "account"):
            if self.given(name):
                return name if await self._field(self.specs[name]) else None
        return None

    async def _activity(self) -> None:
        specs = self.specs
        about = await self._about()
        if about is None and not any(self.given(n) for n in ("opportunity", "lead", "account")):
            self.missing(specs["account"], label="The account, lead or opportunity it was about")
        for name in ("type", "purpose", "subject", "notes", "follow_up_required"):
            await self._field(specs[name])
        if not await self._field(specs["date"]) and not self.given("date"):
            sent = self.item.sent_at or self.deps.sent_at
            self.put(specs["date"], Resolved(sent.isoformat(), show_date(sent.date())), default=True)
        if about:
            self.values["context_type"] = about
        self.values["contact_ids"] = await self.contacts(specs["contacts"], await self._account_of(about))
        await self._next_step(about)
        if title := await self.read(specs["follow_up_task"]):
            self.row("follow_up_task", "Follow-up task", title.label)
            due = await self.read(specs["follow_up_task_due_date"])
            if due is not None:
                self.row("follow_up_task_due_date", "Follow-up task due", due.label)
            elif not self.given("follow_up_task_due_date"):
                self.missing(specs["follow_up_task_due_date"])
            who = await self.read(specs["follow_up_task_assignee"])
            if who is not None or not self.given("follow_up_task_assignee"):
                self.row("follow_up_task_assignee", "Follow-up task assignee", who.label if who else "You", default=who is None)
            self.values["follow_up_task"] = {"title": title.value, "due_date": due.value if due else None,
                                             "assignee_id": who.value if who else str(self.deps.scope.user_id)}

    async def _next_step(self, about: str | None) -> None:
        """The service writes both values as given, so the one that wasn't mentioned keeps its current value."""
        specs, step = self.specs, {}
        for name in ("next_step", "next_follow_up_date"):
            if hit := await self.read(specs[name]):
                step[name] = hit.value
                self.row(name, specs[name].label, hit.label)
        if not step:
            return
        token = str(self.values.get(f"{about}_id") or "") if about in ("lead", "opportunity") else ""
        if token and not token.startswith(ITEM_REF):
            record = await self.deps.db.get(Lead if about == "lead" else Opportunity, UUID(token))
            step.setdefault("next_step", record.next_step)
            step.setdefault("next_follow_up_date", record.next_follow_up_date.isoformat() if record.next_follow_up_date else None)
        self.values["next_step_update"] = step

    async def _account_of(self, about: str | None) -> str | None:
        token = self.values.get(f"{about}_id") if about else None
        if not token or about == "account":
            return token
        if token.startswith(ITEM_REF):
            other = self.draft.get(token[len(ITEM_REF):])
            if other is None or other.record is None:
                return other.payload.get("account_id") if other else None
            token = other.record.id
        record = await self.deps.db.get(Lead if about == "lead" else Opportunity, UUID(token))
        return str(record.account_id) if record else None

    async def _task(self) -> None:
        specs = self.specs
        await self._field(specs["title"])
        await self._field(specs["due_date"])
        if not await self._field(specs["assignee"]) and not self.given("assignee"):
            self.put(specs["assignee"], Resolved(str(self.deps.scope.user_id), "You"), default=True)
        await self._about()
        await self._field(specs["description"])

    # --- changes to existing records --------------------------------------------------------------------------------
    async def _record_of(self, name: str) -> Lead | Opportunity | None:
        spec = self.specs[name]
        self._link_default()
        if not await self._field(spec):
            return None
        token = self.values[spec.key]
        if token.startswith(ITEM_REF):
            self.item.problems.append("Put this on the new record itself instead of a separate change.")
            return None
        return await self.deps.db.get(Lead if name == "lead" else Opportunity, UUID(token))

    async def _update(self) -> None:
        name = "lead" if self.item.entity == E.LEAD_UPDATE else "opportunity"
        record = await self._record_of(name)
        changes = [f for f in self.specs.values() if f.name != name]
        for f in changes:
            if await self._field(f):
                old = getattr(record, f.key, None) if record is not None else None
                self.item.rows[-1].before = show_date(old) if isinstance(old, date) else str(old or "—")
        if not any(self.given(f.name) for f in changes):
            self.item.missing.append(Missing(field="next_step", label="What to change (next step, dates, description or qualification)"))

    async def _stage_move(self) -> None:
        name = "lead" if self.item.entity == E.LEAD_STAGE else "opportunity"
        status = MainStatus.LEAD if name == "lead" else MainStatus.OPPORTUNITY
        record, specs = await self._record_of(name), self.specs
        if self._closing_stage(status):
            return
        await self._field(specs["flow"], main_status=status)
        flow = UUID(self.values["flow_id"]) if self.values.get("flow_id") else (record.flow_id if record is not None else None)
        if await self._field(specs["stage"], main_status=status, flow_id=flow) and record is not None:
            self.item.rows[-1].before = self.deps.cfg.stage(record.sub_stage_id).name
        for f in specs.values():
            if f.name not in (name, "flow", "stage"):
                await self._field(f)
        if not self.given("effective_date"):
            day = min((self.item.sent_at or self.deps.sent_at).date(), self.deps.today)
            self.put(specs["effective_date"], Resolved(day.isoformat(), show_date(day)), default=True)


# --- the dry run ------------------------------------------------------------------------------------------------------


def problem(exc: HTTPException | ValidationError) -> str:
    if isinstance(exc, ValidationError):
        return "; ".join(f"{'.'.join(map(str, e['loc'])) or 'value'}: {e['msg']}" for e in exc.errors()[:3])
    detail = exc.detail
    return detail if isinstance(detail, str) else str(detail.get("message", "Not allowed."))


async def _dry_run(deps: AgentDeps, items: list[DraftItem]) -> None:
    draft = deps.draft
    saved: dict[str, Record] = {i.key: i.record for i in draft.items if i.record}
    waiting: set[str] = set()
    for record in saved.values():  # approved since? Then nothing waits for it any more
        if record.pending:
            account = await deps.db.get(Account, UUID(record.id))
            record.pending = account is not None and account.account_status != AccountStatus.APPROVED.value
    outer = await deps.db.begin_nested()
    try:
        for record in [r for r in saved.values() if r.pending]:  # check the rest as if it were approved
            (await deps.db.get(Account, UUID(record.id))).account_status = AccountStatus.APPROVED.value
        await deps.db.flush()
        for item in items:
            if item.missing or item.questions or item.problems:
                continue
            needs = refs(item.payload)
            if blocked := sorted(k for k in needs if k not in saved):
                other = draft.get(blocked[0])
                item.warnings.append(f"Waits until '{other.title if other else blocked[0]}' is complete.")
                continue
            inner = await deps.db.begin_nested()
            try:
                record = await commit.save_item(deps, item, saved, dry_run=True)
                await inner.commit()
            except commit.Duplicates as dup:
                await inner.rollback()
                item.questions.append(dup.question)
                continue
            except (HTTPException, ValidationError) as exc:
                await inner.rollback()
                item.problems.append(problem(exc))
                continue
            saved[item.key] = record
            waits = bool(needs & waiting) or (
                item.entity in _NEEDS_APPROVED_ACCOUNT and any(saved[k].pending for k in needs))
            if waits:
                waiting.add(item.key)
            item.status = DraftItemStatus.AFTER_APPROVAL if waits else DraftItemStatus.READY
            if record.pending:
                item.warnings.append("A new account goes to its region's approvers first.")
            if commit.duplicate_answer(item).lower() == commit.NEW:
                item.warnings.append("Created although a similar record exists.")
    finally:
        await outer.rollback()
