"""Leads: scoped list, Kanban data and Excel export, create / edit, stage moves, disqualify, Convert to Opportunity,
line items, contacts with roles and history. Rules live in services/leads.py and services/sales_common.py."""

from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, Scope, build_scope, get_scope, pagination_params, require_permission
from app.core.db import get_db
from app.crud.audit import diff, record_audit
from app.models.config import SubStage
from app.models.engagement import Activity, Task
from app.models.lead import Lead, LeadContact
from app.models.opportunity import Opportunity, OpportunityContact, OpportunityContactRole
from app.models.users import User
from app.schemas.common import Page
from app.schemas.enums import LeadStatus, OwnedEntity
from app.schemas.lead import (
    ConvertRequest,
    DisqualifyRequest,
    LeadCreate,
    LeadHistoryRead,
    LeadRead,
    LeadTransitionRequest,
    LeadUpdate,
)
from app.schemas.sales import LineItemIn, ListSummary, SalesContactIn, SalesContactRead, StageTotals
from app.services import usd
from app.services import accounts as account_svc
from app.services import attachments as attachment_svc
from app.services import leads as svc
from app.services import notifications as notify_svc
from app.services import opportunities as opp_svc
from app.services import opportunity_delivery as opp_delivery
from app.services import opportunity_lines as opp_lines
from app.services import ownership
from app.services import sales_common as common
from app.services.code_generator import generate_code
from app.services.excel import workbook_response
from app.services.reference import REPORTING_CURRENCY, check_classifications, check_currency, check_geo, load_config, unprocessable

router = APIRouter(prefix="/leads", tags=["Leads"], dependencies=[Depends(require_permission("lead.view"))])

_can_create = [Depends(require_permission("lead.create"))]
_can_delete = [Depends(require_permission("lead.delete"))]
M = svc.MODELS

_SORTS = {
    "created": Lead.created_at,
    "updated": Lead.updated_at,
    "name": Lead.name,
    "code": Lead.code,
    "stage_since": Lead.stage_effective_date,
    "follow_up": Lead.next_follow_up_date,
    "stage": select(SubStage.sort_order).where(SubStage.id == Lead.sub_stage_id).scalar_subquery(),
}


async def _load(db: AsyncSession, user: User, lead_id: UUID) -> Lead:
    return await svc.get_scoped(db, await build_scope(db, user), lead_id)


attachment_svc.register_target("lead", attachment_svc.AttachmentTarget(load=_load))


def _order(sort: str):
    descending = sort.startswith("-")
    key = sort.lstrip("-")
    column = svc.value_usd_expr() if key == "value" else _SORTS.get(key)
    if column is None:
        raise unprocessable(f"Unknown sort '{key}'.")
    if key == "follow_up":
        return [column.is_(None), column.desc() if descending else column.asc(), Lead.code]
    return [column.desc() if descending else column.asc(), Lead.code]


async def _read(db: AsyncSession, scope: Scope, lead: Lead) -> LeadRead:
    return (await svc.serialize(db, await load_config(db), scope, [lead]))[0]


async def _audit(db: AsyncSession, scope: Scope, lead: Lead, action: str, **details) -> None:
    await record_audit(db, user_id=scope.user_id, action=f"lead.{action}", entity_type="lead", entity_id=lead.id,
                       details=details or None)


async def _notify_assigned(db: AsyncSession, scope: Scope, lead: Lead) -> None:
    await notify_svc.notify(
        db, recipient_id=lead.owner_id, actor_id=scope.user_id, type="lead_assigned",
        title=f"{lead.code} was assigned to you", body=lead.name, link=f"/leads/{lead.id}",
        entity_type="lead", entity_id=lead.id,
    )


# --- Reads ---------------------------------------------------------------------------


