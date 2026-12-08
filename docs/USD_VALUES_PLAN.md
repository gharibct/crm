# Plan: stored exchange rate and USD values (version 2, for review, not yet built)

Date: 2026-12-08. Nothing in this plan is implemented.

## 1. Decisions taken (2026-12-08)

| # | Decision |
|---|---|
| 1 | Rate is held as `1 unit of currency = rate USD` (INR 0.0113), as in Administration. |
| 2 | The opportunity header cannot be edited. Both header values are the sum of the lines. |
| 3 | Existing records take the Salesforce rate, in every stage. |
| 4 | Leads work like opportunities. Targets are always in USD. |
| 5 | Rates are changed by the Admin. |

## 2. Rules

**Rate**
- The Admin maintains rates in Administration > Currencies.
- A new lead or opportunity takes the current rate and stores it. It is shown **read-only** on the record.
- A later rate change applies to **new records only**; saved records keep their rate and USD. *(Confirm: Q1.)*

**Opportunity**
- Each line has Value and Value (USD). USD = value x the record's rate, filled automatically.
- The user can overwrite a line's USD. Changing the line's value recalculates it.
- Header value = sum of line values. Header USD = sum of line USD. Neither is editable.
- Closed opportunities stay locked.
- Splits, follow-ons and carry-overs keep the source's rate; moved lines keep their USD.

**Lead** (no lines)
- Currency, rate (read-only), Indicative value and Indicative value (USD), the USD editable.
- Converting keeps the lead's rate and USD, so the value does not change at conversion.

**Targets**
- Entered in USD only. The currency choice is removed. There are no targets in the live database, so no data
  changes.

**Everywhere else**
- Lists, board, funnel, dashboards, reports, Home, accounts, orders and exports read the stored USD.
- Currency USD: one value column, no rate field.
- Manual USD changes are recorded in history.

## 3. Database (`db/add_stored_usd.sql`, idempotent; table files and `opportunities_vw` updated too)

| Table | New columns |
|---|---|
| `leads` | `exchange_rate`, `indicative_value_usd` |
| `opportunities` | `exchange_rate`, `estimated_value_usd` |
| `opportunity_line_items` | `line_value_usd` |
| `opportunity_revenue_terms` | `amount_usd` |
| `customer_orders` | `exchange_rate`, `order_value_usd` |

- Rate is `NUMERIC(18,10)`: with 6 decimals, INR 50,000,000 at 63 per USD comes out 1 USD short.
- Revenue rows: USD is set automatically when saved, in the same proportion as their line. Dashboards and
  targets book by revenue date, so they need it.
- Orders created from Closed Won copy the opportunity's rate and USD. Manually registered orders take the
  current rate.

## 4. Existing (migrated) data

- **The header may differ from the sum of lines** on migrated records and is left as it is (decision
  2026-12-08), for both currency and USD. "Header = sum of lines" applies from the next time a user saves the
  lines; closed deals are locked, so they never change.
- **Header USD:** Salesforce `Total_Order_Value_USD__c` where it has a value. It is **not** recalculated from
  the rate.
- Where Salesforce has no USD (blank on 2,085 deals with an amount, zero on 3), USD = CRM value x rate.
- **Rate:** `1 / Currency_Rate__c`; where missing, and for records created in CRM, the Administration rate.
- **Lines and revenue rows:** Salesforce holds no USD value for them (the revenue "On_Date_USD" fields do not
  match the row amounts), so USD = value x the deal's rate. **Orders** copy their opportunity.
- **Currency USD:** one value column, so USD = the CRM value.
- Delivered as a script generated from the Salesforce export (kept in `D:\BCT\projects\crm`, not in git), with
  a before / after report by currency first.

## 5. Screens

- **New / Edit opportunity, section 2:** Currency and Exchange rate to USD. Currency defaults to the account's.
  Currency stays locked on Edit.
- **Lines:** Value and Value (USD) columns; both in the line dialog.
- **Value & forecast:** both totals, read-only.
- **Lead forms and detail:** as in section 2.
- **Detail page, revenue tab, Closed Won dialog:** show both where the currency is not USD.
- **Targets:** currency field removed.

## 6. Delivery steps

1. Commit the current uncommitted work (exports, Legacy ID).
2. Database, models, save rules and tests.
3. Lead and opportunity screens; targets USD only.
4. Switch lists, dashboards, reports, accounts and orders to stored USD.
5. Import and sync scripts, backfill script and report, docs.
6. Gates: pytest, tsc, lint, build.

**Go-live:** back up, run the schema script, run the backfill, deploy. No edits between backfill and deploy.

**Tell users:** USD figures for non-USD deals will change.

## 7. To confirm

| # | Question | Recommendation |
|---|---|---|
| Q1 | When the Admin changes a rate, should existing open records stay as they are? | Yes, new records only. |
| Q2 | About 590 open / on-hold deals had their amount replaced by the line sum at import. Salesforce's USD belongs to the original amount. Restore the Salesforce amount on them? | Yes, so amount and USD both match Salesforce. |
