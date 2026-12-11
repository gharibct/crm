"""Rules shared by Leads and Opportunities, written once and parameterised by each module's models (SalesModels):
ownership, approved accounts, lookups, classifications, contacts with roles, ageing and the "My team" (reportees)
filter. Line items are opportunity-only (services/opportunity_lines.py). Module-specific rules stay in services/leads.py and services/opportunities.py."""

from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.models.accounts import Account, Contact
from app.models.access import AccessVisibleOwner
from app.schemas.enums import AccountStatus, AgeingBucket, ContactStatus, LookupCategory, MainStatus
from app.schemas.sales import SalesContactIn, SalesContactRead
from app.services.reference import ConfigSnapshot, require_active_user, require_lookup, unprocessable


@dataclass(frozen=True)
class SalesModels:
    """One module's tables. `fk` is the child tables' column pointing at the parent record."""

    label: str  # "lead" / "opportunity", for messages
    parent: Any
    fk: str
    classification: Any
    contact: Any
    contact_role: Any
    contact_fk: str  # contact_role column pointing at the contact link

    def child_fk(self, model):
        return getattr(model, self.fk)


# --- Ageing and "My team" -----------------------------------------------------------------

AGEING_DAYS = {
    AgeingBucket.D0_30: (0, 30),
    AgeingBucket.D31_60: (31, 60),
    AgeingBucket.D61_90: (61, 90),
    AgeingBucket.D90_PLUS: (91, None),
}


# --- Stage flows (decision 2026-12-11) ------------------------------------------------------------------------------


def resolve_flow(cfg: ConfigSnapshot, main_status: MainStatus, flow_id: UUID | None, current: UUID | None = None) -> UUID | None:
    """The flow a record is put on: the chosen one (active and of this Main Status; an inactive flow only when it is
    the record's current one), else the default flow."""
    if flow_id is None:
        return current or cfg.default_flow_id(main_status)
    flow = cfg.flows.get(flow_id)
    if flow is None or flow.main_status != main_status.value or (not flow.is_active and flow_id != current):
        raise unprocessable("Select an active stage flow.", "FLOW_INVALID")
    return flow.id


def require_in_flow(cfg: ConfigSnapshot, stage, flow_id: UUID | None) -> None:
    """A record's stage must belong to its flow (closing stages are shared by every flow)."""
    if not cfg.in_flow(stage, flow_id):
        flow = cfg.flows.get(flow_id) if flow_id else None
        raise unprocessable(f"{stage.name} is not a stage of the {flow.name if flow else 'selected'} flow.", "STAGE_NOT_IN_FLOW")


def flow_change_remarks(cfg: ConfigSnapshot, old: UUID | None, new: UUID | None, remarks: str | None) -> str | None:
    """Stage history notes a flow change in the row's remarks (the row records the stage move itself)."""
    if old == new:
        return remarks
    name = lambda f: cfg.flows[f].name if f in cfg.flows else "Standard"  # noqa: E731
    note = f"Flow changed: {name(old)} → {name(new)}."
    return f"{note} {remarks}" if remarks else note


def ageing_bucket(days: int) -> AgeingBucket:
    for bucket, (low, high) in AGEING_DAYS.items():
        if days >= low and (high is None or days <= high):
            return bucket
    return AgeingBucket.D0_30


def days_since(start: date, today: date) -> int:
    return max((today - start).days, 0)


def team_people(user_id: UUID):
    """The user and all their direct / indirect reportees (the "My team" filter; it narrows, never widens)."""
    return select(AccessVisibleOwner.owner_id).where(AccessVisibleOwner.user_id == user_id)


# --- Guards ----------------------------------------------------------------------------------


def can_edit(scope: Scope, record, label: str) -> bool:
    """`<label>.edit_all` edits any record; otherwise the role may edit this kind of record AND the owner is the
    caller or one of their reportees. Visibility from a Data Visibility Profile or a Corporate Team is read-only
    (docs/user-access-data-visibility.md, 9)."""
    return scope.edits_all(label) or (scope.can(f"{label}.edit") and scope.can_manage_owner(record.owner_id))


def require_editable(scope: Scope, record, label: str) -> None:
    if scope.edits_all(label):
        return
    if not scope.can(f"{label}.edit"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Your role cannot change {label}s.")
    if not scope.can_manage_owner(record.owner_id):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, f"Only the owner or their reporting managers can change this {label}."
        )


async def require_approved_account(db: AsyncSession, account_id: UUID) -> Account:
    account = await db.get(Account, account_id)
    if account is None:
        raise unprocessable("Unknown account.")
    if account.account_status != AccountStatus.APPROVED.value:
        raise unprocessable(
            f"Only Approved accounts can be used in leads and opportunities (this one is {account.account_status}).",
            "ACCOUNT_NOT_APPROVED",
        )
    return account


async def account_inactive(db: AsyncSession, account_id: UUID) -> bool:
    account = await db.get(Account, account_id)
    return account is not None and account.account_status == AccountStatus.INACTIVE.value


