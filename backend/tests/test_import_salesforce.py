"""The Salesforce migration script: mapping rules, idempotence and the dry run (scripts/import_salesforce.py)."""

import csv
from pathlib import Path

from sqlalchemy import func, select

from app.core.db import AsyncSessionLocal
from app.models.accounts import Account, Contact
from app.models.config import LookupValue, SubStage
from app.models.lead import Lead
from app.models.opportunity import Opportunity, OpportunityHistory, OpportunityLineItem, OpportunityRevenueTerm
from app.models.sales_structure import ClassificationValue
from app.models.order import CustomerOrder
from app.models.users import User
from scripts.import_salesforce import Options, extract_leads, pick_department, run_import, website_spam_reason


def _write(path: Path, header: list[str], rows: list[dict]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, header)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in header})


ACC = ["Id", "IsDeleted", "MasterRecordId", "Name", "ParentId", "Industry", "CurrencyIsoCode", "OwnerId", "CreatedById", "CreatedDate"]
CON = ["Id", "IsDeleted", "MasterRecordId", "AccountId", "FirstName", "LastName", "Email", "Department", "OwnerId", "CreatedById", "CreatedDate"]
OPP = ["Id", "IsDeleted", "AccountId", "Name", "StageName", "Amount", "CloseDate", "CurrencyIsoCode", "OwnerId", "CreatedById",
       "CreatedDate", "LastStageChangeDate", "ON_HOLD__c", "Lost__c", "SRSBU__c", "Type", "Description", "Last_StageName__c",
       "Lost_Reason__c", "Hold_Lost_Reason__c", "Lost_Description__c", "Hold_Reason__c", "Hold_Description__c",
       "Hold_Lost_Description__c", "LOST_TO_COMPETITOR__c"]
OLI = ["Id", "IsDeleted", "Name", "CreatedDate", "Opportunity_ID__c", "Product__c", "Competency__c", "Pillar__c",
       "Revenue_Stream__c", "Total_Value__c", "ARR_Annual_Recurring_Revenue__c"]
RT = ["Id", "IsDeleted", "Opportunity_line_item_id__c", "Revenue_Date__c", "Milestone_Amount__c", "Milestone__c",
      "Revenue_Term__c", "Recognized_Amount__c", "srNo__c", "Milestone_Description__c", "Change_Reason__c"]
LEAD = ["Id", "IsDeleted", "MasterRecordId", "Company", "FirstName", "LastName", "Status", "IsConverted", "CreatedDate", "CurrencyIsoCode",
        "OwnerId", "CreatedById", "Business_Unit__c", "LeadSource", "Lead_Type__c"]


def _opts(tmp_path: Path, commit: bool) -> Options:
    return Options(tmp_path / "sf", tmp_path / "ext", tmp_path / "users.csv", tmp_path / "work", "admin@example.com", None, commit)


