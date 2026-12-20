"""The capture agent's tools (docs/AI_AGENTS.md 6.4). They read inside the acting user's scope and change only the draft;
everything in and out is names, labels and codes. They run one at a time: they share the request's database session."""

import re
from typing import Any

from pydantic_ai import Agent, RunContext
from sqlalchemy import or_, select

from app.models.accounts import Account, Contact
from app.models.users import User
from app.schemas.enums import DraftEntity, MainStatus
from app.schemas.enums import DraftEntity as E
from app.services import accounts as account_svc
from app.services import opportunities as opp_svc
from app.services.agents.capture.draft import MAX_ITEMS, DraftItem
from app.services.agents.capture.fields import SPECS, Field, canonical, fields_of
from app.services.agents.capture.resolve import find_records as visible_records
from app.services.agents.capture.resolve import account_names, config_candidates, is_open, show_date
from app.services.agents.capture.validate import evaluate
from app.services.agents.deps import AgentDeps
from app.services.assistant.resolve import best_matches

MAX_FOUND = 8
Ctx = RunContext[AgentDeps]


def item_state(item: DraftItem) -> dict[str, Any]:
    """What the model needs to know about an item; empty parts are left out."""
    out: dict[str, Any] = {
        "item_key": item.key, "entity": item.entity.value, "status": item.status.value,
        "resolved": {r.label: f"{r.value}{' (default)' if r.default else ''}" for r in item.rows},
        "missing": [{"field": m.field, "label": m.label, **({"allowed": [o.label for o in m.options]} if m.options else {})}
                    for m in item.missing],
        "questions": [{"field": q.field, "ask": q.prompt, "options": [
            f"{o.label} ({o.sub})" if o.sub else o.label for o in q.options]} for q in item.questions],
        "invalid": item.problems, "warnings": item.warnings,
        "record": f"{item.record.code} ({item.record.action})" if item.record else None,
    }
    return {k: v for k, v in out.items() if v}


def draft_state(deps: AgentDeps) -> dict[str, Any]:
    return {"items": [item_state(i) for i in deps.draft.items], "complete": deps.draft.complete}


def _status_of(entity: E) -> MainStatus:
    return MainStatus.LEAD if entity in (E.LEAD, E.LEAD_STAGE) else MainStatus.OPPORTUNITY


def _labels(deps: AgentDeps, f: Field, entity: E, flow_id=None) -> list[str]:
    return [c.label for c in config_candidates(deps.cfg, f, main_status=_status_of(entity), flow_id=flow_id) if c.active]


async def find_accounts(ctx: Ctx, name: str) -> dict[str, Any]:
    """Accounts whose name is like `name`, with their code, approval status, lifecycle and owner.

    Args:
        name: the company name as the user wrote it, or an account code.
    """
    deps = ctx.deps
    if not deps.scope.can("account.view"):
        return {"accounts": [], "note": "This user can't see accounts."}
    words = [w for w in account_svc.normalize_name(name).split() if len(w) >= 3][:3]
    terms = [Account.name.ilike(f"%{name.strip()}%"), Account.code.ilike(name.strip()),
             *(Account.name.ilike(f"%{w}%") for w in words)]
    rows = list((await deps.db.execute(select(Account).where(or_(*terms)).limit(200))).scalars())
    wanted = account_svc.normalize_name(name)
    rows.sort(key=lambda a: (account_svc.normalize_name(a.name) != wanted, name.lower() not in a.name.lower(), a.name.lower()))
    shown = [a for a in rows if not a.is_hidden][:MAX_FOUND]
    owners = dict((await deps.db.execute(select(User.id, User.full_name).where(
        User.id.in_({a.owner_id for a in shown})))).tuples().all()) if shown else {}
    out: dict[str, Any] = {"accounts": [{
        "code": a.code, "name": a.name, "status": a.account_status, "lifecycle": a.lifecycle_status,
        "owner": owners.get(a.owner_id, ""), "location": a.hq} for a in shown]}
    if any(a.is_hidden and account_svc.normalize_name(a.name) == wanted for a in rows):
        out["note"] = "An account with this name already exists (owned by another team)."
    return out


