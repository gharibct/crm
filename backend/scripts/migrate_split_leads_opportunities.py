"""Split the unified Sales Initiative into Leads and Opportunities (decision 2026-11-27), step 2 of 3: the data.

    python -m scripts.migrate_split_leads_opportunities [--commit] [--ledger PATH]

Step 1 (Postgres) is db/add_split_leads_opportunities.sql; on SQLite this script creates the new tables and columns
itself. Step 3, after checking the result, is db/drop_sales_initiatives.sql.

What it does, in one transaction (a dry run rolls everything back and only prints the report):
- Prospect / Lead rows -> `leads` with the SAME ids (disposed rows become Disqualified), with their classifications,
  contacts + roles and stage history (leads have no line items: theirs are dropped and counted). Opportunity rows ->
  `opportunities` with the same ids and children (contributors included). Ids are kept so orders, activities, tasks,
  attachments and audit rows re-point by id.
- Opportunity line items (decision 2026-11-27): the header SBU moves to every line (Services, offering = the header
  Service Offering, else "Unassigned"); an opportunity without lines gets one line worth its estimated value. The
  header SBU / Practice / Offering rows are not copied to the opportunity.
- An opportunity whose history starts in Prospect / Lead (it was promoted in place) gets a Converted lead rebuilt
  from that part of its history, linked both ways, so lead conversion figures stay right.
- New LD- / OP- codes in creation order per year; the old SI code is kept as legacy_code; id_sequences advanced.
- customer_orders / activities / tasks get opportunity_id / lead_id (and context_type); attachments, audit rows and
  notifications are re-pointed from "initiative" to "lead" / "opportunity"; Prospect sub-stages become Lead ones.
- --ledger: the Salesforce import ledger CSV; its "initiative" rows are renamed to "lead" / "opportunity".
Idempotent: rows already in the new tables are skipped, so a re-run changes nothing."""

import argparse
import asyncio
import csv
import shutil
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from uuid import UUID, uuid4

from sqlalchemy import Boolean, Column, Date, DateTime, Integer, MetaData, Numeric, String, Table, Uuid, func, inspect, select, text, update

# Importing the router registers every model in Base.metadata (needed to create the new tables on SQLite).
from app.api.v1.router import api_router  # noqa: F401
from app.core.config import settings
from app.core.db import Base, engine
from app.models.config import Currency
from app.models.engagement import Activity, Task
from app.models.sales_structure import Classification, ClassificationValue
from app.models.lead import Lead, LeadClassificationValue, LeadContact, LeadContactRole, LeadHistory
from app.models.opportunity import (
    Opportunity,
    OpportunityClassificationValue,
    OpportunityContact,
    OpportunityContactRole,
    OpportunityContributor,
    OpportunityHistory,
    OpportunityLineItem,
    OpportunityRevenueTerm,
)
from app.models.order import CustomerOrder
from app.models.sequences import IdSequence
from app.services.usd import at_rate

_old = MetaData()
_money = Numeric(18, 2, asdecimal=False)
_ts = DateTime(timezone=True)
SI = Table(
    "sales_initiatives", _old,
    *[Column(n, Uuid) for n in ("id", "account_id", "sub_stage_id", "owner_id", "sales_team_id", "geography_id", "region_id",
                                "lead_type_id", "lead_source_id", "business_category_id", "loss_reason_id", "hold_reason_id",
                                "origin_initiative_id", "created_by", "updated_by")],
    *[Column(n, String) for n in ("code", "name", "main_status", "currency", "probability_justification", "next_step",
                                  "description", "bant_budget", "bant_authority", "bant_need", "bant_timeline",
                                  "qualification_remarks", "closure_remarks", "hold_remarks", "disposition",
                                  "disposition_remarks", "origin_type")],
    *[Column(n, Date) for n in ("stage_effective_date", "expected_close_date", "actual_close_date", "next_follow_up_date",
                                "hold_resume_date", "disposition_date")],
    Column("provisional_value", _money), Column("estimated_value", _money), Column("probability", Integer),
    Column("probability_overridden", Boolean), Column("on_hold", Boolean),
    Column("origin_at", _ts), Column("created_at", _ts), Column("updated_at", _ts),
)
ICV = Table("initiative_classification_values", _old, Column("id", Uuid), Column("initiative_id", Uuid),
            Column("classification_id", Uuid), Column("value_id", Uuid))
