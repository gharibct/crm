# Salesforce migration (accounts, contacts, leads, opportunities, draft orders)

Script: `backend/scripts/import_salesforce.py`; tests: `backend/tests/test_import_salesforce.py`.
The export files are processed locally only. The script prints counts and writes reject files holding
Salesforce Ids and reasons, never customer data.

## Decisions (2026-11-13)

- **Leads**: only the 2025 and 2026 leads that are active (not converted, deleted or merged; status not
  Unqualified / Not Interested). `extract-leads` writes them to `Lead_2025_2026_active.csv`; leads whose Status
  holds a phone number (a column shift in Salesforce) go to `Lead_2025_2026_review.csv` and are not imported.
  **Website-form noise is screened out** (only leads with Lead Source Website): garbled text (more than 20% `?`), company
  "google...", random mixed-case company names, SEO / "free tool" pitches, job seekers and students, and "Exploring /
  Potential Partnership" vendor pitches. They go to `Lead_2025_2026_spam.csv` with a `SpamReason`. Crypto mentions,
  other partnership offers and "interested in your services" are deliberately kept for a human to review.
- **Lead companies without an account get one** (Approved). Companies matching an account by normalised name
  (legal suffixes ignored, as in duplicate detection) reuse it. Lifecycle Status is then derived (Lead).
  These created accounts are **hidden** (`accounts.is_hidden`): kept, and still linked from their leads, but left out
  of the Accounts register, its card counts, lookups and the quiet-accounts figure. Apply `db/add_account_is_hidden.sql`,
  then flag rows from an earlier import with `python -m scripts.import_salesforce hide-lead-accounts --work-dir DIR --commit`.
- **Opportunities, no year limit**: open stages and won (Closed Won, Contract Extension = Closed Won – Extension).
  Hold and Closed Lost are ignored, and so are open deals flagged on-hold or lost. Won deals get one Draft customer
  order each (value = Amount; replace it with the PO value later).
- **Contacts**: all, under their account. A repeated business email is not stored on the later contact (kept in
  its remarks). A missing first name becomes "-".
- Imported rows skip notifications and the audit log.

## Mapping

| CRM | Salesforce |
|---|---|
| Account name, phone, website, description, currency | Name, Phone, Website, Description, CurrencyIsoCode |
| Account billing address | Billing street, city, state, postal code, country joined |
| Account vertical | Industry, mapped onto the company's twelve Verticals by `backend/scripts/vertical_map.py` (decision 2026-11-23). Industries mapped to none (Other, consulting, staffing, legal, real estate, ...) or missing from the map leave the account without a vertical; missing ones are listed in the report. The initiative's Vertical comes from its account |
| Account parent | ParentId |
| Account last interaction | LastActivityDate |
| Account Status | always Approved; Strategic off; Lifecycle / Engagement derived |
| Contact | FirstName, LastName, Title, Email, MobilePhone, Phone, Department (to the DEPARTMENT list, original in remarks) |
| Opportunity stage | Opportunity Identification, Client Meeting and Services Scope Discussion (to Client Meeting / Scope Discussion), Product Demo / Whitepaper presentation (to Solution Development), Proposal Preparation, Proposal Submission, Commercials Negotiation, Contract Finalization, Closed Won, Contract Extension (to Closed Won – Extension) |
| Opportunity | Opportunity_number_new__c (to Legacy ID), Name, Amount, CloseDate, Type (to Business Category), LeadSource, Description, NextStep, SRSBU__c (to SBU) |
| Lead stage | Qualified to Qualified; Active Dialog and "Interested ..." to Qualification; every other first-touch status (and its typos) to Active Dialogue |
| Lead | name "Company – Business Unit", Business_Unit__c (to SBU), Lead_Type__c, LeadSource, description plus the lead's contact person |
| Probability | the sub-stage default (no override) |
| Dates | CreatedDate; won deals' Actual Close Date = CloseDate, or the last stage change when it is missing or in the future |

Not imported: line items, revenue and billing terms, campaigns, RFPs, geography and region, SBU on accounts,
Salesforce rollup fields. Teams are not assigned (no membership data in the export).
Classification values (SBU) and LEAD_SOURCE lookups missing in the CRM are created (Verticals never are: only the
twelve seeded ones exist); check them in
Settings afterwards. Unknown lead sources become "Other".

