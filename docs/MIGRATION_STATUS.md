# Salesforce → CRMpulse migration: status

Status as of 24 Nov 2026. Figures come from the CRMpulse database the app currently points at.
Each `##` section is meant to become one slide.

---

## 1. Summary

- **Salesforce data is loaded into CRMpulse**: accounts, contacts, leads, opportunities and draft customer orders.
- **The data was cleaned on the way in**: inactive and old leads were dropped,
  duplicates were merged, 7,582 spam leads were identified (removal from the shared DB pending), industries were mapped onto the company's 12 verticals, and demo/test data was removed.
- **The import can be repeated safely**: it does a dry run by default, runs as one transaction, and a ledger
  keeps a re-run from creating duplicates.
- **Still to do before go-live**: user roles and teams, FY targets, geography/region on deals, and a final
  re-run against production.

---

## 2. Migrated vs ignored, per object

Source: Salesforce export (`D:\BCT\projects\crm\salesforce_Data`), counted with the import's own rules.

| Object | In Salesforce | Migrated | Date range migrated | Ignored | Why ignored |
|---|---:|---:|---|---:|---|
| **Accounts** | 12,083 | **12,083** (100%) | All (created 2016–2026) | 0 | – |
| **Contacts** | 15,799 | **13,672** (87%) | All (2016–2026) | 2,127 | Linked to an account that isn't in the export (orphan contacts) |
| **Opportunities** | 16,794 | **8,405** (50%) | All years (2012–2026) | 8,389 | **Hold**: 4,711 · **Closed Lost**: 3,678 (agreed rule: only open and won deals) |
| – of which open | | 1,424 · USD 1,437 M | | | |
| – of which won | | 6,981 · USD 1,641 M | | | Each won deal also got a Draft customer order (6,981) |
| **Leads** | 229,493 | **53,586** clean (+ 7,582 spam, see note) | **2025 and 2026 only** | 168,325 | See lead breakdown below |
| **Prospects** | – | 9,115 accounts | – | – | Not a Salesforce object. CRMpulse works out "Prospect" from an account's data (an account with no lead or deal yet) |
| **Users** | 365 | 365 | All owners / creators | 0 | Created inactive until roles are assigned |

**Leads: why 168,325 were ignored**

| Reason | Leads |
|---|---:|
| Created before 2025 (agreed scope: 2025–26 only) | 165,612 |
| Status in Salesforce is broken: a phone number in the Status field (column shift); held in a review file | 2,343 |
| Unqualified / Not Interested | 224 |
| Already converted (exists as an opportunity) | 146 |
| **Total ignored** | **168,325** |
| Website-form spam (garbled text, bot names, Google-form junk, job seekers, SEO / vendor pitches) | 7,582 (**loaded, needs removing**, see note) |

> **Note on spam leads:** the spam rule was written after the leads were loaded into the shared database. The cleanup
> was done on the local trial copy only (7,197 leads marked Unqualified on 18 Nov), so **all 7,582 spam leads are still
> active in the shared database.** Once they're removed, the lead count is 53,586.

**Lead-only companies:** 24,908 lead companies had no Salesforce account. Each one got an account so its lead stays
linked, but these are hidden from the Accounts list and counts.

---

## 3. What was migrated (database view)

| Object | In CRMpulse | Notes |
|---|---:|---|
| Accounts (visible in the app) | **12,085** | All Salesforce accounts, all set to Approved |
| Accounts created from lead companies (hidden) | 24,908 | Kept so leads stay linked; hidden from lists and counts |
| Contacts | **13,672** | Every contact, filed under its account |
| Leads (2025–2026, active) | **61,168** | 2025: 39,775 · 2026: 21,393. Includes 7,582 spam leads still to remove (53,586 after cleanup) |
| Opportunities | **8,405** | Open and won deals, 2012 to 2026 |
| – open pipeline | 1,424 deals · **USD 1,437 M** | |
| – won (Closed Won + Extension) | 6,981 deals · **USD 1,641 M** | |
| Draft customer orders | **6,981** | One per won deal (the value is the deal amount until the PO value replaces it) |
| Users (Salesforce owners) | 358 | Created inactive; activated once roles are assigned |
| Currencies | 12 | USD, AED, BND, EUR, GBP, INR, MYR, OMR, QAR, SAR, SGD, TWD |
| Classification values | SBU 46 · Vertical 12 · Practice 9 · Service Offerings 21 | |

**How accounts break down by lifecycle (visible accounts):** Customer 1,325 · Opportunity 885 · Lead 760 · Prospect 9,115.

**Vertical coverage:** 8,856 of the 12,085 visible accounts (73%) have a vertical. The largest are Banking & FS (1,954),
Energy (1,329), Public services (1,230), Industrial & manufacturing (994) and Telecom (951).

---

## 4. Migration rules agreed with the business