ICON = Table("initiative_contributors", _old, Column("id", Uuid), Column("initiative_id", Uuid), Column("user_id", Uuid),
             Column("role_id", Uuid))
IC = Table("initiative_contacts", _old, Column("id", Uuid), Column("initiative_id", Uuid), Column("contact_id", Uuid))
ICR = Table("initiative_contact_roles", _old, Column("id", Uuid), Column("initiative_contact_id", Uuid), Column("role_id", Uuid))
ILI = Table("initiative_line_items", _old, Column("id", Uuid), Column("initiative_id", Uuid), Column("line_number", Integer),
            Column("category_id", Uuid), Column("description", String), Column("quantity", _money), Column("unit_price", _money),
            Column("line_value", _money), Column("revenue_stream_id", Uuid), Column("arr", _money), Column("remarks", String))
IH = Table("initiative_history", _old, Column("id", Uuid), Column("initiative_id", Uuid), Column("from_main_status", String),
           Column("from_sub_stage_id", Uuid), Column("to_main_status", String), Column("to_sub_stage_id", Uuid),
           Column("effective_date", Date), Column("probability", Integer), Column("is_backward", Boolean),
           Column("remarks", String), Column("changed_by", Uuid), Column("recorded_at", _ts))
SUB = Table("sub_stages", _old, Column("id", Uuid), Column("main_status", String))

LEAD_STATUSES = {"Prospect", "Lead"}
NEW_TABLES = [m.__table__ for m in (Lead, LeadClassificationValue, LeadContact, LeadContactRole, LeadHistory,
                                    Opportunity, OpportunityClassificationValue, OpportunityContributor, OpportunityContact,
                                    OpportunityContactRole, OpportunityLineItem, OpportunityRevenueTerm, OpportunityHistory)]
# Header classifications that are not copied to opportunities: SBU and Offering move to the lines, Practice is retired.
NOT_ON_OPPORTUNITY_HEADER = {"SBU", "OFFERING", "PRODUCT", "PRACTICE"}
UNASSIGNED = "Unassigned"


async def ensure_value(conn, cls_code: str, name: str) -> UUID | None:
    """The id of a classification value by name, created (active) when missing. None when the classification is."""
    cls_id = await conn.scalar(select(Classification.id).where(Classification.code == cls_code))
    if cls_id is None:
        return None
    value_id = await conn.scalar(select(ClassificationValue.id).where(
        ClassificationValue.classification_id == cls_id, ClassificationValue.name == name))
    if value_id is None:
        value_id = uuid4()
        order = await conn.scalar(select(func.coalesce(func.max(ClassificationValue.sort_order), 0))
                                  .where(ClassificationValue.classification_id == cls_id))
        await conn.execute(ClassificationValue.__table__.insert(), [{
            "id": value_id, "classification_id": cls_id, "code": name.upper()[:30], "name": name, "description": None,
            "sort_order": order + 1, "is_active": True,
        }])
    return value_id
_SHARED = ("name", "account_id", "sub_stage_id", "stage_effective_date", "owner_id", "geography_id",
           "region_id", "lead_type_id", "lead_source_id", "business_category_id", "currency", "provisional_value",
           "next_step", "next_follow_up_date", "description", "bant_budget", "bant_authority", "bant_need", "bant_timeline",
           "qualification_remarks", "created_by", "updated_by", "created_at", "updated_at")


def _year(row) -> str:
    return str(row["created_at"].year)


