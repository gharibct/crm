# Ask CRMpulse: supported questions (decided 2026-12-11; build spec: docs/AI_ASSISTANT.md)

The assistant answers sales questions in natural language, by web ("Ask CRMpulse" box) first and by email later.
**The LLM only picks one question type below and fills its parameters.** The backend validates them, resolves names
to ids inside the caller's visibility scope, runs an existing service and renders a fixed summary with charts. The LLM
never sees CRM data. Every figure obeys the same scope and permission rules as the screens it comes from.

Four subject areas: **Sales** (whole deal value), **Revenue** (revenue rows), **Leads**, **Accounts**.

## 1. Shared parameters

The LLM returns words. The backend resolves them (never the LLM).

| Parameter | LLM returns | Resolved by the backend to | Default |
|---|---|---|---|
| `measure` | `sales` \| `revenue` | `Measure` / `AnalysisOutput` | `sales` (words "revenue", "billing", "recognised" → `revenue`) |
| `period` | `this_quarter`, `last_quarter`, `next_quarter`, `this_fy`, `last_fy`, `ytd`, `this_month`, `last_month`, or `{fy: "FY26-27", quarter: 2, month: 5}` | FY id, quarter, FY month from the fiscal calendar | `this_quarter` (open pipeline: close dates in the period) |
| `who` | `me` \| `my_team` \| `everyone` \| a person's name | `owner` / `manager` filter (name looked up in scope; ambiguous → ask back) | `me` for salespeople, `my_team` for managers and heads |
| `geography`, `region` | names | ids from config | none |
| `account` | name | account id (scoped search; several matches → ask back) | none |
| `classification` | e.g. `{SBU: "Digital"}`, `{Product: "..."}` | `cls:<id>:<value id>` | none |
| `lead_source`, `lead_type` | names | list value ids | none |
| `group_by` | `salesperson`, `manager`, `geography`, `region`, `account`, `quarter`, `month`, `funnel`, `lead_source`, `business_category`, a classification code | Sales/Lead Insights group key | per question type |
| `limit` | number | top N rows | 10 |

The LLM gets the lists of names it may use (geographies, regions, classification codes and values, lead sources,
lead types, funnel codes, FY labels). It does not get user, account or deal lists: those names are matched locally.

## 2. Question types

Each answer = **KPI tiles + 1–2 charts + a short table + "Open in CRMpulse" link** (the matching screen with the
same filters). Email shows the same summary with the charts as images.

### Sales and revenue (`measure` = sales | revenue)

| # | Question type | Example questions | Built on | KPI tiles | Charts / table |
|---|---|---|---|---|---|
| S1 | **Performance summary** (won) | "How much did we win this quarter?" · "Sales by region this FY" · "Revenue by SBU last quarter" · "Who are the top salespeople this year?" | `analysis.summary` (outcome=won, `output` from measure) | Won value · deals · vs same period last FY (%) · target achievement % (when targets apply) | Bar by `group_by` (with target marker) · column by quarter |
| S2 | **Pipeline** (open) | "What's in my pipeline this quarter?" · "Commit vs best case for my team" · "Pipeline for Acme" | `analytics.pipeline_dashboard` | Open value · weighted · deals · coverage (pipeline ÷ remaining target) | Stacked bar by funnel (L1 / L2 / L3) · top 10 open deals |
| S3 | **Target vs achievement** | "Am I on target?" · "Team achievement this quarter" · "Which regions are behind target?" | `reports` `target-achievement` (targets are never summed) | Target · achieved · % · gap, per target | Bar target vs achieved by person / region · gap table |
| S4 | **Win / loss** | "How many deals did we lose last quarter and why?" · "What's our win rate this year?" | `analytics.performance_dashboard` | Won · lost (value, count) · win rate | Loss reasons bar · won vs lost by quarter |
| S5 | **Forecast** | "What's the forecast for next quarter?" · "Expected revenue by quarter" | `reports` `quarterly-forecast` (open revenue by quarter of its revenue date) | Open gross · weighted · deals for the period | Column by quarter (gross vs weighted) |
| S6 | **Deals needing attention** | "Which of my deals are stuck?" · "Deals past their close date" | `analytics.pipeline_opportunities` (attention=true) | Count per flag (no next step, past close, stale, long open) | Deal table with flags |
| S7 | **Top deals** | "Top 10 deals closing this quarter" · "Biggest wins this year" | `analysis.records` (sort -amount) | Total of the listed deals | Deal table |