**SBU master list (2026-11-30).** The active SBUs are the finance list `SBU.xlsx` (AP Mapping, MIS Presentation),
applied with `python -m scripts.sync_sbu <SBU.xlsx> [--dry-run]`: matched by SBU number (or, for an unnumbered CRM
value, by name without the number), renamed in place without the "SBU" part ("101-SBU-INDIA" -> 101-INDIA, code
101_INDIA, description = MIS Presentation); every other SBU is set inactive. The importer still matches SBUs by
Salesforce name, so a re-import would recreate old names such as "101-IND" as new active values (and `sync_sbu`
then stops on the duplicate number): teach the importer the number match before re-importing.

## Opportunity line items and revenue terms (decision 2026-11-27)

`python -m scripts.import_salesforce line-items` (also run at the end of a full `import`):
- **Lines** (Opportunity_Line_Item__c, deleted rows ignored), per imported opportunity, numbered by creation date:
  - **SBU** = the opportunity's `SRSBU__c` (Salesforce lines have none; blank → "Unassigned").
  - **Type** = Product when `Revenue_Stream__c` is PRODUCT LICENSE, SOFTWARE, SAAS, SAAS REVENUE STREAMS, HARDWARE
    or SUBSCRIPTION; otherwise Services. (`Product__c` is filled on service lines too, so the stream decides.)
  - **Product** = `Product__c` (blank / "None" → "Unspecified"); **Service Offering** = `Competency__c`, else
    `Pillar__c`, else "Unassigned". New names are added to the Product / Service Offerings classifications as they
    are.
  - Value `Total_Value__c`; ARR `ARR_Annual_Recurring_Revenue__c`; revenue stream mapped to the CRM list (SaaS
    Revenue Streams → SaaS; unknown streams kept in remarks). Description "<what is sold> – <stream>"; remarks keep
    the Salesforce line name and, on a Services line, its product ("Product: .Net").
- **Revenue terms** (Revenue_Term__c) become the opportunity's Revenue tab rows (2026-11-29): opportunity from the
  line, period **Month** (the date's month-end), **type** from `Milestone__c` when it names a revenue stream
  (T & M Based / T → T&M, SAAS → SaaS, Payroll → Managed Services), else the line's stream; **description**
  `Milestone_Description__c`, else the milestone when it is not a type, else the line description; **status**
  Recognized when `Recognized_Amount__c` > 0, else Projected. Also: date `Revenue_Date__c`, amount `Milestone_Amount__c`, milestone
  `Milestone__c`, payment term `Revenue_Term__c` (Payment Terms list; "30+Days" → 30 Days), recognized
  `Recognized_Amount__c`, sr no `srNo__c`, remarks `Milestone_Description__c` · `Change_Reason__c`. Blank or
  impossible dates (1899, 2209…) are rejected to `rejects_revenue_term.csv`.
- The first time an opportunity gets its Salesforce lines, the one-line placeholder (header SBU, worth its value) is
  replaced. Every opportunity keeps the Salesforce Amount (*decision 2026-12-08*); without an Amount it takes the
  sum of its lines. Differences go to `report_value_mismatch.csv`. Ledger entities `opp_line` and `revenue_term` make
  a re-run safe.
- **Rate and USD** (*decision 2026-12-08*): rate = `1 / Currency_Rate__c` (else the CRM rate); opportunity USD =
  `Total_Order_Value_USD__c` (else value × rate). Lines, revenue rows and orders: value × rate.
- Data imported before 2026-12-08 is brought to these rules by `python -m scripts.backfill_stored_usd`. It reads the
  database and the export, and writes an SQL file and the value-mismatch workbook; it changes nothing itself.

## Users

Owners and creators need CRM users. `users` writes `users_temp.csv` (`SfUserId, Name, Email`, plus counts). Rows
without Name / Email get an **inactive placeholder** user (`sf_<Id>@salesforce-import.invalid`, role Salesperson).
When the Salesforce user export is available, fill Name and Email in that file and run `import --commit` again:
placeholders are updated in place and activated, and a row whose email already belongs to a CRM user is linked to
that user. Assign roles / teams in the CRM afterwards.

## Running it (from `backend/`, environment pointing at the target database)

```
python -m scripts.import_salesforce extract-leads --source <csv dir> --out <extract dir>
python -m scripts.import_salesforce users --source <csv dir> --extract-dir <extract dir> --out <extract dir>/users_temp.csv
python -m scripts.import_salesforce import --source <csv dir> --extract-dir <extract dir> \
    --users <extract dir>/users_temp.csv --work-dir <work dir> --as-user <admin email> --rates rates.csv
```

1. The last command is a **dry run**: it rolls back and prints what would be created and rejected. Review it.
2. Add `--commit` to save. `import_ledger.csv` in `--work-dir` maps Salesforce Ids to CRM ids, so a re-run skips
   what is already loaded (keep that file with the database it belongs to). Reject files are `rejects_<entity>.csv`.
3. `rates.csv` (`code,symbol,rate_to_usd`) adds currencies the CRM lacks; rows and records in a currency that is
   still missing are rejected and listed.
4. Take a database backup first. The whole import is one transaction.
5. Then give open opportunities without revenue rows their system revenue row, so the revenue-based pipeline counts
   them (decision 2026-12-02): `python -m scripts.backfill_system_revenue` (dry run), then `--apply`. Open
   opportunities without an expected close date are listed: set the date and run it again.

## Databases imported before 2026-11-23

Those got one Vertical per Industry text. `python -m scripts.remap_verticals` (dry run; `--apply` to write) moves
accounts and initiatives onto the twelve Verticals with the same map and deletes the old values.

## Removing spam leads from a database loaded before the spam screen (decision 2026-11-24)

Website-form spam leads are **deleted**, not kept as Unqualified. `python -m scripts.remove_spam_leads --source <csv dir>
--ledger <work dir>/import_ledger.csv --out <csv dir>/clean_data/spam_lead.csv` (dry run; `--apply` to delete) first
archives every spam lead (all Salesforce columns, `SpamReason`, `CrmCode`) to `spam_lead.csv`, then deletes the leads
and the hidden lead-company accounts left empty, and recalculates the lifecycle of the other accounts concerned. A lead
someone has worked on (activities, tasks, orders, attachments, promoted) is kept and listed. Use the ledger of the
database being cleaned: the shared database's is `salesforce_sqlite/import_ledger.csv` (dry run 2026-11-24: 7,582 leads,
2,621 empty accounts, 52 lifecycles).