def _fixture(tmp_path: Path) -> None:
    sf = tmp_path / "sf"
    sf.mkdir()
    _write(sf / "Account.csv", ACC, [
        {"Id": "A1", "Name": "Acme Ltd", "Industry": "Banking", "CurrencyIsoCode": "USD", "OwnerId": "U1", "CreatedById": "U1", "CreatedDate": "2020-01-01 00:00:00"},
        {"Id": "A2", "Name": "Beta Corp", "ParentId": "A1", "CurrencyIsoCode": "USD", "OwnerId": "U2", "CreatedById": "U2", "CreatedDate": "2021-01-01 00:00:00"},
        {"Id": "A3", "Name": "Gone Inc", "IsDeleted": "1"},
        {"Id": "A4", "Name": "Euro Co", "CurrencyIsoCode": "EUR", "OwnerId": "U1"},
    ])
    _write(sf / "Contact.csv", CON, [
        {"Id": "C1", "AccountId": "A1", "FirstName": "Ann", "LastName": "Lee", "Email": "ann@acme.example", "Department": "Information Technology", "OwnerId": "U1"},
        {"Id": "C2", "AccountId": "A1", "FirstName": "", "LastName": "Dup", "Email": "ANN@acme.example", "Department": "Nursing", "OwnerId": "U1"},
        {"Id": "C3", "AccountId": "NOPE", "FirstName": "No", "LastName": "Account"},
    ])
    _write(sf / "Opportunity.csv", OPP, [
        {"Id": "O1", "AccountId": "A1", "Name": "Won deal", "StageName": "Closed Won", "Amount": "1000", "CloseDate": "2024-03-01 00:00:00", "CurrencyIsoCode": "USD", "OwnerId": "U1", "CreatedById": "U1", "CreatedDate": "2023-01-01 00:00:00", "SRSBU__c": "101-IND"},
        {"Id": "O2", "AccountId": "A1", "Name": "Ext deal", "StageName": "Contract Extension", "Amount": "500", "CloseDate": "2202-01-01 00:00:00", "CurrencyIsoCode": "USD", "OwnerId": "U1", "CreatedById": "U1", "CreatedDate": "2023-01-01 00:00:00", "LastStageChangeDate": "2024-05-05 10:00:00"},
        {"Id": "O3", "AccountId": "A2", "Name": "Open deal", "StageName": "Proposal Submission", "Amount": "", "CloseDate": "2027-01-01 00:00:00", "CurrencyIsoCode": "USD", "OwnerId": "U2", "CreatedById": "U2", "CreatedDate": "2025-01-01 00:00:00", "Type": "New Customer"},
        {"Id": "O4", "AccountId": "A2", "Name": "Held", "StageName": "Hold", "Amount": "5", "CurrencyIsoCode": "USD",
         "Last_StageName__c": "Client Meeting", "Hold_Lost_Reason__c": "Slow Decision", "Hold_Lost_Description__c": "Budget next year"},
        {"Id": "O5", "AccountId": "A2", "Name": "Lost", "StageName": "Closed Lost", "Amount": "5", "CurrencyIsoCode": "USD",
         "CreatedDate": "2025-01-01 00:00:00", "CloseDate": "2025-06-01 00:00:00", "Last_StageName__c": "Proposal Submission",
         "Hold_Lost_Reason__c": "Eligbility Criterial Not Met", "Lost_Description__c": "Went with the incumbent",
         "LOST_TO_COMPETITOR__c": "A1"},
        {"Id": "O6", "AccountId": "A2", "Name": "Flagged", "StageName": "Proposal Preparation", "ON_HOLD__c": "1", "CurrencyIsoCode": "USD"},
        {"Id": "O7", "AccountId": "ZZ", "Name": "Orphan", "StageName": "Closed Won", "CurrencyIsoCode": "USD"},
    ])
    # O1 (won, Amount 1000): a product line and a services line that also names a product (900 in all).
    # O3 (open, no Amount): one managed-services line with only a Pillar.
    _write(sf / "Opportunity_Line_Item__c.csv", OLI, [
        {"Id": "OL1", "Name": "OL0001", "CreatedDate": "2023-01-01 00:00:00", "Opportunity_ID__c": "O1", "Product__c": "IBM Maximo",
         "Competency__c": "Asset Management", "Revenue_Stream__c": "PRODUCT LICENSE", "Total_Value__c": "600"},
        {"Id": "OL2", "Name": "OL0002", "CreatedDate": "2023-01-02 00:00:00", "Opportunity_ID__c": "O1", "Product__c": ".Net",
         "Competency__c": "Digital Applications", "Revenue_Stream__c": "PROFESSIONAL SERVICES", "Total_Value__c": "300"},
        {"Id": "OL3", "Name": "OL0003", "Opportunity_ID__c": "O3", "Product__c": "None", "Pillar__c": "Cloud & Data",
         "Revenue_Stream__c": "MANAGED SERVICES", "Total_Value__c": "2500", "ARR_Annual_Recurring_Revenue__c": "2500"},
        {"Id": "OL4", "Opportunity_ID__c": "O1", "IsDeleted": "1", "Total_Value__c": "99"},
    ])
    _write(sf / "Revenue_Term__c.csv", RT, [
        {"Id": "R1", "Opportunity_line_item_id__c": "OL1", "Revenue_Date__c": "2024-01-15 00:00:00", "Milestone_Amount__c": "600",
         "Milestone__c": "Go-live", "Revenue_Term__c": "30+Days", "Recognized_Amount__c": "600", "srNo__c": "1"},
        {"Id": "R2", "Opportunity_line_item_id__c": "OL3", "Revenue_Date__c": "2209-01-01 00:00:00", "Milestone_Amount__c": "1"},
        {"Id": "R3", "Opportunity_line_item_id__c": "OL3", "Revenue_Date__c": "2027-02-01 00:00:00", "Milestone_Amount__c": "2500",
         "Revenue_Term__c": "90 Days", "Milestone_Description__c": "Year 1"},
    ])
    _write(sf / "Lead.csv", LEAD, [
        {"Id": "L1", "Company": "Acme Limited", "Status": "Initial Contact", "CreatedDate": "2025-02-01 00:00:00", "CurrencyIsoCode": "USD", "OwnerId": "U1", "CreatedById": "U1", "Business_Unit__c": "TIBCO", "LeadSource": "Zoom Info", "Lead_Type__c": "Green Field Lead"},
        {"Id": "L2", "Company": "Brand New Co", "Status": "Qualified", "CreatedDate": "2026-02-01 00:00:00", "CurrencyIsoCode": "USD", "OwnerId": "U2", "CreatedById": "U2"},
        {"Id": "L3", "Company": "Brand New Co", "Status": "Cold", "CreatedDate": "2026-03-01 00:00:00", "CurrencyIsoCode": "USD", "OwnerId": "U2", "CreatedById": "U2"},
        {"Id": "L4", "Company": "Old Co", "Status": "Initial Contact", "CreatedDate": "2019-02-01 00:00:00"},
        {"Id": "L5", "Company": "Converted Co", "Status": "Qualified", "IsConverted": "1", "CreatedDate": "2025-02-01 00:00:00"},
        {"Id": "L6", "Company": "Bad Status Co", "Status": "(212) 697-1000", "CreatedDate": "2025-02-01 00:00:00"},
        {"Id": "L7", "Company": "Dead Co", "Status": "Not Interested", "CreatedDate": "2025-02-01 00:00:00"},
    ])
    _write(tmp_path / "users.csv", ["SfUserId", "Name", "Email"], [{"SfUserId": "U1"}, {"SfUserId": "U2"}])


