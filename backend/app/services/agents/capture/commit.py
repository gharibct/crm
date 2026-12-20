"""Saving a confirmed draft, with no model involved (decision G3): every item goes through the service function its
screen uses, so checks, audit and notifications are the same. One transaction: everything is saved or nothing is.

save_item() is also the dry run (validate.py), inside a savepoint that is rolled back."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select

from app.api.deps import Scope
from app.crud.audit import record_audit
from app.models.accounts import Account, Contact
from app.models.agents import AgentCommit
from app.schemas.accounts import AccountCreate, ContactCreate
from app.schemas.engagement import ActivityCreate, TaskCreate
from app.schemas.enums import AccountStatus, DraftItemStatus
from app.schemas.enums import DraftEntity as E
from app.schemas.lead import LeadCreate, LeadTransitionRequest, LeadUpdate
from app.schemas.opportunity import OpportunityCreate, OpportunityUpdate, TransitionRequest
from app.services import accounts as account_svc
from app.services import engagement as engagement_svc
from app.services import leads as lead_svc
from app.services import opportunities as opp_svc
from app.services.agents.capture.draft import ITEM_REF, Choice, DraftItem, Question, Record
from app.services.agents.capture.fields import DUPLICATE
from app.services.agents.capture.resolve import find_records, is_open, same_name
from app.services.agents.deps import AgentDeps

NEW = "new"
# What the matching endpoints ask for. Whether this record may be changed is the services' rule (require_editable).
_PERMISSIONS: dict[E, tuple[str, ...]] = {
    E.ACCOUNT: ("account.create", "account.edit"), E.CONTACT: ("contact.create",), E.LEAD: ("lead.view", "lead.create"),
    E.OPPORTUNITY: ("opportunity.view", "opportunity.create"), E.ACTIVITY: ("activity.create",), E.TASK: ("task.create",),
    E.LEAD_UPDATE: ("lead.view",), E.LEAD_STAGE: ("lead.view",),
    E.OPPORTUNITY_UPDATE: ("opportunity.view",), E.OPPORTUNITY_STAGE: ("opportunity.view",),
}
_WHAT = {E.ACCOUNT: "create accounts", E.CONTACT: "create contacts", E.LEAD: "create leads",
         E.OPPORTUNITY: "create opportunities", E.ACTIVITY: "log activities", E.TASK: "create tasks",
         E.LEAD_UPDATE: "change leads", E.LEAD_STAGE: "change leads", E.OPPORTUNITY_UPDATE: "change opportunities",
         E.OPPORTUNITY_STAGE: "change opportunities"}
_EDITS = {E.LEAD_UPDATE: "lead", E.LEAD_STAGE: "lead", E.OPPORTUNITY_UPDATE: "opportunity", E.OPPORTUNITY_STAGE: "opportunity"}


class Duplicates(Exception):
    def __init__(self, question: Question):
        super().__init__(question.prompt)
        self.question = question


def refused(scope: Scope, entity: E) -> str | None:
    """Why the role can't do this, or None. Checked when drafting and again when saving."""
    allowed = scope.can("agent.capture") and all(scope.can(p) for p in _PERMISSIONS[entity])
    if label := _EDITS.get(entity):
        allowed = allowed and (scope.can(f"{label}.edit") or scope.edits_all(label))
    return None if allowed else f"Your role can't {_WHAT[entity]}."


def substitute(payload: Any, saved: dict[str, Record]) -> Any:
    """item:<key> -> the id that item was saved under."""
    if isinstance(payload, str) and payload.startswith(ITEM_REF):
        return saved[payload[len(ITEM_REF):]].id
    if isinstance(payload, dict):
        return {k: substitute(v, saved) for k, v in payload.items()}
    if isinstance(payload, list):
        return [substitute(v, saved) for v in payload]
    return payload


# --- duplicates -------------------------------------------------------------------------------------------------------


def duplicate_answer(item: DraftItem) -> str:
    return (item.choices.get(DUPLICATE) or str(item.fields.get(DUPLICATE) or "")).strip()