**Sales hierarchy (2026-11-30).** `python -m scripts.build_sales_hierarchy "<ALL SF Users and Roles.xlsx>" --org "BCT SALES"
--skip <name or email> ... --report <csv> [--dry-run]` makes every active CRM user (except the skipped ones) a Sales User
of the organization. Users are matched by email; each reports to their Salesforce Manager (matched by full name) when
that manager is an active CRM user, otherwise to the Sales Head, and the report lists those for review. Inactive users
are never placed or used as managers.

**Products (2026-11-30).** `python -m scripts.cleanup_products [--dry-run]` keeps only the twelve IP products (Dropthought,
dtWorks, CueTrans, FuelTrans, procure360, Predictive analytics & risk, Geodatafy, midas360, Radar360, retina360, rt360,
ePay) active; every other Product value, third-party products included, is set inactive.
Products are not mapped onto each other: lines keep their value (variants such as "rt360 EWS" just become inactive).

## Applying a newer opportunity dump (2026-12-02)

`python -m scripts.sync_salesforce_opportunities --old-source <previous csv dir> --new-source <new csv dir> --delta-dir <out> --work-dir <dir with a copy of import_ledger.csv> --as-user <admin email> [--commit]`
(dry run by default). The importer only inserts, so this script finds the deals new or changed in the dump (Salesforce
`LastModifiedDate` against the previous export, written to `<out>/Opportunity.csv`), imports the new ones and their new
lines / revenue terms, and updates the changed ones: name, next step, description, owner, expected close, and stage /
Hold / Closed Lost / Closed Won with history rows (a won deal gets its Draft order). A CRM record edited after its import
is **not** overwritten (`sync_skipped_edited_in_crm.csv`). Amount and SBU differences, deals deleted or removed in
Salesforce, and removed lines / revenue terms are not applied. The workbook sheets ("All Opps", "All Opp.Line.Items",
"All Revenues") were first exported to the three CSVs the importer reads (booleans 0/1, ISO dates).
Run 2026-12-02 on the shared Postgres: 8 new opportunities, 63 updated (5 stage moves, 12 put on hold, 3 closed lost),
19 left alone (edited in the CRM), 6 new lines, 156 revenue terms.