async def find_contacts(ctx: Ctx, account: str, name: str | None = None) -> dict[str, Any]:
    """Contacts of one account.

    Args:
        account: the account's code (from find_accounts).
        name: part of the person's name; leave out for all.
    """
    deps = ctx.deps
    if not deps.scope.can("contact.view"):
        return {"contacts": [], "note": "This user can't see contacts."}
    found = (await deps.db.execute(select(Account).where(
        Account.code.ilike(account.strip()), Account.is_hidden.is_(False)))).scalar_one_or_none()
    if found is None:
        return {"contacts": [], "note": "Account not found. Use the code from find_accounts."}
    conditions = [Contact.account_id == found.id]
    if name:
        words = [w for w in re.split(r"\W+", name) if len(w) >= 2]
        conditions += [or_(Contact.first_name.ilike(f"%{w}%"), Contact.last_name.ilike(f"%{w}%")) for w in words]
    rows = (await deps.db.execute(select(Contact).where(*conditions).limit(20))).scalars()
    return {"contacts": [{"name": c.full_name, "designation": c.designation, "status": c.status} for c in rows]}


async def find_records(ctx: Ctx, kind: str, code_or_name: str, account: str | None = None) -> dict[str, Any]:
    """Leads or opportunities the user can see.

    Args:
        kind: "lead" or "opportunity".
        code_or_name: a code such as OP-2026-0007, or words from the name.
        account: the account's code, to narrow the search.
    """
    deps, lead = ctx.deps, kind.strip().lower().startswith("lead")
    if not deps.scope.can("lead.view" if lead else "opportunity.view"):
        return {"records": [], "note": "This user can't see these records."}
    account_id = None
    if account:
        account_id = await deps.db.scalar(select(Account.id).where(Account.code.ilike(account.strip()), Account.is_hidden.is_(False)))
        if account_id is None:
            return {"records": [], "note": "Account not found. Use the code from find_accounts."}
    rows = (await visible_records(deps, lead=lead, text=code_or_name, account_id=account_id))[:MAX_FOUND]
    names = await account_names(deps, rows)
    out = []
    for r in rows:
        row = {"code": r.code, "name": r.name, "account": names.get(r.account_id, ""),
               "stage": deps.cfg.stage(r.sub_stage_id).name, "open": is_open(deps.cfg, r), "next_step": r.next_step}
        if not lead and r.expected_close_date:
            row["expected_close"] = show_date(r.expected_close_date)
        out.append(row)
    return {"records": out}


async def get_field_requirements(ctx: Ctx, entity: DraftEntity, stage: str | None = None, flow: str | None = None) -> dict[str, Any]:
    """The fields an entity accepts, which are mandatory (at that stage), and the allowed values of list fields.

    Args:
        entity: what the draft item creates or changes.
        stage: the stage name, when the user gave one.
        flow: the stage flow name, when the user gave one.
    """
    deps, cfg = ctx.deps, ctx.deps.cfg
    specs = {f.name: f for f in fields_of(cfg, entity)}
    flow_id = None
    if flow and "flow" in specs:
        hits = best_matches(flow, config_candidates(cfg, specs["flow"], main_status=_status_of(entity)))
        flow_id = next((x.id for x in cfg.flows.values() if hits and str(x.id) == hits[0].id), None)
    needed = {f.name for f in specs.values() if f.required}
    if entity == E.OPPORTUNITY:
        needed |= {"line_value", "offering or product"}
        if stage and (hits := best_matches(stage, config_candidates(cfg, specs["stage"], flow_id=flow_id))):
            chosen = next(s for s in cfg.sub_stages.values() if str(s.id) == hits[0].id)
            extra = opp_svc.required_fields(cfg, chosen.id, flow_id)
            needed |= {"business_category"} if "business_category_id" in extra else set()
            needed |= {"bant_need"} if chosen.funnel_code != "L3" else set()
    out = []
    for f in specs.values():
        row: dict[str, Any] = {"field": f.name, "label": f.label, "type": f.kind.value}
        if f.name in needed:
            row["mandatory"] = True
        if labels := _labels(deps, f, entity, flow_id):
            row["allowed"] = labels if len(labels) <= 25 else [*labels[:25], "... (get_reference for all)"]
        out.append(row)
    return {"fields": out, "mandatory": sorted(needed), "defaults":
            "owner, stage flow, stage, currency, geography, region, probability, activity date and assignee are filled in by the server"}


