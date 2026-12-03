# Salesforce → CRMpulse: Account migration (column mapping)

**Date:** 27 Nov 2026
**Source file:** `D:\BCT\projects\crm\salesforce_Data\Account.csv` (75 columns, 12,083 rows)
**Import code:** `backend/scripts/import_salesforce.py` → `Importer.import_accounts()` and `derive_account_state()`
**Target table:** `accounts` (`backend/app/models/accounts.py`)

Fill % = share of the 12,083 Salesforce rows that have a non-blank value in that column.
Related docs: `SALESFORCE_IMPORT.md` (how to run), `MIGRATION_STATUS.md` (counts), `MIGRATION_DATA_GAPS.md` (open questions).

---

## 1. Summary

| | Columns |
|---|---:|
| Columns in the Salesforce export | 75 |
| Mapped to a CRMpulse field | 15 (13 data + `Id` to the ledger + `IsDeleted`/`MasterRecordId` as filters) |
| Left in the source, **holding usable data** | 14 |
| Left in the source, Salesforce roll-ups (recomputed by CRMpulse) | 9 |
| Left in the source, empty or system-only | 37 |

All 12,083 accounts were imported (none deleted or merged, all 12 currencies configured).

---

## 2. Columns mapped into CRMpulse

| Salesforce column | Fill % | CRMpulse field | Rule |
|---|---:|---|---|
| `Id` | 100 | `import_ledger.csv` (entity `account`) | SF Id → CRM id; a re-run skips accounts already in the ledger |
| `IsDeleted` | 100 | – (filter) | `1` → rejected "deleted or merged" (0 rows) |
| `MasterRecordId` | 0 | – (filter) | non-blank → rejected "deleted or merged" (0 rows) |
| `Name` | 100 | `name` | clipped to 255; blank → rejected "no name". Normalised name (legal suffixes ignored) is also used to match lead companies to existing accounts |
| `ParentId` | 0.9 real | `parent_account_id` | set in a second pass once all accounts exist; only 106 rows have a real parent (the rest hold the Salesforce null id `000000000000000AAA`) |
| `BillingStreet` | 32.0 | `billing_address` | the five billing parts joined with ", " (blanks skipped), clipped to 500 |
| `BillingCity` | 36.8 | `billing_address` | 〃 |
| `BillingState` | 31.6 | `billing_address` | 〃 |
| `BillingPostalCode` | 28.1 | `billing_address` | 〃 |
| `BillingCountry` | 46.8 | `billing_address` | 〃 (kept only as text; not used for geography/region) |
| `Phone` | 72.9 | `phone` | clipped to 60 |
| `Website` | 71.2 | `website` | clipped to 255 |
| `Industry` | 84.6 | `vertical_value_id` | mapped onto the 12 company Verticals by `scripts/vertical_map.py`; industries mapped to none or missing from the map leave the account without a vertical |
| `Description` | 16.2 | `description` | clipped to 4,000 |
| `CurrencyIsoCode` | 100 | `currency` | blank → USD; a currency not configured in CRM → rejected (12 in use: USD, INR, AED, OMR, GBP, SGD, BND, QAR, MYR, EUR, SAR, TWD) |
| `OwnerId` | 100 | `owner_id` | via the users map (`users_temp.csv`); unknown → the `--as-user` admin |
| `CreatedById` | 100 | `created_by` | via the users map; unknown → owner |
| `CreatedDate` | 100 | `created_at`, `updated_at` | unparseable → import time |
| `LastActivityDate` | 22.1 | `last_interaction_date` | also drives Engagement status |

### CRMpulse fields set without a Salesforce column

| CRMpulse field | Value |
|---|---|
| `code` | next `ACCOUNT` number (`ACC…`) |
| `account_status` | always **Approved** |
| `is_strategic` | always **false** |
| `lifecycle_status` | derived after the load: Customer (has a won deal) > Opportunity (open deal) > Lead (has a lead) > Prospect |
| `engagement_status` | Active if `last_interaction_date` (else created date) is within the inactivity threshold, else Dormant |
| `account_type_id`, `hq`, `geography_id`, `region_id`, `verified_customer_since` | left **null** |
| `is_hidden` | false for Salesforce accounts; true for the 24,908 accounts created from lead companies (`Lead.csv`, not this file) |

---

## 3. Columns left in the source: holding usable data

These have real values and no CRMpulse home today. Most line up with open points in `MIGRATION_DATA_GAPS.md`.

