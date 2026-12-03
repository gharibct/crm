# CRMpulse: Salesforce migration data gaps (support needed)

**Date:** 24 Nov 2026

Key fields are missing from the records migrated from Salesforce into CRMpulse. Most of them were not in the
Salesforce export, so the gaps come from the source data, not from a failure in the import. This note lists each
point where we need input from experts (Salesforce admin, Sales Operations, Sales leadership, Finance).

**Migrated volume:**

| Accounts (in register) | Accounts (hidden, created from leads) | Contacts | Initiatives | Customer orders | Users |
|---|---|---|---|---|---|
| 12,083 | 24,908 | 13,672 | 69,573 (61,168 leads, 8,405 opportunities) | 6,981 (all Draft) | 358 |

**Priority:** points 1 to 5 decide who can see which records (Sales Managers and area Heads currently see nothing).
Point 6 distorts every dashboard grouped by SBU. Please address these first.

---

## 1. Sales structure

| # | Gap | Size | What we need | Who can help |
|---|---|---|---|---|
| 1 | **Geography and Region are empty** on accounts and initiatives | 100% of accounts and initiatives | The Salesforce field or territory that holds geography or region, if there is one. If not, approval of a rule to fill them in, from one of: the account's billing country, the SBU code on the initiative (104-UAE, 102-OMN, 116-QTR, 101-IND, 117-SGP, 115-BRN, 145-SAUDI, 139-UK Sales, USA) or the owner's region. Also which source wins when they disagree. Note: 51% of register accounts have no billing address, and countries are spelled many ways (USA / United States; UAE / United Arab Emirates / Dubai; KSA / Saudi Arabia; Oman / Sultanate of Oman / Muscat). | Salesforce admin, Sales Ops |
| 2 | **Countries with no region** | Egypt, Canada, Pakistan, Bahrain, Kuwait, Malaysia, Algeria, Jordan, and others | Which region or geography each belongs to, or a decision to leave them blank. There is a "128 - MALAYSIA" SBU but no Malaysia region. | Sales leadership |
| 3 | **No Geography or Region Heads** | 3 geographies, 9 regions | A Head for each. Heads see all records in their area. | Sales leadership |
| 4 | **No sales teams** | 0 teams; 69,573 initiatives without a team | The list of teams, each team's manager and members, and a rule for putting existing initiatives into teams (for example, the owner's team). | Sales leadership |
| 5 | **User roles not set** | 358 users, all "Salesperson", no job title | Each person's real role and job title, who has left, and who takes over the records of people who have left. | Sales leadership, HR |

Current regions: APAC (Brunei, Singapore, India), US (US), MEA (UAE, Qatar, UK, Oman, Saudi).

## 2. Classification

| # | Gap | Size | What we need | Who can help |
|---|---|---|---|---|
| 6 | **The SBU list mixes different things** | 46 values; 20,958 initiatives are "Unassigned" | The correct SBU list and an old-to-new mapping. Today it mixes cost centres (102-OMN, 104-UAE), practices (Cloud & Data, Managed Services) and products (TIBCO, Temenos, Dropthought, Radar 360). | Sales Ops, Finance |
| 7 | **Practice and Service Offering are empty** | 100% of initiatives | A source for these fields, or a mapping (some current SBU values look like practices). | Sales Ops |
| 8 | **Vertical is missing** | 1,857 register accounts (15%), all 24,908 hidden accounts, 49,450 initiatives | A vertical for these industries: Other, consulting, staffing, legal, real estate. Or a decision that they stay blank. | Sales Ops |

## 3. Accounts

| # | Gap | Size | What we need | Who can help |
|---|---|---|---|---|
| 9 | **Account Type** (customer, prospect, partner) | 100% empty | The Salesforce field to map it from, or a rule. | Salesforce admin |
| 10 | **HQ** and **Verified customer since** | 100% empty | HQ data. Approval to set "Verified customer since" from the first Closed Won date. | Sales Ops |
| 11 | **Strategic flag** | Off on every account | The list of strategic accounts. | Sales leadership |
| 12 | **Parent account (group hierarchy)** | Set on only 106 accounts | Is a group hierarchy needed? If yes, the parent-child list. | Sales Ops |
| 13 | **Contact details on accounts** | Billing address missing on 49%, phone on 27%, website on 29% | Enrichment, or acceptance of the gaps. | Sales Ops |
| 14 | **Hidden accounts created from leads** | 24,908 | Keep them, or clean them up? | Sales leadership |

## 4. Contacts

| # | Gap | Size | What we need | Who can help |
|---|---|---|---|---|
| 15 | **Role at account** (Decision Maker etc.) | 100% empty | Roles, at least for key accounts. Without them every account shows a coverage gap. | Account owners |
| 16 | **Accounts without contacts; incomplete contacts** | 5,456 register accounts have no contact; 33% of contacts have no email; 471 have no first name | Contact data for key accounts, or acceptance. | Account owners |

## 5. Sales initiatives

| # | Gap | Size | What we need | Who can help |
|---|---|---|---|---|
| 17 | **Business Category missing** | 1,116 opportunities | A value for each, because some stages require it. | Sales Ops |
| 18 | **No line items** | All initiatives | The Salesforce opportunity products export, or a decision that line items aren't needed for migrated deals. | Salesforce admin |
| 19 | **No contributors or contacts linked to initiatives** | All initiatives | The Salesforce opportunity team and contact role exports, or acceptance. | Salesforce admin |
| 20 | **Zero values** | 97 opportunities; almost all leads | Values for the opportunities; confirm leads may stay without a value. | Account owners |
| 21 | **Lost and on-hold deals and stage history not migrated** | n/a | Confirm whether win/loss and funnel reporting need them. If yes, the exports. | Sales leadership |
| 22 | **Next Step and BANT** | 99% and 100% empty | Accept, or provide the data. | Sales leadership |

## 6. Customer orders

| # | Gap | Size | What we need | Who can help |
|---|---|---|---|---|
| 23 | **Orders are placeholders** | 6,981 Draft orders. The value is the opportunity amount. Order date and expected completion are 100% empty; customer reference 28% empty. | PO value, PO date and actual status for each order. Or a decision on whether historic orders are needed at all. | Finance |

## 7. Other go-live data

| # | Gap | What we need | Who can help |
|---|---|---|---|
| 24 | **No targets** | Targets per month for the current financial year (by geography, region, salesperson or classification). Without them the attainment and forecast cards have nothing to compare against. | Sales leadership |
| 25 | **No activities or tasks migrated** | Should Salesforce tasks and events be migrated? If yes, the export. | Sales leadership |
| 26 | **Exchange rates** | Confirm the rates to USD for the 12 currencies in use (AED, BND, EUR, GBP, INR, MYR, OMR, QAR, SAR, SGD, TWD, USD). | Finance |

---

*Figures come from the migrated test database (24 Nov 2026) and may differ slightly on the production load.*