async def check_owner(
    db: AsyncSession, scope: Scope, label: str, owner_id: UUID, current_owner: UUID | None = None
) -> None:
    """Users own what they create; assigning to someone else needs the reassign permission."""
    if owner_id != scope.user_id and owner_id != current_owner and not scope.can(f"{label}.reassign"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Your role cannot assign {label}s to others.")
    await require_active_user(db, owner_id)


def check_refs(cfg: ConfigSnapshot, data: dict, existing=None) -> None:
    for key, category, what in (
        ("lead_type_id", LookupCategory.LEAD_TYPE, "lead type"),
        ("lead_source_id", LookupCategory.LEAD_SOURCE, "lead source"),
        ("business_category_id", LookupCategory.BUSINESS_CATEGORY, "business category"),
    ):
        if key in data:
            require_lookup(cfg, data[key], category, what, allow=getattr(existing, key, None))


# --- Classifications --------------------------------------------------------------------------


def default_classifications(cfg: ConfigSnapshot, chosen: dict[UUID, UUID | None], account: Account) -> dict[UUID, UUID | None]:
    """Vertical is derived from the account unless selected."""
    vertical = cfg.classification_by_code("VERTICAL")
    out = dict(chosen)
    if vertical and account.vertical_value_id and out.get(vertical.id) is None and vertical.id not in chosen:
        out[vertical.id] = account.vertical_value_id
    return out


async def classification_map(db: AsyncSession, m: SalesModels, ids: list[UUID]) -> dict[UUID, dict[UUID, UUID]]:
    out: dict[UUID, dict[UUID, UUID]] = {i: {} for i in ids}
    if ids:
        fk = m.child_fk(m.classification)
        rows = await db.execute(
            select(fk, m.classification.classification_id, m.classification.value_id).where(fk.in_(ids))
        )
        for parent_id, cls_id, value_id in rows:
            out[parent_id][cls_id] = value_id
    return out


async def replace_classifications(db: AsyncSession, m: SalesModels, parent_id: UUID, chosen: dict[UUID, UUID]) -> None:
    current = {row.classification_id: row for row in (await db.execute(
        select(m.classification).where(m.child_fk(m.classification) == parent_id)
    )).scalars()}
    for cls_id, row in current.items():
        if cls_id not in chosen:
            await db.delete(row)
        elif row.value_id != chosen[cls_id]:
            row.value_id = chosen[cls_id]
    for cls_id, value_id in chosen.items():
        if cls_id not in current:
            db.add(m.classification(id=uuid4(), **{m.fk: parent_id}, classification_id=cls_id, value_id=value_id))
    await db.flush()


# --- Contacts with roles --------------------------------------------------------------------------


async def replace_contacts(db: AsyncSession, cfg: ConfigSnapshot, m: SalesModels, record, contacts: list[SalesContactIn]) -> None:
    """Only contacts of the record's account; new ones must be Active; roles are optional, several allowed, from
    the Contact Role list."""
    link_fk = m.child_fk(m.contact)
    role_fk = getattr(m.contact_role, m.contact_fk)
    current = {row.contact_id: row for row in (await db.execute(select(m.contact).where(link_fk == record.id))).scalars()}
    seen: set[UUID] = set()
    for item in contacts:
        if item.contact_id in seen:
            raise unprocessable("A contact is listed twice.")
        seen.add(item.contact_id)
        contact = await db.get(Contact, item.contact_id)
        if contact is None or contact.account_id != record.account_id:
            raise unprocessable(f"Only contacts of the {m.label}'s account can be selected.")
        if item.contact_id not in current and contact.status != ContactStatus.ACTIVE.value:
            raise unprocessable(f"{contact.full_name} is Inactive and cannot be added.")
        for role_id in item.role_ids:
            require_lookup(cfg, role_id, LookupCategory.CONTACT_ROLE, "contact role")
    for contact_id, row in current.items():
        if contact_id not in seen:
            await db.delete(row)
    await db.flush()
    for item in contacts:
        row = current.get(item.contact_id)
        if row is None:
            row = m.contact(id=uuid4(), **{m.fk: record.id}, contact_id=item.contact_id)
            db.add(row)
            await db.flush()
        roles = {r.role_id: r for r in (await db.execute(select(m.contact_role).where(role_fk == row.id))).scalars()}
        for role_id, role_row in roles.items():
            if role_id not in item.role_ids:
                await db.delete(role_row)
        for role_id in dict.fromkeys(item.role_ids):
            if role_id not in roles:
                db.add(m.contact_role(id=uuid4(), **{m.contact_fk: row.id}, role_id=role_id))
    await db.flush()


async def contact_links(db: AsyncSession, m: SalesModels, parent_id: UUID) -> list[SalesContactIn]:
    """The record's contacts and role ids, in the input shape (copying them to another record)."""
    role_fk = getattr(m.contact_role, m.contact_fk)
    out = []
    for row in (await db.execute(select(m.contact).where(m.child_fk(m.contact) == parent_id))).scalars():
        role_ids = list((await db.execute(select(m.contact_role.role_id).where(role_fk == row.id))).scalars())
        out.append(SalesContactIn(contact_id=row.contact_id, role_ids=role_ids))
    return out


async def contact_reads(db: AsyncSession, cfg: ConfigSnapshot, m: SalesModels, parent_id: UUID) -> list[SalesContactRead]:
    out = []
    for link in await contact_links(db, m, parent_id):
        contact = await db.get(Contact, link.contact_id)
        out.append(SalesContactRead(
            contact_id=link.contact_id, role_ids=link.role_ids, contact_name=contact.full_name if contact else "",
            designation=contact.designation if contact else None, email=contact.email if contact else None,
            status=contact.status if contact else "", roles=[cfg.lookup_label(r) for r in link.role_ids],
        ))
    return sorted(out, key=lambda c: c.contact_name)


async def contact_snapshot(db: AsyncSession, m: SalesModels, parent_id: UUID) -> list[list[str]]:
    """Comparable {contact: roles} for auditing role changes."""
    return sorted([str(c.contact_id), *sorted(map(str, c.role_ids))] for c in await contact_links(db, m, parent_id))