| Salesforce column | Fill % | What it holds | Possible use in CRMpulse |
|---|---:|---|---|
| `Type` | 82.9 | Customer 6,742 · Prospect 2,409 · Other 272 · Partner 232 · Investment Firms 69 · Green Field Lead 51 · Privately Held 50 · Integrator 35 · Competitor 35 · CPA Firms 28 · others < 20 | **Gap #9 says Account Type is "100% empty"; the source does have it.** But CRMpulse `ACCOUNT_TYPE` means ownership (Government / Private / PSU), while SF `Type` is mostly the relationship, which CRMpulse derives as Lifecycle. Only a few values fit (Government Agency 1, Public Company 15, Privately Held 50). Partner / Competitor / Integrator / Reseller / Investor have no CRMpulse equivalent: decide whether to flag or exclude them |
| `REGION__c` | 10.8 | Country names: UAE 340 · USA 300 · Oman 261 · India 219 · Qatar 57 · Singapore 48 · Kuwait 18 · UK 16 · Brunei 13 · Kenya 13 · others | Input for **gap #1** (Geography / Region empty), alongside `BillingCountry` |
| `SBU__c` | 9.9 | 123-TIBCO 259 · 101-IND 216 · 102-OMN 214 · USA 184 · 104-UAE 109 · 103-IVMS 59 · 116-QAT 57 · 117-SGP 49 · 118-CBU 25 · 115-BRN 13 · 209-BFSI 7 | Account SBU (not imported by design). Cost-centre codes could also feed geography/region (gap #1) |
| `HQ__c` | flag | `1` on 790 accounts, `0` on the rest | CRMpulse `hq` is text; this is only a "this is the HQ" flag. Could drive HQ or group hierarchy (gaps #10, #12) |
| `ShippingStreet` / `City` / `State` / `PostalCode` / `Country` | 16–21 | Shipping address | No shipping address in CRMpulse. Could fill the billing address where billing is blank, or give a country for geography |
| `AnnualRevenue` | 61.8 (7,016 non-zero) | Company revenue | No field in CRMpulse (firmographics) |
| `NumberOfEmployees` | 67.3 (7,914 non-zero) | Head count | No field in CRMpulse (firmographics) |
| `AccountSource` | 6.2 | Inside Sales 217 · Cold Call 172 · Other 106 · Cognism 74 · Customer Event 67 · … | No account source in CRMpulse (lead source exists on initiatives only) |
| `XXSAFA_ACCOUNT_ID__c` | 7.6 | Id from the older (pre-Salesforce) CRM | Legacy reference only |
| `IT_Budget__c` | 1.1 | IT budget | Account-plan detail; too sparse to matter |
| `Global_Presence__c`, `Applications__c`, `Technology__c`, `BI__c`, `Database__c`, `Industrial_Solutions__c`, `CRM__c`, `Current_Vendors__c` | 0.2–0.5 | Customer's technology landscape and vendors (27–56 rows each) | Could go into description or an account-plan note; too sparse for fields |
| `Fax` | 0.0 | 6 rows | Drop |
| `REQUESTED_BY__c` | 0.1 | 9 rows | Drop |

## 4. Columns left in the source: Salesforce roll-ups

Computed in Salesforce from opportunities. CRMpulse computes its own figures from the migrated initiatives and orders, so these are **not needed** (useful only to reconcile totals after the load).

`Total_No_of_Opportunity_Count__c`, `Opportunity_Count_L0_L0_X__c`, `Opportunity_Count_L0_L0_X_New__c`, `Opportunity_Count_L0_L0_X_CY__c`, `Opportunity_Count_L1_L2_L3_CY__c`, `Order_Value_Sum_for_Account__c`, `Total_Order_Value_CFY_USD__c`, `Total_Order_Value_L1_L2_L3_CFY_USD__c`, `Opportunities_TCV_USD__c`

## 5. Columns left in the source: empty or system-only (nothing to migrate)

| Kind | Columns |
|---|---|
| Empty on every row | `AccountNumber`, `Sic`, `SicDesc`, `Ownership`, `TickerSymbol`, `Rating`, `Site`, `Jigsaw`, `JigsawCompanyId`, `ltnadptn__Active__c`, `BillingLatitude`, `BillingLongitude`, `BillingGeocodeAccuracy`, `ShippingLatitude`, `ShippingLongitude`, `ShippingGeocodeAccuracy` |
| Same value on every row | `IsExcludedFromRealign` (0), `OperatingHoursId` (null id), `ENABLED__c` (0 except 3 rows) |
| Salesforce system / audit | `LastModifiedDate`, `LastModifiedById`, `SystemModstamp`, `PHOTOURL__c` (one generic photo path) |

(`IsDeleted` and `MasterRecordId` are listed under section 2 as filters.)

---

## 6. Points to decide

1. **Account Type**: correct `MIGRATION_DATA_GAPS.md` gap #9 (the field exists, 83% filled) and decide the mapping: map the few ownership values to Government / Private, and decide what to do with Partner / Competitor / Integrator / Reseller / Investor accounts.
2. **Geography / Region (gap #1)**: candidate sources in order of fill are `BillingCountry` (46.8%), `ShippingCountry` (21%), `REGION__c` (10.8%) and `SBU__c` cost-centre codes (9.9%). Agree the precedence.
3. **Billing address fallback**: use the shipping address where billing is blank?
4. **Firmographics** (`AnnualRevenue`, `NumberOfEmployees`, `AccountSource`): add fields to CRMpulse, or leave them behind.
5. **HQ flag**: use `HQ__c = 1` (790 accounts) to drive the group hierarchy, or ignore.