def _codes(rows: list, prefix: str) -> tuple[dict[UUID, str], dict[str, int]]:
    """Deterministic codes: per creation year, in (created_at, old code) order."""
    by_year: dict[str, list] = defaultdict(list)
    for r in rows:
        by_year[_year(r)].append(r)
    codes, last = {}, {}
    for year, items in by_year.items():
        items.sort(key=lambda r: (r["created_at"], r["code"]))
        for n, r in enumerate(items, start=1):
            codes[r["id"]] = f"{prefix}-{year}-{n:04d}"
        last[year] = len(items)
    return codes, last


async def _ensure_schema(conn) -> None:
    def check(sync_conn):
        insp = inspect(sync_conn)
        return set(insp.get_table_names()), {t: {c["name"] for c in insp.get_columns(t)} for t in ("activities", "tasks", "customer_orders")}

    tables, cols = await conn.run_sync(check)
    if "sales_initiatives" not in tables:
        raise SystemExit("No sales_initiatives table: nothing to migrate (fresh schema or already dropped).")
    missing_cols = [(t, c) for t, c in (("activities", "lead_id"), ("activities", "opportunity_id"), ("tasks", "lead_id"),
                                         ("tasks", "opportunity_id"), ("customer_orders", "opportunity_id")) if c not in cols[t]]
    if settings.database_url.startswith("sqlite"):
        await conn.run_sync(lambda c: Base.metadata.create_all(c, tables=NEW_TABLES))
        for table, column in missing_cols:  # SQLite: plain columns (FKs aren't enforced on added columns anyway)
            await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} CHAR(32)"))
    elif missing_cols or not {"leads", "opportunities"} <= tables:
        raise SystemExit("Run db/add_split_leads_opportunities.sql on this database first (step 1).")