### Leads

| # | Question type | Example questions | Built on | KPI tiles | Charts / table |
|---|---|---|---|---|---|
| L1 | **Lead summary** | "How many leads did we get this quarter?" · "Leads by source this year" · "New leads for Ravi" | `lead_analysis.summary` | Leads · vs same period last FY | Bar by `group_by` (source / type / salesperson) · column by month or quarter |
| L2 | **Lead conversion** | "What's our lead conversion rate?" · "How many leads were disqualified?" | `analytics.lead_funnel` | Open · converted · disqualified · conversion % · avg days in stage | Funnel bars by lead stage · donut of status |
| L3 | **Leads needing attention** | "Which leads need follow-up?" | `leads.attention_conditions` | Count | Lead table with reasons |

### Accounts

| # | Question type | Example questions | Built on | KPI tiles | Charts / table |
|---|---|---|---|---|---|
| A1 | **Account snapshot** | "Tell me about Acme" · "How is Acme doing?" | `accounts.account_figures(by_fy=True)` + scoped open deals and leads | Customer value · won this FY · open pipeline · weighted · open orders · last interaction · contacts | Order value by FY column · open deals table |
| A2 | **Top accounts** | "Top 10 accounts by won value this year" · "Which accounts have the biggest pipeline?" | S1 / S2 with `group_by=account` | As S1 / S2 | Bar by account |
| A3 | **Accounts needing attention** | "Which of my accounts have gone quiet?" · "Accounts with no key contact" | `accounts.attention_details` | Count per reason | Account table with reasons |

### Overall

| # | Question type | Example questions | Built on | Output |
|---|---|---|---|---|
| H1 | **My summary** | "How am I doing?" · "Give me my weekly summary" | `home.summary` | The Home page figures (quarter, deals, tasks, waiting, quiet accounts) as tiles |

## 3. Not supported (the assistant says so and shows example questions)

- Changing data (create, update, log activity). Later phase, with confirmation.
- Free-form opinion or advice ("why is Acme slipping?", "what should I do next?").
- Predictions beyond the existing forecast categories.
- Anything outside the caller's visibility; such names are reported as "not found", never "no access".
- More than one question type per message: the assistant answers the first and suggests the rest.

## 4. Answer rules

- One summary sentence built from a template, e.g. "Your team won USD 1.2M in Q3 FY26-27, 18% above Q3 last year."
- Values in the reporting currency, compact (`1.2M`); dates via the standard format.
- Every answer states its filters ("Q3 FY26-27 · My team · Sales value · Won") so the user can see what was understood.
- No data → `EmptyState` text with the filters. Ambiguous name → "Did you mean …?" with choices.
- Web charts use Recharts with the theme tokens; email charts are rendered server-side as PNG.

## 5. Decisions (2026-12-11)

1. Default `measure`: **sales**; "revenue" / "billing" in the question switches to revenue.
2. Default period: **this quarter**.
3. S5 Forecast: **not in the first release** (S2 Pipeline covers it).
4. Email answers attach the table as **Excel when it has more than 10 rows**.
5. First release: **S1, S2, S3, L1, A1, H1**. The others follow as new handlers on the same core.
6. *Build decisions (user, 2026-12-12; Phase 1 built):*
   - **S1 target tile**: "Target achievement %" shows only when exactly one row of the answer carries a target.
   - **S3 monthly targets**: a target set per month is merged per dimension and value (that value's months added up)
     for the period asked; different values or dimensions are never summed.
   - **A1 accounts**: any non-hidden account can be named, as on the Accounts screen (accounts are shared reference
     data); the open deals and open leads shown use the caller's opportunity and lead visibility.
   - **"Open in CRMpulse" links** use the URL filters the screens already keep (`hooks/use-url-filter.ts`); no new
     helper. Sales / Revenue Pipeline have no owner filter (decision 2026-12-11), so their link opens the caller's
     whole visible pipeline with the other filters.
