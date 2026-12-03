# Split Sales Initiatives into Leads and Opportunities: runbook

**Status 2026-12-01: the shared Postgres is migrated** (in place; backup
`D:\BCT\projects\crm\backups\crmpulse-before-sync-2026-12-01.dump`). Run: steps 1, 2, the access scripts
(`add_user_access_visibility.sql`, `add_full_sales_access.sql`, `add_opportunity_revenue_sale_items.sql`), 3 and 3c (one
`import` run now loads the line items and revenue terms too), `sync_sbu`, `cleanup_products`, the dev.db access setup
and Service Offering flags copied over, step 4 (old tables dropped), `remove_spam_leads` (519 open spam leads, 501
empty hidden accounts; it must run after step 4, the old `sales_initiatives` rows block deleting the accounts), then
step 3b (855 opportunities held, 10,155 leads disqualified). Postgres keeps its own active-user flags.

Earlier status (user decision 2026-11-27): the shared Postgres migration was postponed until the other modules were
developed. Development continues on the local SQLite `backend/dev.db`, which was migrated on 2026-11-27 (backup:
`backend/dev.db.bak-before-split`). Until this runbook is run, the shared Postgres still has the old
`sales_initiatives` schema and **cannot run the current code**; don't point a deployed app at it with this branch.

Known differences between `dev.db` and the shared Postgres (both loaded from the same Salesforce import):
- Users: the 169 Salesforce users added on 2026-11-27 are in both (inactive; different ids in each database). Active
  status differs: Postgres has only the 5 existing + 58 users from `Salesforce Acitve Users.xlsx` active; in `dev.db` the
  earlier 360 users are all active.
- The Salesforce Closed Lost / Hold opportunities (step 3) are in `dev.db` (loaded 2026-11-27 with its own ledger in
  `D:\BCT\projects\crm\salesforce_devdb`), not yet in Postgres.
- Opportunity line items (decision 2026-11-27): `dev.db` has them (2026-11-28, backup
  `backend/dev.db.bak-before-line-items`): `scripts.patch_devdb_line_items` (header SBU onto one line per
  opportunity), then step 3c below (17,400 Salesforce lines, 121,682 revenue terms; 618 terms rejected for blank /
  impossible dates). Postgres gets them through steps 2 and 3c.
- Anything entered directly on Postgres after the SQLite copy (around 2026-11-20) is only there.
- The Salesforce import ledger (`salesforce_sqlite/import_ledger.csv`) is still in the pre-split form ("initiative"
  rows); the migration's `--ledger` option converts it when Postgres is migrated. The importer reads both forms.

Decision 2026-11-27 (docs/REQUIREMENTS.md, Sales Management). This is the order for a database that already holds
Sales Initiatives (the shared Postgres). A fresh install needs none of it: `db/run_all.sql` creates the new tables.

Deploy the new backend and frontend **together with** these steps; the new code does not read `sales_initiatives`.
Stop the app (or block writes) between steps 1 and 4.

## 0. Back up

```
pg_dump -Fc -d crmpulse -f crmpulse-before-split.dump
```

Also copy the Salesforce import ledger: `D:\BCT\projects\crm\salesforce_sqlite\import_ledger.csv`.

## 1. Schema (idempotent)

From `db/`:

```
psql -d crmpulse -f add_split_leads_opportunities.sql
```

Creates `leads`, `opportunities` and their child tables, and adds `lead_id` / `opportunity_id` to `activities`,
`tasks` and `customer_orders`. Nothing is dropped.

## 2. Data (dry run first)

From `backend/`, with `DATABASE_URL` pointing at the database:

```
python -m scripts.migrate_split_leads_opportunities
python -m scripts.migrate_split_leads_opportunities --commit --ledger D:\BCT\projects\crm\salesforce_sqlite\import_ledger.csv
```