async def get_reference(ctx: Ctx, kind: str) -> dict[str, Any]:
    """Every allowed value of one list field.

    Args:
        kind: the field name, such as lead_source, region, vertical, offering, stage, activity type.
    """
    deps = ctx.deps
    for entity in SPECS:
        name = canonical(deps.cfg, entity, kind)
        f = next((x for x in fields_of(deps.cfg, entity) if x.name == name), None)
        if f is not None and (labels := _labels(deps, f, entity)):
            return {"kind": f.label, "values": labels[:200]}
    return {"kind": kind, "values": [], "note": "Not a list field."}


async def set_draft(ctx: Ctx, item_key: str, entity: DraftEntity, fields: dict[str, str | float | int | bool | None],
                    depends_on: str | None = None) -> dict[str, Any]:
    """Adds or changes one draft item. Fields you leave out keep their value; null removes one. Returns what the server
    understood, what is missing and what needs the user's decision. Saves nothing.

    Args:
        item_key: your short name for the item, such as "opp1". Use the same key to change it.
        entity: what it creates (account, contact, lead, opportunity, activity, task) or changes (lead_update,
            opportunity_update, lead_stage, opportunity_stage).
        fields: field name -> value, as names and labels, dates as YYYY-MM-DD.
        depends_on: the item_key of the new account, lead or opportunity this item belongs to.
    """
    deps = ctx.deps
    key = re.sub(r"[^a-z0-9_]+", "_", item_key.strip().lower())[:40] or "item"
    item = deps.draft.get(key)
    if item is not None and not item.open:
        return {"error": f"'{key}' is already saved. Use a new item_key (an update item to change the record)."}
    if item is None or item.entity != entity:
        if item is None and len(deps.draft.items) >= MAX_ITEMS:
            return {"error": f"A draft holds at most {MAX_ITEMS} items. Ask the user to split the request."}
        fresh = DraftItem(key=key, entity=entity, sent_at=deps.sent_at)
        if item is None:
            deps.draft.items.append(fresh)
        else:
            deps.draft.items[deps.draft.items.index(item)] = fresh
        item = fresh
    unknown = []
    for name, value in fields.items():
        field = canonical(deps.cfg, entity, name)
        if field is None:
            unknown.append(name)
            continue
        item.choices = {k: v for k, v in item.choices.items() if k != field and not k.startswith(f"{field}:")}
        if value is None or value == "":
            item.fields.pop(field, None)
        else:
            item.fields[field] = value
    if depends_on:
        item.depends_on = re.sub(r"[^a-z0-9_]+", "_", depends_on.strip().lower())[:40]
    await evaluate(deps)
    out = item_state(item)
    if unknown:
        out["unknown_fields"] = unknown
    others = [item_state(i) for i in deps.draft.items if i.key != key and i.open]
    if others:
        out["other_items"] = [{k: v for k, v in o.items() if k != "resolved"} for o in others]
    out["draft_complete"] = deps.draft.complete
    return out


async def remove_draft_item(ctx: Ctx, item_key: str) -> dict[str, Any]:
    """Takes one item out of the draft.

    Args:
        item_key: the item's key.
    """
    deps = ctx.deps
    item = deps.draft.get(item_key.strip().lower())
    if item is None or not item.open:
        return {"error": "No such unsaved item."}
    deps.draft.items.remove(item)
    await evaluate(deps)
    return draft_state(deps)


async def request_commit(ctx: Ctx) -> str:
    """Ask the user to confirm the complete draft. Call it once draft_complete is true; it ends your turn."""
    # Never reached: the run ends here (requires_approval) and the confirmation is our code's job (service.confirm).
    return "The draft is waiting for the user's confirmation."


def register(agent: Agent[AgentDeps, Any]) -> None:
    for fn in (find_accounts, find_contacts, find_records, get_field_requirements, get_reference, set_draft, remove_draft_item):
        agent.tool(sequential=True)(fn)
    agent.tool(sequential=True, requires_approval=True)(request_commit)