async def _counts() -> dict[str, int]:
    async with AsyncSessionLocal() as db:
        return {
            "accounts": await db.scalar(select(func.count()).select_from(Account)),
            "contacts": await db.scalar(select(func.count()).select_from(Contact)),
            "leads": await db.scalar(select(func.count()).select_from(Lead)),
            "opportunities": await db.scalar(select(func.count()).select_from(Opportunity)),
            "orders": await db.scalar(select(func.count()).select_from(CustomerOrder)),
        }


async def test_extract_leads_keeps_only_active_2025_26(tmp_path):
    _fixture(tmp_path)
    c = extract_leads(tmp_path / "sf", tmp_path / "ext")
    assert c["active, written"] == 3 and c["needs review"] == 1 and c["converted (excluded)"] == 1
    assert c["inactive status (excluded)"] == 1 and c["outside 2025-26"] == 1


async def test_dry_run_changes_nothing(tmp_path):
    _fixture(tmp_path)
    extract_leads(tmp_path / "sf", tmp_path / "ext")
    before = await _counts()
    async with AsyncSessionLocal() as db:
        report = await run_import(db, _opts(tmp_path, commit=False))
    assert await _counts() == before
    assert report.created["accounts"] == 2 and not (tmp_path / "work" / "import_ledger.csv").exists()