The dry run prints the counts and rolls back. Check them against what was there (2026-11-27 shared DB: 61,168
Prospect / Lead rows incl. 7,197 Unqualified, 8,405 Opportunities incl. 6,981 won with orders, 1 opportunity that
was promoted in place, which gets a rebuilt Converted lead). The commit keeps ids, assigns `LD-` / `OP-` codes (old
`SI-` code in `legacy_code`), re-points orders, activities, tasks, attachments, audit rows and notifications, moves the
Prospect sub-stages to Lead, advances `id_sequences`, and renames the ledger's `initiative` rows to `lead` /
`opportunity` (the ledger is backed up next to itself first). A re-run changes nothing.

## 3. Salesforce Closed Lost and Hold opportunities (dry run first)

From `backend/`:

```
python -m scripts.import_salesforce import --source D:\BCT\projects\crm\salesforce_Data ^
  --extract-dir D:\BCT\projects\crm\salesforce_Data\clean_data ^
  --users D:\BCT\projects\crm\salesforce_sqlite\users_temp.csv ^
  --work-dir D:\BCT\projects\crm\salesforce_sqlite ^
  --as-user <admin email> --rates D:\BCT\projects\crm\salesforce_Data\clean_data\rates.csv
```

then the same with `--commit`. Everything already imported is skipped by the ledger, so only the Closed Lost (about
3,686) and Hold (about 4,703, imported on hold) opportunities are added, plus the Salesforce loss / hold reasons as
new list values. The open pipeline total must not change (held and lost opportunities count nowhere).

The import fills in only placeholder users (`sf_…@salesforce-import.invalid`) from `users_temp.csv`; real users keep
their name, email and active flag (fixed 2026-11-27: earlier runs re-activated and renamed real users).

## 3b. Park records of inactive owners (user decision 2026-11-27)

From `backend/`, once the user list and active flags are final (dry run first):

```
python -m scripts.park_inactive_owner_records
python -m scripts.park_inactive_owner_records --commit
```

Open opportunities owned by an inactive user go **on hold** (new hold reason "Owner inactive"; Resume after
reassigning); open leads owned by an inactive user are **disqualified** as Unqualified (final). Each change is in the
record's change log, and account lifecycle statuses are recalculated. A one-off clean-up: deactivating a user later
does not park anything automatically. Done on `dev.db` on 2026-11-27: 833 opportunities held, 10,100 leads
disqualified, 3,238 accounts changed lifecycle (backup `backend/dev.db.bak-before-park`).

## 3c. Opportunity line items and revenue terms (decision 2026-11-27; dry run first)

Step 2 already put each opportunity's header SBU (and Service Offering, else "Unassigned") on its lines, giving an
opportunity without lines one line worth its value; `db/add_split_leads_opportunities.sql` added the Product
classification, retired Practice and added the revenue streams and payment terms. From `backend/`:

```
python -m scripts.import_salesforce line-items --source D:\BCT\projects\crm\salesforce_Data ^
  --work-dir D:\BCT\projects\crm\salesforce_sqlite --as-user <admin email>
```

then the same with `--commit`. For every imported opportunity it replaces that placeholder line with the Salesforce
lines (Opportunity_Line_Item__c) and loads their revenue schedules (Revenue_Term__c); mapping in
docs/SALESFORCE_IMPORT.md. Open / on-hold opportunities are revalued to the sum of their lines; closed ones keep the
Salesforce Amount. Check `report_value_mismatch.csv` and `rejects_revenue_term.csv` in the work dir. Bookings totals
must not change; the SBU Classification Performance total must equal bookings.

## 4. Check, then drop the old tables

Open the app: Leads, Opportunities, an account's Leads / Opportunities tabs, an old `/initiatives/<id>` link, the
Pipeline & Forecast and Performance dashboards (pipeline and bookings must match the figures noted before step 1).
Only then, from `db/`:

```
psql -d crmpulse -f drop_sales_initiatives.sql
```

Until this step the old tables are the rollback: restore the dump from step 0 and redeploy the previous build.
