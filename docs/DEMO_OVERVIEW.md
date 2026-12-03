# CRMpulse V1: Demo Overview (plain English)

## Small intro

CRMpulse is a sales tool. It keeps all customer information and all sales deals in one place, so that a company can answer three questions:

1. **What is our pipeline?** (what deals might we win?)
2. **What are we doing with customers?** (meetings, calls, tasks)
3. **Are we meeting our targets?** (are we selling enough this quarter?)

The demo follows one story. An Administrator sets up the system. The Sales Head adds a new customer (Emirates Logistics Hub) and takes a deal from first contact to Closed Won. A Presales person does a task, Finance confirms the order, and leadership checks targets, dashboards and reports. At the end we show that each role sees different data.

**Words used in this tool**

| Word | Meaning |
|---|---|
| Account | A customer company |
| Contact | A person at that company |
| Sales Initiative | One sales deal, tracked from first contact to win or loss |
| Stage / Sub-stage | How far along the deal is |
| Probability | Chance of winning the deal, in % |
| Pipeline | All the open deals not yet won or lost |
| Target | The sales amount a person or area is expected to reach |

---

## Demo topic 1: Setup (Administrator)

**Administration screen**: the control room where the company adjusts how the tool works.

- **Stages and probabilities:** the steps every deal goes through, each with a win chance. Full list below.
- **Configurable lists:** drop-down choices the company can edit (for example, add a new "Loss Reason"). Full lists below.
- **Financial years:** FY25-26, FY26-27 (current), FY27-28. Each runs April to March.
- **Currencies:** every currency has a rate to USD (USD 1, INR 0.012, AED 0.2723, SAR 0.2667, OMR 2.6). Dashboards show everything in USD.
- **Settings:** company name, how many months of silence make a customer "Dormant" (6), who may override a probability, and who may plan targets.

### The stages (exact list)

Every deal has one of 3 **Main Statuses**: Prospect, Lead or Opportunity. Inside each is a list of **sub-stages**.

| # | Main status | Sub-stage | Win chance | Funnel code |
|---|---|---|---|---|
| 1 | Prospect | Identified | 5% | none |
| 2 | Prospect | Initial Contact | 5% | none |
| 3 | Prospect | Engaged | 10% | none |
| 4 | Lead | Active Dialogue | 10% | none |
| 5 | Lead | Qualification | 15% | none |
| 6 | Lead | Qualified | 20% | none |
| 7 | Opportunity | Opportunity Identification | 20% | L3 |
| 8 | Opportunity | Client Meeting / Scope Discussion | 25% | L3 |
| 9 | Opportunity | Solution Development | 35% | L3 |
| 10 | Opportunity | Proposal Preparation | 50% | L2 |
| 11 | Opportunity | Proposal Submission | 60% | L2 |
| 12 | Opportunity | Commercial Negotiation | 75% | L1 |
| 13 | Opportunity | Contract Finalization | 90% | L1 |
| 14 | Opportunity | Closed Won | 100% | L0 |
| 15 | Opportunity | Closed Won – Extension | 100% | L0-X |
| 16 | Opportunity | Closed Lost | 0% | Lost |

**Funnel codes in simple words:** L3 = early, L2 = middle, L1 = nearly closed (counted as "Commit" in the forecast), L0 = won, L0-X = won as an extension of existing business.

### The configurable lists (exact lists)

| List | Values |
|---|---|
| Loss Reasons | Price / commercial; Lost to competitor; No budget; No decision / deferred; Scope mismatch |
| Activity Types | Customer / Prospect Visit; Phone Call; Virtual Meeting; Email; Messaging; Internal Meeting; Event / Conference; Other |
| Activity Purposes | Introduction; Discovery / Requirements; Solution Presentation; Proposal Discussion; Negotiation; Relationship Building; Follow-up; Internal Review |
| Lead Sources | Website; Referral; Event / Conference; Partner; Cold Outreach; LinkedIn; Inbound Call |
| Lead Types | Existing Account New Lead; Green Field Lead |
| Business Categories | Existing Customer – Existing Business; Existing Customer – New Business; New Customer – New Business |
| Contribution Roles | Presales Lead; Solution Architect; Delivery Lead; Co-Seller; Bid Manager; Finance Reviewer |
| Contact Roles | Decision Maker; Influencer; Technical Evaluator; Commercial Contact; Primary Contact; Other |
| Account Types | Government; Private; PSU |
| Hold Reasons | Customer deferred; Budget not available; Other |
| Sales Item Categories | Hardware; Software Licenses; Professional Services; Support; Subscriptions; Other |
| Revenue Streams | One-time; Recurring |
| Departments (for contacts) | IT; Business; Finance; Procurement; Operations; Other |
| Task quick-picks | Prepare commercial proposal; Credit check; Contract redlines; Solution architecture review; Send meeting minutes; Update BoQ; Arrange reference call |

