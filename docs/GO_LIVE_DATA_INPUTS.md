# Go-live data inputs

What the business must supply before CRMpulse V1 can be used in production. Derived from `db/seed_deployment.sql`, `db/tables/*.sql` and the models. Interpretation: "go-live" = first production deployment.

Load order matters: later items depend on earlier ones.

## A. Provided by the deployment (no input needed, review only)

`db/seed_deployment.sql` is re-runnable and creates these. The business should review and adjust them.

| Item | Seeded content |
|---|---|
| Roles | Administrator, Sales Head, Sales Manager, Salesperson, Presales, Delivery, Finance, Legal |
| Sub-stages | 16 stages across Prospect / Lead / Opportunity, with probability, funnel code (L3/L2/L1/L0/L0-X/Lost) and colour |
| Lookup lists | Loss reasons, activity types and purposes, lead sources, lead types, business categories, contributor roles, contact roles, account types, hold reasons, sales item categories, revenue streams, departments, task templates |
| Classification headers | SBU (mandatory), Practice, Offering (independent of Practice), Vertical. SBU, Practice, Service Offerings and the twelve Verticals seeded (company lists) |
| Currencies | USD only (rate 1) |
| App settings | Company name "My Company" (placeholder), current FY not set, inactivity 6 months, stale account 60 days |

## B. Required inputs (the system will not work without these)

| # | Input | Fields to collect | Notes |
|---|---|---|---|
| 1 | **First Administrator user** | Login name, full name, email, job title, role = Administrator | Insert manually, then set a password (`python -m scripts.set_password <email>`) or pre-provision the email for Entra sign-in. Users are never auto-created. |
| 2 | **Company name** | Company name | Replaces the "My Company" placeholder. |
| 3 | **Financial year** | Label (e.g. FY26-27), start date, end date, active flag | Then set it as the **current FY**. Targets and dashboards depend on it. |
| 4 | **Currencies and rates** | Code, symbol, rate to USD, active | Add every currency used on accounts, initiatives and targets. Reporting is in USD. |
| 5 | **Users** | Login name, full name, email, job title, role, active | One row per person. Roles decide visibility and what each user can change. |
| 6 | **Geographies** | Code, name, Head (a user), description | Head sees everything in the geography. |
| 7 | **Regions** | Code, name, parent geography, Head (a user), description | Each region belongs to one geography. |
| 8 | **Sales teams** | Code, name, Manager (a user, mandatory), description, member list | Flat structure, no parent team. A user in one team gets the team set automatically on initiatives; a user in several must choose. |
| 9 | **Classification values** | For SBU, Practice, Offering, Vertical: code, name, description, sort order | SBU must have values because it is mandatory on every Sales Initiative. Offering does not depend on Practice. |

## C. Needed for the dashboards to show meaning

| # | Input | Fields to collect | Notes |
|---|---|---|---|
| 10 | **Targets** | FY, month (1 to 12, 1 = the FY's first month), dimension (geography / region / salesperson / classification), the dimension value, target amount, currency | One target per value per month; quarters and the year are their sums (an annual figure can be split equally on the Sales Targets screen). Without them the forecast and attainment cards have no target to compare against. |
| 11 | **Business-specific lookup values** | Any extra loss reasons, lead sources and so on | Optional additions to the seeded lists. |
| 12 | **Stage rules (optional tuning)** | Probability, funnel code, "close date required", "business category required", "line items required" per sub-stage | Confirm the defaults with Sales leadership. |

## D. Migration data (only if existing business is being brought in)

| # | Input | Fields to collect | Notes |
|---|---|---|---|
| 13 | **Accounts** | Name, owner (user), account type, parent account, HQ, geography, region, vertical, phone, website, currency (mandatory), billing address, description, strategic flag, verified-customer-since date | New accounts start as Fresh and need approval (Account Status > Approved) before initiatives can use them. |
| 14 | **Contacts** | Account, first and last name, designation, department, email (unique if given), mobile, office phone, role at account, status | At least one Active contact in a key role (e.g. Decision Maker) avoids a coverage gap on approved accounts. |
| 15 | **Open Sales Initiatives** | Account, name, main status, sub-stage, owner, value and currency, expected close date, SBU (mandatory), other classifications, lead source and type, line items | Approved accounts only. |
| 16 | **Customer Orders** | Per the order slice (`db/tables/09_customer_orders.sql`) | Only if historical orders are needed. |

## E. Environment settings (technical hand-over)

`DATABASE_URL`, `API_KEY` (and the same value as `NEXT_PUBLIC_API_KEY` in the frontend), `SESSION_SECRET`, `AUTH_TYPE`, `SESSION_COOKIE_SECURE=true` on HTTPS, `FRONTEND_BASE_URL`, `CORS_ORIGINS`, `DOCUMENT_STORAGE_DIR`, Entra settings if SSO, and `ENABLE_SCHEDULER=true` on exactly one instance. See `.env.example` and `CLAUDE.md` section 6.

## Suggested checklist

- [ ] Review seeded stages, lookups and roles (A)
- [ ] Create the first Administrator and set the password (B1)
- [ ] Company name, financial year, current FY, currencies (B2 to B4)
- [ ] Users and roles (B5)
- [ ] Geographies, regions, sales teams (B6 to B8)
- [ ] Classification values, SBU first (B9)
- [ ] Targets for the current FY (C10)
- [ ] Migrate accounts, contacts, open initiatives if applicable (D)
- [ ] Environment settings and scheduler (E)

## Open questions

- "Goline" was read as "go-live". If you meant something else, tell me and I'll redo this.
- Whether an import feature exists for bulk loading is not confirmed. `CLAUDE.md` says bulk Excel import is not in the base yet, so migration data (D) may need SQL scripts or manual entry.