| Area | Rule |
|---|---|
| Leads | Only 2025 and 2026 leads that are still active. Converted, deleted, merged, *Unqualified* and *Not Interested* leads are left out |
| Opportunities | All years. Open stages and Closed Won (incl. Contract Extension) come across; Hold and Closed Lost are left out |
| Won deals | Each one gets a Draft customer order, as the app does for a new win |
| Stages | Salesforce stages mapped onto the CRMpulse stage model (e.g. *Product Demo* → *Solution Development*) |
| Industry → Vertical | Salesforce's free-text industries mapped onto the company's **12 verticals** (decided 23 Nov). An industry that fits no vertical (consulting, staffing, legal, …) leaves the account without one |
| Accounts | All set to Approved and not Strategic. Lifecycle and engagement status are worked out from the data |
| Users | Every owner or creator becomes a CRM user. Roles and teams are assigned in the CRM afterwards |
| Data handling | Export files were processed only on the local machine. Logs and reject files hold only Salesforce IDs and reasons, never customer data |

---

## 5. Data cleanup done

| # | Cleanup | Result |
|---|---|---|
| 1 | **Lead scope reduced** | Leads limited to active 2025–2026 ones, cut down from the 230k-row Salesforce lead export |
| 2 | **Website-form spam identified** (removal from the shared database still pending) | 7,582 leads: garbled text, "google…" companies, random-letter bot names, SEO / "free tool" pitches, job seekers and students, vendor "partnership" pitches. Future imports leave them out. The trial cleanup (7,197 marked Unqualified) ran on the local copy only. Borderline cases (crypto, other partnership offers, "interested in your services") are kept for a person to review |
| 3 | **Broken Salesforce rows held back** | Leads whose Status field holds a phone number (shifted columns in Salesforce) go to a review file and are not imported |
| 4 | **Duplicate companies merged** | A lead's company is matched to an existing account by name, ignoring legal suffixes such as Ltd and LLC, so the same company is not created twice |
| 5 | **Duplicate contact emails** | When a business email repeats, it is stored on the first contact only; for the others it is kept in their remarks |
| 6 | **Missing data filled** | A missing first name becomes "-". A missing or future close date on a won deal is set to its last stage change. An unknown lead source becomes "Other" |
| 7 | **Industry list consolidated** | 148 Salesforce industry values reduced to the **12 company verticals**. The database loaded earlier was moved over with `remap_verticals`, and the old values were deleted |
| 8 | **Lead-only companies hidden** | 24,908 accounts that exist only because of a lead are hidden from the Accounts register, counts and lookups. They are kept, not deleted |
| 9 | **Placeholder users resolved** | Owners that had no name or email in the export were given placeholder users at first. All of these now have real names and emails (0 placeholders left) |
| 10 | **Demo / test data removed** | Demo accounts, contacts, deals, orders, users and targets were removed from the database. A backup was taken first |
| 11 | **Rejects listed, not loaded** | Records with problems (e.g. a currency the CRM doesn't have) go to `rejects_<entity>.csv` with the reason |

---

## 6. Safeguards

- **Dry run by default**: every run shows what it would create and reject, then rolls back. Nothing is saved without `--commit`.
- **One transaction**: the import either completes fully or changes nothing.
- **Re-runnable**: `import_ledger.csv` maps each Salesforce ID to its CRM ID, so a re-run skips what is already loaded
  and only updates placeholder users.
- **Backups at each step**: one before the Salesforce load, one before cleanup, and one with the demo data still in.
- **Automated tests**: the import rules are covered by `tests/test_import_salesforce.py` (5 tests, passing).
- **No side effects**: imported records send no notifications and don't flood the audit log.

---

## 7. Not migrated (by design)

- Opportunity line items, revenue and billing terms
- Campaigns, RFPs
- Geography and region on accounts and deals
- SBU on accounts; Salesforce roll-up fields
- Team membership (the export has no team data)

---

## 8. Open items and next steps

| # | Item | Owner | Impact if not done |
|---|---|---|---|
| 1 | Assign roles and teams to the 358 migrated users, then activate them | Business / Admin | Users can't log in or see their data |
| 2 | Set up sales teams (only 1 so far) and their managers | Business | Manager views and team dashboards are empty |
| 3 | Add geography and region to deals (none have them today) | Business | Geography and region dashboards and targets read 0 |
| 4 | FY targets. A script proposes them from last FY's wins × 1.10 with seasonality and is ready, but has not been applied | Sales Head to approve | Attainment and forecast cards have no target |
| 5 | Review the 3,229 visible accounts without a vertical | Business | They are missing from vertical reporting |
| 6 | Review the borderline website leads and the "review" lead file | Marketing / Inside Sales | Possible real leads left out |
| 7 | Replace draft order values with real PO values | Finance | Order values are estimates until then |
| 8 | Delete the 7,582 spam leads from the shared database (decision 24 Nov). Archive `spam_lead.csv` is written; dry run matched (7,582 leads, 2,621 empty hidden accounts, 52 lifecycles). Run `scripts.remove_spam_leads --apply` after a backup | Dev | Spam inflates the lead count (61,168 instead of 53,586) |
| 9 | Review the 2,343 leads with a broken Status and the 2,127 orphan contacts | Business | Possible real records left out |
| 10 | Final run against production: back up, dry run, review, then commit | Dev + Business sign-off | – |