Note: only "Internal Meeting" does not count as customer interaction. The other Activity Types do.

### The roles (exact list)

Administrator, Sales Head, Sales Manager, Salesperson, Presales, Delivery, Finance, Legal.

**Users and Sales Structure**
- **Users:** the people allowed in. Nobody is created automatically on first sign-in; an administrator adds them first.
- **Sales Teams:** groups of salespeople with a manager. A person in two teams must pick which team gets credit for a deal.
- **Geographies and Regions:** the map of the business, for example Middle East > UAE, Oman, Saudi Arabia. Each has a Head.
- **Sales Classifications:** labels put on each deal: **SBU** (mandatory), **Practice**, **Offering** (its choices depend on the Practice), **Technology**, **Vertical** (the customer's industry).

---

## Demo topic 2: Customers (Sales Head)

**Accounts**
- **Duplicate check:** typing a name like "ABC Bank LLC" warns that "ABC Bank" already exists. Suffixes like LLC and Ltd are ignored; the same phone or website also matches.
- **New account:** name, type, owner, location, industry, phone, website, currency, address, strategic flag. It gets a code like ACC-2026-0001.
- **Approval:** a new account is **Fresh**. Only **Approved** accounts can be used on a deal. Use the ⋯ menu > "Change status". The reason is kept in "Change history".
- **Account life stages:** Prospect, Lead, Opportunity, Customer (Customer is permanent once a deal is won).

**Contacts**
- People at the customer, with job title, department, email, mobile and their role (for example Decision Maker).
- A business email can only be used once. A contact belongs to one account for life; a person who changes company becomes a new contact.

**Attachments:** upload files such as an NDA to an account.

---

## Demo topic 3: Sales Initiative lifecycle (Sales Head)

A **Sales Initiative** is one deal. Key features, in the order they are shown:

| Feature | In a few words |
|---|---|
| Create | Pick the account, name, stage, owner, value, and classifications (SBU is mandatory). Some fields sit in the collapsed section "Classification, team & notes". |
| Contacts tab | Link the customer's people to the deal and their role in it. |
| Contributors | Colleagues (for example Presales) who can see the deal but get no sales credit and cannot edit it. |
| Change stage | Move the deal forward with a date and remarks. The win chance updates automatically. The date cannot be in the future. |
| Qualification (BANT) | To become an Opportunity, you must record Budget, Authority, Need and Timeline. Without the Need, the move is blocked. |
| Line items | The products and services in the deal. Their total replaces the rough estimate. Delete a row, then Save line items. |
| Required-from-here rule | From "Proposal Preparation", an expected close date is required. |
| Probability override | Authorised roles can change the win chance if they give a reason. |
| Backward move | Going back a stage needs a written justification. |
| Hold / Resume | Pause a deal with a reason and an expected restart date. It leaves the active pipeline until resumed. |
| Split / duplicate | Move some line items into a new, separate deal. History up to the split is shared. |
| Closed Lost | Needs a Loss Reason. The deal becomes read-only. |
| Closed Won | Deal is locked, a draft Customer Order is created automatically, and the owner, team manager and Sales Heads are notified. The account becomes a Customer. |
| Follow-on initiative | After a win, record new business on the same customer. |
| Discontinue | Stop a deal that will not go ahead, with a reason (for example Not Interested). |
| Stage history and Audit | Every move and every field change is recorded: who, when, from what to what. |
| Views | List (search, filter, sort, Excel export), Kanban board, and Sales Funnel (L3 / L2 / L1 / L0 / L0-X). |

---

## Demo topic 4: Activities and Tasks

- **Activity:** a record of something done with a customer (visit, call, email). It updates the account's "Last interaction", which keeps it **Active** (no contact for 6 months makes it **Dormant**). The creator can edit or delete it for 7 days; after that it is locked.
- **Task:** a to-do assigned to a colleague from an activity, with a due date. Statuses: Not Started, In Progress, Completed (final).
- **Notifications:** the bell icon alerts people when a task or deal is assigned, or a deal is won.
- **Task filters:** "Assigned to me", My open, My overdue (overdue rows are highlighted).

---

## Demo topic 5: Customer Orders (Finance)

- A **Draft order** appears automatically when a deal is won.
- Finance confirms it by entering the customer PO number, the order date, the value and the expected completion date. The status becomes **Open**. The PO number is required.
- The order value is independent of the deal's booking value.
- **Historical orders** can be registered for past business, with no linked deal.
- **Account 360:** one page per customer showing total customer value, open orders, first and last order, customer since, last won deal, and order value by year.

---

## Demo topic 6: Sales Targets (Sales Head)

- Set a sales **target** per financial year and quarter for a salesperson, a geography, a region or a classification (for example SBU).
- The tool shows **achievement** (what has been won), Achievement %, and the variance.
- Targets are judged separately and overlapping targets are never added together.
- Editing a target keeps a **revision history** (old to new values, no approval step). The annual figure is the sum of the 4 quarters.
- Only roles allowed to plan targets can edit; others see it read-only.

---

## Demo topic 7: Dashboards (Sales Head)

**Pipeline and Forecast**
- Open pipeline, weighted pipeline (value × win chance), number of open opportunities. On-hold and discontinued deals are excluded.
- Charts: Sales Funnel, deals by stage, forecast by quarter, pipeline ageing (0-30, 31-60, 61-90, over 90 days), pipeline by sales owner and geography, top opportunities.
- Click any bar to open the matching list of deals. Filters recalculate everything.

**Sales Performance**
- Booking achievement, target, achievement %, variance, won, lost, win rate, average deal size.
- Charts: booking trend, target vs achievement, salesperson and team performance, won vs lost, and loss-reason analysis.
- If no target exists for a filter combination, the target shows N/A.

---

## Demo topic 8: Reports

15 ready-made reports, all exportable to Excel:

| Group | Reports |
|---|---|
| Sales Management | Sales Initiative Register |
| Pipeline & Forecast | Open Opportunity Pipeline; Sales Funnel Report; Pipeline Ageing Report; Quarterly Sales Forecast |
| Performance | Closed Won Bookings; Closed Lost Analysis; Salesperson Performance; Sales Team Performance; Geography / Region Performance; Sales Classification Performance |
| Targets | Sales Target vs Achievement |
| Activities & Tasks | Sales Activities Report; Task Status Report |
| Customer Orders | Customer Order Register Report |

---

## Demo topic 9: Security and visibility

Each person sees only what their role allows.

| Role | What they see and can do |
|---|---|
| Administrator | Everything, including setup. The only role that deletes accounts. |
| Sales Head | Every deal; can plan any target. |
| Sales Manager | Their teams' deals and their geography; can change account status and reassign owners; plans targets for their teams. |
| Salesperson | Only their own deals and those they contribute to. Customers and contacts are shared. Cannot change account status. |
| Presales / Delivery / Legal | Contribute to deals (read-only) and work on assigned tasks. |
| Finance | Maintains customer orders; contributes to deals; works on tasks. |

Opening a deal you are not allowed to see shows "Not found", so nobody can guess other records.

---

## Demo time

About 80 minutes (90 with Q&A). A 30-minute version covers: setup stages and structure, creating and approving an account, one contact, the deal lifecycle, one activity, one order, both dashboards and role visibility.

Source: `docs/DEMO_SCRIPT.txt`. Stage and list values are the deployment defaults from `db/seed_deployment.sql`; the demo database may add extra values (for example the Loss Reason "Delivery timeline not acceptable" and the Vertical "Logistics" added live).