@router.get("", response_model=Page[LeadRead])
async def list_leads(
    f: svc.LeadFilters = Depends(svc.filter_params),
    sort: str = Query(default="-updated", description="created|updated|name|code|value|stage_since|stage|follow_up; '-' = desc."),
    pagination: PaginationParams = Depends(pagination_params),
    scope: Scope = Depends(get_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = svc.scoped_conditions(scope, f)
    total = (await db.execute(select(func.count()).select_from(Lead).where(*conditions))).scalar_one()
    rows = list((await db.execute(
        select(Lead).where(*conditions).order_by(*_order(sort)).offset(pagination.skip).limit(pagination.limit)
    )).scalars())
    return Page(items=await svc.serialize(db, await load_config(db), scope, rows), total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/by-stage", response_model=list[StageTotals])
async def leads_by_stage(f: svc.LeadFilters = Depends(svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Count and indicative USD value per Lead sub-stage of the filtered list (Kanban column headers)."""
    return await svc.stage_totals(db, scope, f)


@router.get("/summary", response_model=ListSummary)
async def leads_summary(f: svc.LeadFilters = Depends(svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Card counts (open, converted, disqualified, all), list totals and the needs-attention count."""
    return await svc.list_summary(db, scope, f)


@router.get("/export")
async def export_leads(f: svc.LeadFilters = Depends(svc.filter_params), scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    rows = list((await db.execute(select(Lead).where(*svc.scoped_conditions(scope, f)).order_by(*_order("-updated")))).scalars())
    reads = await svc.serialize(db, cfg, scope, rows)
    classes = [c for c in cfg.classifications if c.is_active]
    headers = ["ID", "Legacy ID", "Name", "Account", "Owner", "Reporting Manager", "Sub-Stage", "Status", "Currency",
               "Indicative Value", f"Indicative Value ({REPORTING_CURRENCY})", "Days in Stage", "Lead Type", "Lead Source",
               "Disqualified as", "Opportunity", "Geography", "Region", *[c.name for c in classes]]
    data = [
        [r.code, r.legacy_code or "", r.name, r.account_name, r.owner_name, r.manager_name, r.sub_stage_name,
         r.status.value, r.currency, r.indicative_value, round(r.indicative_value_usd, 2), r.days_in_stage, r.lead_type,
         r.lead_source, r.disposition.value if r.disposition else "", r.converted_opportunity_code, r.geography_name,
         r.region_name, *[(cfg.values[r.classifications[c.id]].name if c.id in r.classifications else "") for c in classes]]
        for r in reads
    ]
    return workbook_response("Leads", headers, data, money_columns={9, 10})


@router.get("/{lead_id}", response_model=LeadRead)
async def get_lead(lead_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    return await _read(db, scope, await svc.get_scoped(db, scope, lead_id))


@router.get("/{lead_id}/history", response_model=list[LeadHistoryRead])
async def lead_history(lead_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    lead = await svc.get_scoped(db, scope, lead_id)
    return await svc.history(db, await load_config(db), lead)


@router.get("/{lead_id}/contacts", response_model=list[SalesContactRead])
async def get_contacts(lead_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    await svc.get_scoped(db, scope, lead_id)
    return await common.contact_reads(db, await load_config(db), M, lead_id)


# --- Create / edit ------------------------------------------------------------------------

_HEADER_FIELDS = (
    "geography_id", "region_id", "lead_type_id", "lead_source_id", "business_category_id", "provisional_value",
    "next_step", "next_follow_up_date", "description", "bant_budget", "bant_authority", "bant_need", "bant_timeline",
    "qualification_remarks",
)


@router.post("", response_model=LeadRead, status_code=status.HTTP_201_CREATED, dependencies=_can_create)
async def create_lead(payload: LeadCreate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    account = await common.require_approved_account(db, payload.account_id)
    owner_id = payload.owner_id or scope.user_id
    await common.check_owner(db, scope, "lead", owner_id)
    stage = svc.check_stage_choice(cfg, payload.sub_stage_id)
    data = payload.model_dump()
    common.check_refs(cfg, data)
    check_geo(cfg, payload.geography_id, payload.region_id)
    await check_currency(db, payload.currency)
    classes = check_classifications(cfg, common.default_classifications(cfg, payload.classifications, account))
    value = payload.provisional_value or 0
    rate = usd.current_rate(cfg, payload.currency)

    now = datetime.now(UTC)
    lead = Lead(
        id=uuid4(), code=await generate_code(db, "LEAD"), name=payload.name.strip(), account_id=account.id,
        sub_stage_id=stage.id, stage_effective_date=now.date(), owner_id=owner_id,
        currency=payload.currency, indicative_value=value, exchange_rate=rate,
        indicative_value_usd=usd.entered(payload.currency, value, rate, payload.indicative_value_usd),
        status=LeadStatus.OPEN.value, disposition=None,
        disposition_remarks=None, disposition_date=None, created_by=scope.user_id, updated_by=scope.user_id,
        created_at=now, updated_at=now, **{k: data[k] for k in _HEADER_FIELDS},
    )
    db.add(lead)
    await db.flush()
    await common.replace_classifications(db, M, lead.id, classes)
    if payload.contacts:
        await common.replace_contacts(db, cfg, M, lead, payload.contacts)
    db.add(svc.history_row(lead, None, now.date(), "Lead created", scope.user_id))
    await db.flush()
    await account_svc.recalc_lifecycle(db, account.id)
    await _audit(db, scope, lead, "create", code=lead.code)
    await _notify_assigned(db, scope, lead)
    return await _read(db, scope, lead)


@router.patch("/{lead_id}", response_model=LeadRead)
async def update_lead(lead_id: UUID, payload: LeadUpdate, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    lead = await svc.get_scoped(db, scope, lead_id)
    svc.require_editable(scope, lead)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("name", "account_id", "owner_id", "currency", "classifications"):
        if required in changes and changes[required] is None:
            changes.pop(required)
    # An owner change goes through the shared transfer (same as Bulk Ownership Transfer): checks, ownership period,
    # audit and notifications.
    owner_id = changes.pop("owner_id", lead.owner_id)
    owner_reason = changes.pop("owner_change_reason", None)
    owner_effective = changes.pop("owner_effective_date", None)
    if owner_id != lead.owner_id:
        await ownership.transfer(db, cfg, scope, OwnedEntity.LEAD, lead, owner_id, effective=owner_effective,
                                 reason=owner_reason)
    if changes:
        await svc.require_workable(db, lead)
    if "account_id" in changes and changes["account_id"] != lead.account_id:
        if await db.scalar(select(exists().where(LeadContact.lead_id == lead.id))):
            raise unprocessable("Remove the lead's contacts before moving it to another account.")
        await common.require_approved_account(db, changes["account_id"])
    common.check_refs(cfg, changes, lead)
    if "geography_id" in changes or "region_id" in changes:
        check_geo(cfg, changes.get("geography_id", lead.geography_id), changes.get("region_id", lead.region_id),
                  existing=(lead.geography_id, lead.region_id))
    if changes.get("currency"):
        await check_currency(db, changes["currency"], existing=lead.currency)
    audit_extra: dict = {}
    if "classifications" in changes:
        existing = (await common.classification_map(db, M, [lead.id]))[lead.id]
        chosen = check_classifications(cfg, payload.classifications or {}, existing)
        if chosen != existing:
            audit_extra["classifications"] = [{str(k): str(v) for k, v in existing.items()}, {str(k): str(v) for k, v in chosen.items()}]
        await common.replace_classifications(db, M, lead.id, chosen)
        changes.pop("classifications")

    old_account = lead.account_id
    in_usd = changes.pop("indicative_value_usd", None)
    recurrency = bool(changes.get("currency")) and changes["currency"] != lead.currency
    previous_usd = lead.indicative_value_usd
    delta = diff(lead, changes)
    for name, value in changes.items():
        setattr(lead, name, value.strip() if name == "name" else value)
    if recurrency:
        lead.exchange_rate = usd.current_rate(cfg, lead.currency)
    if "provisional_value" in changes or recurrency or in_usd is not None:
        await svc.recompute_value(db, lead, in_usd, recurrency=recurrency)
        if lead.indicative_value_usd != previous_usd and lead.currency != REPORTING_CURRENCY:
            audit_extra["indicative_value_usd"] = [previous_usd, lead.indicative_value_usd]
    lead.updated_by, lead.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    if lead.account_id != old_account:
        await account_svc.recalc_lifecycle(db, old_account)
        await account_svc.recalc_lifecycle(db, lead.account_id)
    if delta or audit_extra:
        await _audit(db, scope, lead, "update", changes={**delta, **audit_extra})
    return await _read(db, scope, lead)


@router.put("/{lead_id}/contacts", response_model=list[SalesContactRead])
async def replace_contacts(lead_id: UUID, contacts: list[SalesContactIn], scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    lead = await svc.get_scoped(db, scope, lead_id)
    svc.require_editable(scope, lead)
    await svc.require_workable(db, lead)
    before = await common.contact_snapshot(db, M, lead.id)
    await common.replace_contacts(db, cfg, M, lead, contacts)
    after = await common.contact_snapshot(db, M, lead.id)
    if before != after:
        await _audit(db, scope, lead, "contacts", changes={"contact_roles": [before, after]})
    return await common.contact_reads(db, cfg, M, lead.id)


# --- Lifecycle ----------------------------------------------------------------------------


@router.post("/{lead_id}/transition", response_model=LeadRead)
async def transition(lead_id: UUID, payload: LeadTransitionRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    cfg = await load_config(db)
    lead = await svc.get_scoped(db, scope, lead_id)
    svc.require_editable(scope, lead)
    previous = await svc.apply_transition(db, cfg, scope, lead, payload)
    await _audit(db, scope, lead, "transition", changes={"sub_stage_id": [str(previous), str(lead.sub_stage_id)]},
                 effective_date=payload.effective_date.isoformat(), remarks=payload.remarks)
    return await _read(db, scope, lead)


@router.post("/{lead_id}/disqualify", response_model=LeadRead)
async def disqualify(lead_id: UUID, payload: DisqualifyRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Unqualified / Not Interested end the lead. It keeps its history and stays available for review, read-only."""
    lead = await svc.get_scoped(db, scope, lead_id)
    svc.require_editable(scope, lead)
    await svc.require_workable(db, lead)
    lead.status = LeadStatus.DISQUALIFIED.value
    lead.disposition, lead.disposition_remarks, lead.disposition_date = payload.disposition.value, payload.remarks.strip(), date.today()
    lead.updated_by, lead.updated_at = scope.user_id, datetime.now(UTC)
    await db.flush()
    await account_svc.recalc_lifecycle(db, lead.account_id)
    await _audit(db, scope, lead, "disqualify", changes={"status": [LeadStatus.OPEN.value, lead.status]},
                 disposition=lead.disposition, remarks=payload.remarks)
    return await _read(db, scope, lead)


@router.post("/{lead_id}/convert", response_model=LeadRead, dependencies=[Depends(require_permission("lead.convert"))])
async def convert(lead_id: UUID, payload: ConvertRequest, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)):
    """Convert (decision 2026-11-27): creates a new Opportunity pre-filled from the lead (account, owner,
    geography / region, lead type / source, business category, currency, BANT, description, header
    classifications and contacts) with the first line given here (its SBU defaults to the lead's SBU, its value to
    the lead's provisional value), and makes the lead Converted and read-only. The opportunity qualification rule
    applies (Need plus an estimated value, 422 QUALIFICATION_REQUIRED). Returns the lead; converted_opportunity_id
    is the new opportunity."""
    cfg = await load_config(db)
    lead = await svc.get_scoped(db, scope, lead_id)
    svc.require_editable(scope, lead)
    await svc.require_workable(db, lead)
    await common.require_approved_account(db, lead.account_id)
    stage = opp_svc.check_stage_choice(cfg, payload.sub_stage_id, open_only=True)
    lead_classes = (await common.classification_map(db, M, [lead.id]))[lead.id]
    sbu = cfg.classification_by_code("SBU")
    first = payload.first_line
    line_in = LineItemIn(
        sbu_value_id=first.sbu_value_id or (lead_classes.get(sbu.id) if sbu else None) or uuid4(),
        item_type=first.item_type, offering_value_id=first.offering_value_id, product_value_id=first.product_value_id,
        description=(first.description or payload.name or lead.name).strip(),
        line_value=first.line_value if first.line_value is not None else (lead.provisional_value or 0),
    )
    # The opportunity keeps the lead's rate, and its USD figure while the value is the lead's own.
    if first.line_value_usd is not None:
        line_in.line_value_usd = first.line_value_usd
    elif line_in.line_value == lead.indicative_value:
        line_in.line_value_usd = lead.indicative_value_usd
    line = opp_lines.build_line_item(cfg, uuid4(), 1, line_in, currency=lead.currency, rate=lead.exchange_rate)
    estimated = line.line_value
    opp_svc.check_stage_requirements(cfg, stage.id, values={
        "bant_need": lead.bant_need, "estimated_value": estimated, "expected_close_date": payload.expected_close_date,
        "business_category_id": lead.business_category_id,
    }, line_item_count=1, require_need=True)
    probability = stage.probability if payload.probability is None else payload.probability
    overridden = opp_svc.check_probability(cfg, scope, stage.id, probability, payload.probability_justification)

    now = datetime.now(UTC)
    opp = Opportunity(
        id=uuid4(), code=await generate_code(db, "OPPORTUNITY"), name=(payload.name or lead.name).strip(),
        account_id=lead.account_id, lead_id=lead.id, sub_stage_id=stage.id, stage_effective_date=now.date(),
        owner_id=lead.owner_id, geography_id=lead.geography_id,
        region_id=lead.region_id, lead_type_id=lead.lead_type_id, lead_source_id=lead.lead_source_id,
        business_category_id=lead.business_category_id, currency=lead.currency,
        provisional_value=None, estimated_value=estimated, exchange_rate=lead.exchange_rate,
        estimated_value_usd=line.line_value_usd, probability=probability,
        probability_overridden=overridden, probability_justification=payload.probability_justification if overridden else None,
        expected_close_date=payload.expected_close_date, actual_close_date=None, next_step=lead.next_step,
        next_follow_up_date=lead.next_follow_up_date, description=lead.description, bant_budget=lead.bant_budget,
        bant_authority=lead.bant_authority, bant_need=lead.bant_need, bant_timeline=lead.bant_timeline,
        qualification_remarks=lead.qualification_remarks, loss_reason_id=None, closure_remarks=None, on_hold=False,
        hold_reason_id=None, hold_remarks=None, hold_resume_date=None, origin_opportunity_id=None, origin_type=None,
        origin_at=None, created_by=scope.user_id, updated_by=scope.user_id, created_at=now, updated_at=now,
    )
    db.add(opp)
    await db.flush()
    header = {c.id for c in cfg.classifications if not cfg.is_line_level(c)}
    await common.replace_classifications(db, opp_svc.MODELS, opp.id, {k: v for k, v in lead_classes.items() if k in header})
    # Copied as they are (an Inactive contact on the lead stays linked), not re-validated as new links.
    for link in await common.contact_links(db, M, lead.id):
        row = OpportunityContact(id=uuid4(), opportunity_id=opp.id, contact_id=link.contact_id)
        db.add(row)
        await db.flush()
        for role_id in link.role_ids:
            db.add(OpportunityContactRole(id=uuid4(), opportunity_contact_id=row.id, role_id=role_id))
    line.opportunity_id = opp.id
    db.add(line)
    db.add(opp_svc.history_row(opp, None, now.date(), payload.remarks or f"Converted from lead {lead.code}", scope.user_id))
    lead.status, lead.converted_opportunity_id, lead.converted_at = LeadStatus.CONVERTED.value, opp.id, now
    lead.updated_by, lead.updated_at = scope.user_id, now
    await db.flush()
    await opp_delivery.add_system_revenue(db, cfg, opp)  # the pipeline counts revenue rows (decision 2026-12-02)
    await account_svc.recalc_lifecycle(db, lead.account_id)
    await _audit(db, scope, lead, "convert", changes={"status": [LeadStatus.OPEN.value, lead.status]}, opportunity=opp.code)
    await record_audit(db, user_id=scope.user_id, action="opportunity.create", entity_type="opportunity", entity_id=opp.id,
                       details={"code": opp.code, "converted_from": lead.code})
    if opp.owner_id != scope.user_id:
        await notify_svc.notify(
            db, recipient_id=opp.owner_id, actor_id=scope.user_id, type="opportunity_assigned",
            title=f"{lead.code} was converted to {opp.code}", body=opp.name, link=f"/opportunities/{opp.id}",
            entity_type="opportunity", entity_id=opp.id,
        )
    return await _read(db, scope, lead)


@router.delete("/{lead_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_can_delete)
async def delete_lead(lead_id: UUID, scope: Scope = Depends(get_scope), db: AsyncSession = Depends(get_db)) -> None:
    """Only for open leads created by mistake: refused once anything else refers to it."""
    lead = await svc.get_scoped(db, scope, lead_id)
    if lead.status != LeadStatus.OPEN.value:
        raise unprocessable("Converted and disqualified leads are kept for history and cannot be deleted.", "LEAD_CLOSED")
    for column in (Activity.lead_id, Task.lead_id):
        if await db.scalar(select(exists().where(column == lead.id))):
            raise HTTPException(status.HTTP_409_CONFLICT, {"code": "LEAD_IN_USE", "message": "This lead has related records and cannot be deleted."})
    await _audit(db, scope, lead, "delete", code=lead.code, name=lead.name)
    await attachment_svc.delete_for_entity(db, "lead", lead.id)
    await ownership.delete_history(db, OwnedEntity.LEAD, lead.id)
    account_id = lead.account_id
    await db.delete(lead)
    await db.flush()
    await account_svc.recalc_lifecycle(db, account_id)