async def link_existing(deps: AgentDeps, item: DraftItem) -> bool:
    """The user chose the record that already exists: the item stands for it and creates nothing."""
    answer = duplicate_answer(item)
    if not answer or answer.lower() == NEW or item.entity not in (E.ACCOUNT, E.CONTACT, E.LEAD, E.OPPORTUNITY):
        return False
    found: Any = None
    if item.entity in (E.LEAD, E.OPPORTUNITY):
        lead = item.entity == E.LEAD
        rows = await find_records(deps, lead=lead, record_id=answer) or await find_records(deps, lead=lead, text=answer)
        found = next((r for r in rows if answer.lower() in (str(r.id), r.code.lower())), None)
    else:
        model = Account if item.entity == E.ACCOUNT else Contact
        conditions = [Account.is_hidden.is_(False)] if model is Account else []
        try:
            conditions.append(model.id == UUID(answer))
        except ValueError:
            conditions.append(func.lower(model.code) == answer.lower())
        found = (await deps.db.execute(select(model).where(*conditions))).scalar_one_or_none()
    if found is None:
        item.problems.append(f"'{answer}' was not found. Pick the existing record, or create a new one.")
        return False
    item.record = Record(id=str(found.id), code=found.code, name=getattr(found, "full_name", None) or found.name,
                         action="existing")
    item.title, item.status = f"Existing: {item.record.name}", DraftItemStatus.SAVED
    return True


def _question(what: str, found: list[Choice]) -> Duplicates:
    prompt = (f"{'A similar ' + what if len(found) == 1 else 'Similar ' + what + 's'} already exist{'s' if len(found) == 1 else ''}. "
              "Use an existing one, or create a new one?") if found else f"This {what} already exists (owned by another team)."
    return Duplicates(Question(field=DUPLICATE, prompt=prompt, options=[*found, Choice(id=NEW, label=f"Create a new {what}")]))


async def _service_duplicates(deps: AgentDeps, what: str, exc: HTTPException) -> Exception:
    """The service's own duplicate check (409 POSSIBLE_DUPLICATE) as a question; any other error unchanged."""
    if not isinstance(exc.detail, dict) or exc.detail.get("code") != "POSSIBLE_DUPLICATE":
        return exc
    rows = exc.detail["duplicates"]
    hidden: set[str] = set()
    if what == "account":
        hidden = {str(i) for i in (await deps.db.execute(select(Account.id).where(
            Account.id.in_([UUID(r["id"]) for r in rows]), Account.is_hidden.is_(True)))).scalars()}
    return _question(what, [Choice(id=r["id"], label=r["name"], sub=f"{r['code']} · {r['status']} · {r['reason']}")
                            for r in rows if r["id"] not in hidden])


async def _check_open_twin(deps: AgentDeps, item: DraftItem, account_id: str, name: str) -> None:
    """The screens don't check this; a capture request often repeats a deal that is already there."""
    if duplicate_answer(item).lower() == NEW:
        return
    lead = item.entity == E.LEAD
    rows = await find_records(deps, lead=lead, account_id=UUID(account_id), limit=200)
    twins = [r for r in rows if is_open(deps.cfg, r) and same_name(r.name, name)][:5]
    if twins:
        raise _question("lead" if lead else "opportunity", [
            Choice(id=str(r.id), label=r.name, sub=f"{r.code} · {deps.cfg.stage(r.sub_stage_id).name}") for r in twins])


# --- one item ---------------------------------------------------------------------------------------------------------