async def migrate(commit: bool, ledger: Path | None) -> Counter:
    report: Counter = Counter()
    async with engine.connect() as conn:
        trans = await conn.begin()
        await _ensure_schema(conn)
        stage_status = {r.id: r.main_status for r in (await conn.execute(select(SUB))).all()}
        # The old records hold no rate or USD (decision 2026-12-08): today's rate.
        rates = {code: float(rate) for code, rate in (await conn.execute(select(Currency.code, Currency.rate_to_usd))).all()}
        si_rows = [dict(r._mapping) for r in (await conn.execute(select(SI))).all()]
        done_leads = set((await conn.execute(select(Lead.id))).scalars())
        done_opps = set((await conn.execute(select(Opportunity.id))).scalars())
        history: dict[UUID, list] = defaultdict(list)
        for r in (await conn.execute(select(IH).order_by(IH.c.recorded_at, IH.c.effective_date))).all():
            history[r.initiative_id].append(dict(r._mapping))

        leads = [r for r in si_rows if r["main_status"] in LEAD_STATUSES]
        opps = [r for r in si_rows if r["main_status"] == "Opportunity"]
        report["source: Prospect / Lead"], report["source: Opportunity"] = len(leads), len(opps)
        # Opportunities promoted in place from a lead: rebuild that lead (Converted) from the pre-Opportunity history.
        rebuilt = []
        for o in opps:
            pre = [h for h in history[o["id"]] if h["to_main_status"] in LEAD_STATUSES]
            if pre:
                rebuilt.append((o, pre))
        lead_codes, lead_last = _codes(leads + [
            {"id": ("rebuilt", o["id"]), "created_at": o["created_at"], "code": o["code"]} for o, _ in rebuilt
        ], "LD")
        opp_codes, opp_last = _codes(opps, "OP")
        rebuilt_ids = {o["id"]: uuid4() for o, _ in rebuilt}
        lead_ids = {r["id"] for r in leads}
        opp_ids = {r["id"] for r in opps}

        # Leads.
        lead_rows, lead_hist = [], []
        for r in leads:
            if r["id"] in done_leads:
                report["leads already migrated (skipped)"] += 1
                continue
            lead_rows.append({
                "id": r["id"], "code": lead_codes[r["id"]], "legacy_code": r["code"], **{k: r[k] for k in _SHARED},
                "indicative_value": r["estimated_value"] or 0,
                "status": "disqualified" if r["disposition"] else "open", "disposition": r["disposition"],
                "disposition_remarks": r["disposition_remarks"], "disposition_date": r["disposition_date"],
                "converted_opportunity_id": None, "converted_at": None,
            })
            for h in history[r["id"]]:
                if stage_status.get(h["to_sub_stage_id"]) in LEAD_STATUSES:
                    lead_hist.append(_lead_history(h, r["id"]))
                else:
                    report["lead history rows in an Opportunity stage (dropped)"] += 1
        for o, pre in rebuilt:
            new_id = rebuilt_ids[o["id"]]
            if o["id"] in done_opps:
                continue
            last = pre[-1]
            first_opp = next((h for h in history[o["id"]] if h["to_main_status"] == "Opportunity"), None)
            lead_rows.append({
                "id": new_id, "code": lead_codes[("rebuilt", o["id"])], "legacy_code": o["code"],
                **{k: o[k] for k in _SHARED}, "sub_stage_id": last["to_sub_stage_id"],
                "stage_effective_date": last["effective_date"], "indicative_value": o["estimated_value"] or 0,
                "status": "converted", "disposition": None, "disposition_remarks": None, "disposition_date": None,
                "converted_opportunity_id": o["id"], "converted_at": first_opp["recorded_at"] if first_opp else o["created_at"],
            })
            lead_hist += [_lead_history(h, new_id) for h in pre]
            report["converted leads rebuilt from history"] += 1
        for row in lead_rows:
            row["exchange_rate"] = 1.0 if row["currency"] == "USD" else rates.get(row["currency"], 1.0)
            row["indicative_value_usd"] = at_rate(row["indicative_value"], row["exchange_rate"])
        if lead_rows:
            await conn.execute(Lead.__table__.insert(), lead_rows)
        if lead_hist:
            await conn.execute(LeadHistory.__table__.insert(), lead_hist)
        report["leads inserted"], report["lead history rows inserted"] = len(lead_rows), len(lead_hist)

        # Opportunities (origins first so the self-reference resolves on Postgres).
        opp_rows, opp_hist = [], []
        for o in sorted(opps, key=lambda r: (r["origin_initiative_id"] is not None, r["created_at"])):
            if o["id"] in done_opps:
                report["opportunities already migrated (skipped)"] += 1
                continue
            origin = o["origin_initiative_id"] if o["origin_initiative_id"] in opp_ids else None
            if o["origin_initiative_id"] and origin is None:
                report["opportunity origins that were leads (link dropped)"] += 1
            opp_rows.append({
                "id": o["id"], "code": opp_codes[o["id"]], "legacy_code": o["code"], **{k: o[k] for k in _SHARED},
                "lead_id": rebuilt_ids.get(o["id"]), "estimated_value": o["estimated_value"], "probability": o["probability"],
                "probability_overridden": o["probability_overridden"], "probability_justification": o["probability_justification"],
                "expected_close_date": o["expected_close_date"], "actual_close_date": o["actual_close_date"],
                "loss_reason_id": o["loss_reason_id"], "closure_remarks": o["closure_remarks"], "on_hold": o["on_hold"],
                "hold_reason_id": o["hold_reason_id"], "hold_remarks": o["hold_remarks"], "hold_resume_date": o["hold_resume_date"],
                "origin_opportunity_id": origin, "origin_type": o["origin_type"] if origin else None,
                "origin_at": o["origin_at"] if origin else None,
            })
            opp_hist += [{
                "id": h["id"], "opportunity_id": o["id"],
                "from_sub_stage_id": h["from_sub_stage_id"] if h["from_main_status"] == "Opportunity" else None,
                "to_sub_stage_id": h["to_sub_stage_id"], "effective_date": h["effective_date"], "probability": h["probability"],
                "is_backward": h["is_backward"], "remarks": h["remarks"], "changed_by": h["changed_by"], "recorded_at": h["recorded_at"],
            } for h in history[o["id"]] if h["to_main_status"] == "Opportunity"]
        for row in opp_rows:
            row["exchange_rate"] = 1.0 if row["currency"] == "USD" else rates.get(row["currency"], 1.0)
            row["estimated_value_usd"] = at_rate(row["estimated_value"] or 0, row["exchange_rate"])
        if opp_rows:
            await conn.execute(Opportunity.__table__.insert(), opp_rows)
        if opp_hist:
            await conn.execute(OpportunityHistory.__table__.insert(), opp_hist)
        report["opportunities inserted"], report["opportunity history rows inserted"] = len(opp_rows), len(opp_hist)

        new_leads = {r["id"] for r in lead_rows}
        new_opps = {r["id"] for r in opp_rows}
        # The rebuilt lead keeps the opportunity's classifications (SBU is mandatory on a lead too).
        rebuilt_of = {o_id: lead_id for o_id, lead_id in rebuilt_ids.items() if lead_id in new_leads}

        # Classifications: leads keep all of theirs; an opportunity keeps its header ones (Vertical, ...) while its
        # SBU and Service Offering go onto its lines below.
        cls_codes = dict((await conn.execute(select(Classification.id, Classification.code))).tuples().all())
        header_sbu: dict[UUID, UUID] = {}
        header_offering: dict[UUID, UUID] = {}
        lead_part, opp_part = [], []
        for r in (await conn.execute(select(ICV))).all():
            row = {k: v for k, v in r._mapping.items() if k != "initiative_id"}
            code = cls_codes.get(r.classification_id)
            if r.initiative_id in new_leads:
                lead_part.append({**row, "lead_id": r.initiative_id})
            elif r.initiative_id in new_opps:
                if code == "SBU":
                    header_sbu[r.initiative_id] = r.value_id
                elif code == "OFFERING":
                    header_offering[r.initiative_id] = r.value_id
                if code not in NOT_ON_OPPORTUNITY_HEADER:
                    opp_part.append({**row, "opportunity_id": r.initiative_id})
                if r.initiative_id in rebuilt_of:
                    lead_part.append({**row, "id": uuid4(), "lead_id": rebuilt_of[r.initiative_id]})
        if lead_part:
            await conn.execute(LeadClassificationValue.__table__.insert(), lead_part)
        if opp_part:
            await conn.execute(OpportunityClassificationValue.__table__.insert(), opp_part)
        report["classification rows -> leads"], report["classification rows -> opportunities"] = len(lead_part), len(opp_part)

        # Line items: opportunity-only, carrying the header SBU and offering.
        unassigned = await ensure_value(conn, "OFFERING", UNASSIGNED) if new_opps else None
        sbu_unassigned: UUID | None = None
        opp_lines, with_lines = [], set()
        for r in (await conn.execute(select(ILI))).all():
            if r.initiative_id in new_leads:
                report["line items on leads (dropped: leads have none)"] += 1
                continue
            if r.initiative_id not in new_opps:
                continue
            sbu = header_sbu.get(r.initiative_id)
            if sbu is None:
                sbu_unassigned = sbu_unassigned or await ensure_value(conn, "SBU", UNASSIGNED)
                sbu = sbu_unassigned
                report["line items without a header SBU (SBU Unassigned)"] += 1
            with_lines.add(r.initiative_id)
            opp_lines.append({
                "id": r.id, "opportunity_id": r.initiative_id, "line_number": r.line_number, "sbu_value_id": sbu,
                "item_type": "Services", "offering_value_id": header_offering.get(r.initiative_id, unassigned),
                "product_value_id": None, "description": r.description, "quantity": r.quantity, "unit_price": r.unit_price,
                "line_value": r.line_value, "revenue_stream_id": r.revenue_stream_id, "arr": r.arr, "remarks": r.remarks,
            })
        report["line item rows -> opportunities"] = len(opp_lines)
        for o in opp_rows:
            if o["id"] in with_lines:
                continue
            sbu = header_sbu.get(o["id"])
            if sbu is None:
                sbu_unassigned = sbu_unassigned or await ensure_value(conn, "SBU", UNASSIGNED)
                sbu = sbu_unassigned
            opp_lines.append({
                "id": uuid4(), "opportunity_id": o["id"], "line_number": 1, "sbu_value_id": sbu, "item_type": "Services",
                "offering_value_id": header_offering.get(o["id"], unassigned), "product_value_id": None,
                "description": o["name"], "quantity": None, "unit_price": None, "line_value": o["estimated_value"] or 0,
                "revenue_stream_id": None, "arr": None, "remarks": None,
            })
            report["opportunities given one line (they had none)"] += 1
        opp_rates = dict((await conn.execute(select(Opportunity.id, Opportunity.exchange_rate))).all())
        for row in opp_lines:
            row["line_value_usd"] = at_rate(row["line_value"] or 0, float(opp_rates.get(row["opportunity_id"], 1)))
        for start in range(0, len(opp_lines), 2000):
            await conn.execute(OpportunityLineItem.__table__.insert(), opp_lines[start:start + 2000])

        contributors = [{"id": r.id, "opportunity_id": r.initiative_id, "user_id": r.user_id, "role_id": r.role_id}
                        for r in (await conn.execute(select(ICON))).all() if r.initiative_id in new_opps]
        dropped = sum(1 for r in (await conn.execute(select(ICON))).all() if r.initiative_id in new_leads)
        if contributors:
            await conn.execute(OpportunityContributor.__table__.insert(), contributors)
        report["contributors -> opportunities"], report["contributors on leads (dropped: leads have none)"] = len(contributors), dropped

        links = {r.id: r for r in (await conn.execute(select(IC))).all()}
        lead_links = [{"id": r.id, "lead_id": r.initiative_id, "contact_id": r.contact_id} for r in links.values() if r.initiative_id in new_leads]
        opp_links = [{"id": r.id, "opportunity_id": r.initiative_id, "contact_id": r.contact_id} for r in links.values() if r.initiative_id in new_opps]
        if lead_links:
            await conn.execute(LeadContact.__table__.insert(), lead_links)
        if opp_links:
            await conn.execute(OpportunityContact.__table__.insert(), opp_links)
        lead_roles, opp_roles = [], []
        for r in (await conn.execute(select(ICR))).all():
            link = links.get(r.initiative_contact_id)
            if link is not None and link.initiative_id in new_leads:
                lead_roles.append({"id": r.id, "lead_contact_id": r.initiative_contact_id, "role_id": r.role_id})
            elif link is not None and link.initiative_id in new_opps:
                opp_roles.append({"id": r.id, "opportunity_contact_id": r.initiative_contact_id, "role_id": r.role_id})
        if lead_roles:
            await conn.execute(LeadContactRole.__table__.insert(), lead_roles)
        if opp_roles:
            await conn.execute(OpportunityContactRole.__table__.insert(), opp_roles)
        report["contact links -> leads"], report["contact links -> opportunities"] = len(lead_links), len(opp_links)

        # References by id.
        ai, ti, oi = (text(f"SELECT id, initiative_id FROM {t} WHERE initiative_id IS NOT NULL") for t in ("activities", "tasks", "customer_orders"))
        for label, stmt, model in (("activities", ai, Activity), ("tasks", ti, Task), ("orders", oi, CustomerOrder)):
            for row in (await conn.execute(stmt)).all():
                ref = UUID(str(row[1]))
                values: dict = {}
                if ref in lead_ids and model is not CustomerOrder:
                    values = {"lead_id": ref}
                elif ref in opp_ids:
                    values = {"opportunity_id": ref}
                if model is Activity and values:
                    values["context_type"] = "lead" if "lead_id" in values else "opportunity"
                if values:
                    await conn.execute(update(model).where(model.id == UUID(str(row[0]))).values(**values))
                    report[f"{label} re-pointed"] += 1
                else:
                    report[f"{label} pointing at nothing migrated"] += 1
        for table, link_col in (("attachments", None), ("user_activity_log", None), ("notifications", "link")):
            for kind, ids in (("lead", lead_ids), ("opportunity", opp_ids)):
                rows = (await conn.execute(text(f"SELECT id, entity_id FROM {table} WHERE entity_type = 'initiative'"))).all()
                hits = [r[0] for r in rows if r[1] is not None and UUID(str(r[1])) in ids]
                for rid in hits:
                    params = {"kind": kind, "rid": rid}
                    sets = "entity_type = :kind"
                    if table == "user_activity_log":
                        sets += ", action = REPLACE(action, 'initiative.', :prefix)"
                        params["prefix"] = f"{kind}."
                    if link_col:
                        sets += ", link = REPLACE(link, '/initiatives/', :path)"
                        params["path"] = "/leads/" if kind == "lead" else "/opportunities/"
                    await conn.execute(text(f"UPDATE {table} SET {sets} WHERE id = :rid"), params)
                report[f"{table} re-pointed to {kind}"] += len(hits)

        report["Prospect sub-stages -> Lead"] = (await conn.execute(
            text("UPDATE sub_stages SET main_status = 'Lead' WHERE main_status = 'Prospect'"))).rowcount
        for entity, last in (("LEAD", lead_last), ("OPPORTUNITY", opp_last)):
            for year, number in last.items():
                seq = (await conn.execute(select(IdSequence.__table__).where(
                    IdSequence.entity_code == entity, IdSequence.period_key == year))).first()
                if seq is None:
                    await conn.execute(IdSequence.__table__.insert().values(id=uuid4(), entity_code=entity, period_key=year, last_number=number))
                elif seq.last_number < number:
                    await conn.execute(update(IdSequence).where(IdSequence.id == seq.id).values(last_number=number))

        # Verification: every source row lands in exactly one target.
        n_leads = (await conn.execute(select(Lead.id))).scalars().all()
        n_opps = (await conn.execute(select(Opportunity.id))).scalars().all()
        assert lead_ids <= set(n_leads) and opp_ids <= set(n_opps), "a source row is missing from the new tables"
        assert not (set(n_leads) & set(n_opps)), "an id is in both tables"
        report["total leads now"], report["total opportunities now"] = len(n_leads), len(n_opps)
        if commit:
            await trans.commit()
        else:
            await trans.rollback()

    if ledger and commit:
        report.update(_rename_ledger(ledger, lead_ids | set(rebuilt_ids.values()), opp_ids))
    return report