async def test_import_and_rerun(tmp_path):
    _fixture(tmp_path)
    extract_leads(tmp_path / "sf", tmp_path / "ext")
    before = await _counts()
    async with AsyncSessionLocal() as db:
        report = await run_import(db, _opts(tmp_path, commit=True))
    after = await _counts()
    # A1, A2, A4 (EUR is not configured -> rejected), so 2 accounts + 1 new from "Brand New Co"; "Acme Limited" reuses A1.
    assert report.rejected["account: currency EUR not configured"] == 1
    assert after["accounts"] - before["accounts"] == 3
    assert report.created["accounts (from lead companies)"] == 1
    assert after["contacts"] - before["contacts"] == 2 and report.rejected["contact: account not in the export"] == 1
    # won O1, O2, open O3, held O4 and O6 (flagged), lost O5; leads L1-L3
    assert after["opportunities"] - before["opportunities"] == 6 and after["leads"] - before["leads"] == 3
    assert after["orders"] - before["orders"] == 2 and report.created["draft orders"] == 2
    assert (report.created["opportunities hold"], report.created["opportunities lost"]) == (2, 1)

    async with AsyncSessionLocal() as db:
        by_name = {a.name: a for a in (await db.execute(select(Account))).scalars()}
        assert by_name["Acme Ltd"].lifecycle_status == "Customer"
        assert by_name["Beta Corp"].lifecycle_status == "Opportunity" and by_name["Beta Corp"].parent_account_id == by_name["Acme Ltd"].id
        assert by_name["Brand New Co"].lifecycle_status == "Lead" and by_name["Brand New Co"].account_status == "Approved"
        # Accounts made from lead companies are kept but hidden; Salesforce accounts stay visible.
        assert by_name["Brand New Co"].is_hidden and not by_name["Acme Ltd"].is_hidden
        ext = (await db.execute(select(Opportunity).where(Opportunity.name == "Ext deal"))).scalar_one()
        assert ext.actual_close_date is not None and ext.actual_close_date.year == 2024  # bad close date replaced
        assert ext.probability == 100
        stage = {x.id: x.name for x in (await db.execute(select(SubStage))).scalars()}
        label = {x.id: x.label for x in (await db.execute(select(LookupValue))).scalars()}
        opps = {o.name: o for o in (await db.execute(select(Opportunity))).scalars()}
        # Closed Lost: the Salesforce reason (typo fixed) joins the Loss Reason list; remarks name the competitor.
        lost = opps["Lost"]
        assert stage[lost.sub_stage_id] == "Closed Lost" and lost.probability == 0 and str(lost.actual_close_date) == "2025-06-01"
        assert label[lost.loss_reason_id] == "Eligibility Criteria Not Met"
        assert "Went with the incumbent" in lost.closure_remarks and "Acme Ltd" in lost.closure_remarks
        history = (await db.execute(select(OpportunityHistory).where(OpportunityHistory.opportunity_id == lost.id)
                                    .order_by(OpportunityHistory.effective_date))).scalars().all()
        assert [stage[h.to_sub_stage_id] for h in history] == ["Proposal Submission", "Closed Lost"]
        # Hold: back at the last open stage, on hold with the Salesforce reason; a flagged open deal is held too.
        held = opps["Held"]
        assert held.on_hold and stage[held.sub_stage_id] == "Client Meeting / Scope Discussion"
        assert label[held.hold_reason_id] == "Slow Decision" and held.hold_remarks == "Budget next year"
        flagged = opps["Flagged"]
        assert flagged.on_hold and stage[flagged.sub_stage_id] == "Proposal Preparation" and label[flagged.hold_reason_id] == "Other"
        dup = (await db.execute(select(Contact).where(Contact.last_name == "Dup"))).scalar_one()
        assert dup.email is None and "Nursing" in dup.remarks and dup.first_name == "-"
        placeholders = (await db.execute(select(User).where(User.email.like("%salesforce-import.invalid")))).scalars().all()
        assert len(placeholders) == 2 and not any(u.is_active for u in placeholders)

        # Line items (decision 2026-11-27): Type from the revenue stream, SBU from the opportunity, offering from
        # Competency / Pillar, a Services line's product kept in remarks; the placeholder line is replaced.
        names = {v.id: v.name for v in (await db.execute(select(ClassificationValue))).scalars()}
        lines = {o: sorted(((x.line_number, x.item_type, names.get(x.offering_value_id or x.product_value_id), x.line_value,
                             names[x.sbu_value_id]) for x in (await db.execute(select(OpportunityLineItem).where(
                                 OpportunityLineItem.opportunity_id == opps[o].id))).scalars()))
                 for o in ("Won deal", "Open deal", "Held")}
        assert lines["Won deal"] == [(1, "Product", "IBM Maximo", 600, "101-IND"), (2, "Services", "Digital Applications", 300, "101-IND")]
        assert lines["Open deal"] == [(1, "Services", "Cloud & Data", 2500, "Unassigned")]
        assert lines["Held"] == [(1, "Services", "Unassigned", 5, "Unassigned")]  # no Salesforce lines: placeholder stays
        services = (await db.execute(select(OpportunityLineItem).where(OpportunityLineItem.item_type == "Services",
                                                                      OpportunityLineItem.opportunity_id == opps["Won deal"].id))).scalar_one()
        assert "Product: .Net" in services.remarks and label[services.revenue_stream_id] == "Professional Services"
        # Closed keeps the Salesforce Amount; open is revalued to its lines.
        assert opps["Won deal"].estimated_value == 1000 and opps["Open deal"].estimated_value == 2500
        terms = (await db.execute(select(OpportunityRevenueTerm).order_by(OpportunityRevenueTerm.revenue_date))).scalars().all()
        assert [(str(t.revenue_date), t.amount, label.get(t.payment_term_id)) for t in terms] == [
            ("2024-01-15", 600, "30 Days"), ("2027-02-01", 2500, "90 Days")]
    assert report.rejected["revenue_term: bad revenue date '2209-01-01 00:00:00'"] == 1
    mismatch = list(csv.DictReader(open(tmp_path / "work" / "report_value_mismatch.csv", encoding="utf-8")))
    assert {(r["code"].split("-")[0], r["action"]) for r in mismatch} == {("OP", "closed: Salesforce Amount kept"),
                                                                       ("OP", "open / on hold: revalued")}

    # Re-running changes nothing; filling in real user details updates the placeholders in place.
    _write(tmp_path / "users.csv", ["SfUserId", "Name", "Email"], [
        {"SfUserId": "U1", "Name": "Una One", "Email": "una@example.com"}, {"SfUserId": "U2"}])
    async with AsyncSessionLocal() as db:
        again = await run_import(db, _opts(tmp_path, commit=True))
    assert await _counts() == after and again.created["placeholder users updated with real details"] == 1
    async with AsyncSessionLocal() as db:
        una = (await db.execute(select(User).where(User.email == "una@example.com"))).scalar_one()
        assert una.is_active and una.full_name == "Una One"
        # A real user is left alone on later runs: switched off on purpose, renamed in the CRM.
        una.is_active, una.full_name = False, "Una (CRM name)"
        await db.commit()
    async with AsyncSessionLocal() as db:
        await run_import(db, _opts(tmp_path, commit=True))
    async with AsyncSessionLocal() as db:
        una = (await db.execute(select(User).where(User.email == "una@example.com"))).scalar_one()
        assert not una.is_active and una.full_name == "Una (CRM name)"