async def save_item(deps: AgentDeps, item: DraftItem, saved: dict[str, Record], *, dry_run: bool = False) -> Record:
    """Raises HTTPException / ValidationError like the endpoint would, or Duplicates."""
    db, cfg, scope = deps.db, deps.cfg, deps.scope
    if reason := refused(scope, item.entity):
        raise HTTPException(403, reason)
    p = substitute(item.payload, saved)
    new = duplicate_answer(item).lower() == NEW
    match item.entity:
        case E.ACCOUNT:
            return await _save_account(deps, AccountCreate(**p, ignore_duplicates=new), dry_run)
        case E.CONTACT:
            try:
                contact = await account_svc.create_contact(db, cfg, scope, ContactCreate(**p, ignore_duplicates=new))
            except HTTPException as exc:
                raise await _service_duplicates(deps, "contact", exc) from exc
            return Record(id=str(contact.id), code=contact.code, name=contact.full_name)
        case E.LEAD:
            lead_in = LeadCreate(**p)
            await _check_open_twin(deps, item, p["account_id"], lead_in.name)
            lead = await lead_svc.create(db, cfg, scope, lead_in)
            return Record(id=str(lead.id), code=lead.code, name=lead.name)
        case E.OPPORTUNITY:
            opp_in = OpportunityCreate(**p)
            await _check_open_twin(deps, item, p["account_id"], opp_in.name)
            opp = await opp_svc.create(db, cfg, scope, opp_in)
            return Record(id=str(opp.id), code=opp.code, name=opp.name)
        case E.ACTIVITY:
            activity = await engagement_svc.create_activity(db, cfg, scope, ActivityCreate(**p))
            return Record(id=str(activity.id), code=activity.code, name=activity.subject)
        case E.TASK:
            task = await engagement_svc.create_task(db, scope, TaskCreate(**p))
            return Record(id=str(task.id), code=task.code, name=task.title)
        case E.LEAD_UPDATE:
            lead = await lead_svc.update(db, cfg, scope, UUID(p.pop("lead_id")), LeadUpdate(**p))
            return Record(id=str(lead.id), code=lead.code, name=lead.name, action="update")
        case E.OPPORTUNITY_UPDATE:
            opp = await opp_svc.update(db, cfg, scope, UUID(p.pop("opportunity_id")), OpportunityUpdate(**p))
            return Record(id=str(opp.id), code=opp.code, name=opp.name, action="update")
        case E.LEAD_STAGE:
            lead = await lead_svc.transition(db, cfg, scope, UUID(p.pop("lead_id")), LeadTransitionRequest(**p))
            return Record(id=str(lead.id), code=lead.code, name=lead.name, action="transition")
        case E.OPPORTUNITY_STAGE:
            opp, _ = await opp_svc.transition(db, cfg, scope, UUID(p.pop("opportunity_id")), TransitionRequest(**p))
            return Record(id=str(opp.id), code=opp.code, name=opp.name, action="transition")


async def _save_account(deps: AgentDeps, payload: AccountCreate, dry_run: bool) -> Record:
    """Created, then approved directly when its creator may (decision 2026-12-11), else sent for approval."""
    db, scope = deps.db, deps.scope
    try:
        account = await account_svc.create(db, deps.cfg, scope, payload)
    except HTTPException as exc:
        raise await _service_duplicates(deps, "account", exc) from exc
    if account_svc.may_approve_directly(await account_svc.load_approvers(db), scope, account):
        await account_svc.decide(db, scope, account.id, approve=True)
    else:
        await account_svc.submit(db, scope, account.id)
    pending = account.account_status != AccountStatus.APPROVED.value
    record = Record(id=str(account.id), code=account.code, name=account.name, pending=pending)
    if dry_run and pending:  # the items that need the approval are checked as if it had been given
        account.account_status = AccountStatus.APPROVED.value
        await db.flush()
    return record


# --- the confirmation -------------------------------------------------------------------------------------------------


async def save_draft(deps: AgentDeps, conversation_id: UUID, items: list[DraftItem]) -> list[DraftItem]:
    """Saves the READY items, in the given (dependency) order, inside one savepoint: an error leaves nothing behind and
    is raised to the caller. Records are set on the items only once all of them are saved."""
    saved: dict[str, Record] = {i.key: i.record for i in deps.draft.items if i.record}
    done: list[tuple[DraftItem, Record]] = []
    async with deps.db.begin_nested():
        for item in items:
            if item.status != DraftItemStatus.READY:
                continue
            record = saved[item.key] = await save_item(deps, item, saved)
            now = datetime.now(UTC)
            deps.db.add(AgentCommit(
                id=uuid4(), conversation_id=conversation_id, item_key=item.key, entity=item.entity.value,
                action=record.action, record_id=UUID(record.id), record_code=record.code, created_at=now, updated_at=now))
            # On top of the service's own audit row: which conversation it came from.
            await record_audit(deps.db, user_id=deps.scope.user_id, action="capture.commit", entity_type=entity_type(item.entity),
                               entity_id=UUID(record.id), details={"via": "capture_agent", "conversation": str(conversation_id),
                                                                   "item": item.key, "change": record.action})
            done.append((item, record))
    for item, record in done:
        item.record, item.status = record, DraftItemStatus.SAVED
    return [item for item, _ in done]


def entity_type(entity: E) -> str:
    return entity.value.removesuffix("_update").removesuffix("_stage")