def _lead_history(h: dict, lead_id: UUID) -> dict:
    return {"id": h["id"] if h.get("initiative_id") == lead_id else uuid4(), "lead_id": lead_id,
            "from_sub_stage_id": h["from_sub_stage_id"] if h["from_main_status"] in LEAD_STATUSES else None,
            "to_sub_stage_id": h["to_sub_stage_id"], "effective_date": h["effective_date"], "is_backward": h["is_backward"],
            "remarks": h["remarks"], "changed_by": h["changed_by"], "recorded_at": h["recorded_at"]}


def _rename_ledger(path: Path, lead_ids: set[UUID], opp_ids: set[UUID]) -> Counter:
    """The import ledger maps Salesforce ids to CRM ids by entity; initiative rows become lead / opportunity."""
    out: Counter = Counter()
    rows = list(csv.DictReader(open(path, newline="", encoding="utf-8")))
    shutil.copy(path, f"{path}.bak-before-split-{datetime.now():%Y%m%d%H%M%S}")
    for row in rows:
        if row["entity"] == "initiative":
            crm = UUID(row["crm_id"])
            row["entity"] = "lead" if crm in lead_ids else "opportunity" if crm in opp_ids else "initiative"
            out[f"ledger initiative -> {row['entity']}"] += 1
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["entity", "sf_id", "crm_id"])
        w.writeheader()
        w.writerows(rows)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--commit", action="store_true", help="write the changes (default: dry run, rolled back)")
    parser.add_argument("--ledger", type=Path, help="Salesforce import_ledger.csv to update (only with --commit)")
    args = parser.parse_args()
    report = asyncio.run(migrate(args.commit, args.ledger))
    for key in sorted(report):
        print(f"{report[key]:>8,}  {key}")
    print("COMMITTED" if args.commit else "DRY RUN: nothing written (use --commit)")


if __name__ == "__main__":
    main()