def test_department_mapping():
    assert pick_department("Information Technology") == ("IT", False)
    assert pick_department("IT")[0] == "IT"
    assert pick_department("Procurement & Logistics")[0] == "Procurement"
    assert pick_department("Nursing") == ("Other", False)
    assert pick_department("") == ("Other", True)


def test_website_spam_rules():
    web = {"LeadSource": "Website", "Company": "Acme Limited", "Description": "We need an ERP rollout for our plants."}
    assert website_spam_reason(web) is None
    assert website_spam_reason({**web, "LeadSource": "Marketing", "Company": "google"}) is None  # only Website is screened
    assert website_spam_reason({**web, "Company": "google"}) == "google-form spam"
    assert website_spam_reason({**web, "Company": "JsplsZmuHAn"}) == "random-letter company"
    assert website_spam_reason({**web, "Description": "??????? ?????? ?????? ?????? ?????? ??????"}) == "garbled text"
    assert website_spam_reason({**web, "Description": "Application for SAP ABAP Developer, fresher"}) == "job seeker / student"
    assert website_spam_reason({**web, "Description": "Subject: Exploring Potential Partnership Opportunity For: CEO"}) == "vendor partnership pitch"
    assert website_spam_reason({**web, "Description": "Try our free tool to promote your site"}) == "SEO / marketing pitch"
    assert website_spam_reason({**web, "Description": "Interested in your crypto compliance services"}) is None  # doubtful: kept
