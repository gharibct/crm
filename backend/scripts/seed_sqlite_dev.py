"""Dev seed for local SQLite: baseline configuration plus an interconnected demo
dataset for an IT services company (users and org, five business dimensions,
accounts, contacts, ~43 opportunities across won / lost / open stages, FY targets,
leads, sales interests, activities and tasks).

Uses the ORM (not SQL) so it is portable and ids/timestamps are filled in Python.
Deterministic (fixed random seed). Not idempotent: delete dev.db and rerun
bootstrap_sqlite + this script for a clean slate.

Run from backend/: python -m scripts.seed_sqlite_dev
"""

import asyncio
import random
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4

from app.core.db import AsyncSessionLocal
from app.models.config import AppSettings, Currency, Dimension, DimensionValue, FinancialYear
from app.models.customers import Account, Contact, Lead, SalesInterest, SalesInterestHistory
from app.models.engagement import Activity, Task
from app.models.opportunity import Opportunity, OpportunityContributor, OpportunityDimensionValue, OpportunityStageHistory
from app.models.org import OrgUnit, OrgUnitMember
from app.models.sequences import IdSequence
from app.models.target import Target, TargetDimensionValue
from app.models.users import User
from app.schemas.enums import LookupCategory, RoleCode
from scripts.baseline import STAGES, seed_baseline

R = RoleCode
USERS = [  # key, name, title, role
    ("meera", "Meera Krishnan", "CRM Administrator", R.ADMIN),
    ("arvind", "Arvind Rao", "Chief Sales Officer", R.SALES_HEAD),
    ("suresh", "Suresh Menon", "Sales Director – India", R.SALES_MANAGER),
    ("anita", "Anita Desai", "Head – Strategic Accounts India", R.SALES_MANAGER),
    ("khalid", "Khalid Rahman", "Sales Director – Middle East", R.SALES_MANAGER),
    ("kevin", "Kevin Lim", "Sales Director – APAC", R.SALES_MANAGER),
    ("rajesh", "Rajesh Kumar", "Senior Account Manager", R.SALESPERSON),
    ("priya", "Priya Sharma", "Account Manager", R.SALESPERSON),
    ("sneha", "Sneha Nair", "Account Manager", R.SALESPERSON),
    ("vikram", "Vikram Iyer", "Strategic Account Director", R.SALESPERSON),
    ("ananya", "Ananya Reddy", "Strategic Account Manager", R.SALESPERSON),
    ("ahmed", "Ahmed Al-Mansoori", "Senior Account Manager", R.SALESPERSON),
    ("fatima", "Fatima Al-Zahra", "Strategic Account Manager", R.SALESPERSON),
    ("omar", "Omar Haddad", "Account Manager", R.SALESPERSON),
    ("daniel", "Daniel Tan", "Account Manager", R.SALESPERSON),
    ("meilin", "Mei Lin Wong", "Account Manager", R.SALESPERSON),
    ("ravi", "Ravi Shankar", "Presales Architect", R.PRESALES),
    ("john", "John Mathew", "Delivery Manager", R.DELIVERY),
    ("neha", "Neha Gupta", "Finance Controller", R.FINANCE),
    ("lakshmi", "Lakshmi Pillai", "Legal Counsel", R.LEGAL),
]

ORG = [  # key, name, code, parent, managers, members
    ("global", "Global Sales", "GS", None, ["arvind"], []),
    ("india", "India Sales", "IN", "global", ["suresh"], []),
    ("in-ent", "Enterprise Sales", "IN-ENT", "india", ["suresh"], ["rajesh", "priya", "sneha"]),
    ("in-sa", "Strategic Accounts", "IN-SA", "india", ["anita"], ["vikram", "ananya"]),
    ("me", "Middle East Sales", "ME", "global", ["khalid"], []),
    ("me-ent", "Enterprise Sales", "ME-ENT", "me", ["khalid"], ["ahmed", "omar", "rajesh"]),
    ("me-sa", "Strategic Accounts", "ME-SA", "me", ["khalid"], ["fatima", "omar"]),
    ("apac", "APAC Sales", "APAC", "global", ["kevin"], ["daniel", "meilin"]),
]

DIMENSIONS = [  # name, description, mandatory, values
    ("Geography", "Commercial geography of the deal", True, ["India", "Middle East", "APAC"]),
    ("Region", "Country / sub-region of delivery", True, ["UAE", "Oman", "Saudi Arabia", "India South", "India North", "Singapore", "Malaysia"]),
    ("Vertical", "Customer industry vertical", True, ["Banking", "Energy", "Manufacturing", "Healthcare", "Retail"]),
    ("Service Line", "Primary service line delivering the solution", True, ["AI & Data", "Cybersecurity", "Cloud", "Application Services", "Managed Services"]),
    ("Pillar", "Strategic business pillar", False, ["Digital", "Infrastructure", "Data & AI", "Enterprise Applications"]),
]

ACCOUNTS = [  # key, name, geography, region, vertical, city
    ("abc", "ABC Bank", "Middle East", "UAE", "Banking", "Dubai"),
    ("gnb", "Gulf National Bank", "Middle East", "Saudi Arabia", "Banking", "Riyadh"),
    ("oec", "Oman Energy Corporation", "Middle East", "Oman", "Energy", "Muscat"),
    ("rpc", "Riyadh Petrochemicals", "Middle East", "Saudi Arabia", "Energy", "Jubail"),
    ("anr", "Al Noor Retail Group", "Middle East", "UAE", "Retail", "Abu Dhabi"),
    ("dlg", "Desert Industrial Holdings", "Middle East", "Oman", "Manufacturing", "Sohar"),
    ("bsw", "Bharat Steel Works", "India", "India North", "Manufacturing", "Jamshedpur"),
    ("dml", "Deccan Manufacturing Ltd", "India", "India South", "Manufacturing", "Hyderabad"),
    ("ifc", "Indus Finance Corporation", "India", "India North", "Banking", "Mumbai"),
    ("shc", "Sundaram Healthcare", "India", "India South", "Healthcare", "Chennai"),
    ("kvp", "Kaveri Pharma", "India", "India South", "Healthcare", "Bengaluru"),
    ("lri", "Lotus Retail India", "India", "India North", "Retail", "Gurugram"),
    ("smb", "Singapore Metro Bank", "APAC", "Singapore", "Banking", "Singapore"),
    ("phs", "Pacific Health Systems", "APAC", "Malaysia", "Healthcare", "Kuala Lumpur"),
    ("sep", "Straits Energy Pte Ltd", "APAC", "Singapore", "Energy", "Singapore"),
]

GEO_OWNERS = {
    "India": ["priya", "sneha", "vikram", "ananya"],
    "Middle East": ["ahmed", "fatima", "omar"],
    "APAC": ["daniel", "meilin"],
}

CONTACTS = [
    ("Sameer Al-Hashimi", "CIO"), ("Layla Nasser", "Head of Digital"), ("Faisal Al-Qahtani", "CTO"), ("Hamad Al-Busaidi", "IT Director"),
    ("Yousef Al-Otaibi", "VP Operations"), ("Mariam Khalifa", "Head of Procurement"), ("Saif Al-Rawahi", "Plant IT Head"), ("Amit Verma", "CIO"),
    ("Kavitha Rao", "Head of IT"), ("Rohit Malhotra", "Chief Digital Officer"), ("Lakshmi Narayanan", "CISO"), ("Arjun Patel", "Head of Data"),
    ("Deepa Krishnan", "VP IT"), ("Tan Wei Ming", "CTO"), ("Nur Aisyah", "IT Director"), ("Jason Ong", "Head of Infrastructure"),
    ("Hassan Al-Farsi", "CFO"), ("Pooja Agarwal", "Procurement Manager"), ("Vivek Bansal", "Head of Applications"), ("Noura Al-Suwaidi", "Head of Retail Tech"),
    ("Karthik Subramanian", "Enterprise Architect"), ("Ibrahim Saleh", "Head of Security"), ("Michelle Lee", "Head of Analytics"), ("Sanjay Gupta", "IT Manager"),
    ("Rashid Al-Mazrouei", "Chief Risk Officer"),
]

SERVICES = {
    "AI & Data": (["GenAI Customer Service Assistant", "Enterprise Data Lake Modernization", "Fraud Analytics Platform", "Predictive Maintenance Analytics", "Data Governance Program"], ["Data & AI", "Digital"]),
    "Cybersecurity": (["SOC-as-a-Service", "Zero Trust Network Rollout", "Identity & Access Management Revamp", "OT Security Assessment"], ["Infrastructure", "Digital"]),
    "Cloud": (["Azure Landing Zone & Migration", "Hybrid Cloud Consolidation", "SAP on Cloud Migration", "DR on Cloud"], ["Infrastructure", "Digital"]),
    "Application Services": (["Core Platform Integration", "Customer Portal Rebuild", "Mobile App Modernization", "ERP Upgrade & Rollout"], ["Digital", "Enterprise Applications"]),
    "Managed Services": (["Infrastructure Managed Services Renewal", "24x7 Application Support", "End-user Computing Services"], ["Infrastructure", "Enterprise Applications"]),
}

# Outcome plan: (stage, close date). FY = April–March; FY26-27 is current.
PLAN = [
    *[("Closed Won", d) for d in ["2025-11-18", "2026-01-22", "2026-03-12", "2026-04-24", "2026-05-15", "2026-06-20", "2026-06-28",
                                  "2026-07-10", "2026-08-05", "2026-08-29", "2026-09-24", "2026-10-06", "2026-10-15", "2026-10-21"]],
    *[("Closed Lost", d) for d in ["2026-02-10", "2026-05-28", "2026-07-30", "2026-09-08", "2026-10-12"]],
    *[("Negotiation", d) for d in ["2026-11-20", "2026-12-15", "2027-01-25", "2026-12-30"]],
    *[("Proposal", d) for d in ["2026-11-28", "2026-12-20", "2027-02-15", "2027-03-10", "2027-01-30"]],
    *[("Solutioning", d) for d in ["2027-01-18", "2027-02-28", "2027-03-25", "2027-05-20", "2027-04-30"]],
    ("Qualification", "2027-03-15"), ("Qualification", "2027-06-10"), ("Qualification", None), ("Qualification", "2027-02-20"),
    ("Prospecting", None), ("Prospecting", "2027-07-15"), ("Prospecting", None), ("Prospecting", "2027-05-05"), ("Qualification", "2026-12-28"),
]
ACCOUNT_CYCLE = ["bsw", "ifc", "oec", "abc", "shc", "gnb", "smb", "dml", "anr", "kvp", "rpc", "lri", "phs", "dlg", "sep"]
OPEN_ORDER = ["Prospecting", "Qualification", "Solutioning", "Proposal", "Negotiation"]
LOSS_REASONS = ["Price / commercial", "Lost to competitor", "No budget", "No decision / deferred", "Scope mismatch"]

TODAY = date.today()


def _d(s: str | None) -> date | None:
    return date.fromisoformat(s) if s else None


def _at(d: date, hour: int = 10, minute: int = 0) -> datetime:
    return datetime.combine(d, time(hour, minute), tzinfo=UTC)


async def main() -> None:
    rnd = random.Random(20261026)
    async with AsyncSessionLocal() as db:
        base = await seed_baseline(db, company_name="Nexus Technologies")
        now = datetime.now(UTC)
        lk = lambda cat, label: base.lookups[(cat, label)]  # noqa: E731

        for code, symbol, rate in [("USD", "$", 83.5), ("AED", "AED ", 22.7), ("SAR", "SAR ", 22.2), ("OMR", "OMR ", 216.9)]:
            db.add(Currency(id=uuid4(), code=code, symbol=symbol, rate_to_base=rate, is_active=True))
        fys = {}
        for label, start in [("FY25-26", 2025), ("FY26-27", 2026), ("FY27-28", 2027)]:
            fy = FinancialYear(id=uuid4(), label=label, start_date=date(start, 4, 1), end_date=date(start + 1, 3, 31), is_active=True)
            db.add(fy)
            fys[label] = fy.id
        await db.flush()
        settings = await db.get(AppSettings, base.settings_id)
        settings.current_fy_id = fys["FY26-27"]

        users: dict[str, UUID] = {}
        for key, name, title, role in USERS:
            user = User(
                id=uuid4(), ldap_username=key, full_name=name, job_title=title,
                email=f"{key}@example.com", role_id=base.roles[role], is_active=True, created_at=now, updated_at=now,
            )
            db.add(user)
            users[key] = user.id

        units: dict[str, UUID] = {}
        for key, name, code, parent, managers, members in ORG:
            unit = OrgUnit(id=uuid4(), name=name, code=code, parent_id=units.get(parent), description=None, is_active=True, created_at=now, updated_at=now)
            db.add(unit)
            units[key] = unit.id
            await db.flush()
            for m in managers:
                db.add(OrgUnitMember(id=uuid4(), org_unit_id=unit.id, user_id=users[m], member_role="MANAGER"))
            for m in members:
                db.add(OrgUnitMember(id=uuid4(), org_unit_id=unit.id, user_id=users[m], member_role="MEMBER"))
        members_of = {key: members for key, *_, members in ORG}

        dims: dict[str, UUID] = {}
        values: dict[tuple[str, str], UUID] = {}
        for order, (name, desc, mandatory, labels) in enumerate(DIMENSIONS, start=1):
            dim = Dimension(id=uuid4(), name=name, description=desc, sort_order=order, is_active=True, is_mandatory=mandatory)
            db.add(dim)
            dims[name] = dim.id
            await db.flush()
            for i, label in enumerate(labels, start=1):
                value = DimensionValue(id=uuid4(), dimension_id=dim.id, label=label, sort_order=i, is_active=True)
                db.add(value)
                values[(name, label)] = value.id

        accounts: dict[str, UUID] = {}
        acc_info = {}
        for key, name, geo, region, vertical, city in ACCOUNTS:
            domain = "".join(ch for ch in name.lower().split(" ")[0] if ch.isalpha())
            phone = "+91 22 4000 1000" if geo == "India" else "+65 6200 1000" if geo == "APAC" else "+971 4 300 1000"
            owner = GEO_OWNERS[geo][len(name) % len(GEO_OWNERS[geo])]
            acc = Account(
                id=uuid4(), name=name, industry=vertical, geography=geo, owner_id=users[owner], email=f"info@{domain}.com",
                phone=phone, city=city, remarks=None, created_at=now, updated_at=now,
            )
            db.add(acc)
            accounts[key] = acc.id
            acc_info[key] = (name, geo, region, vertical, owner, domain, phone)
        await db.flush()

        contacts: dict[str, list[UUID]] = {}
        for i, (name, designation) in enumerate(CONTACTS):
            key = ACCOUNTS[i % len(ACCOUNTS)][0]
            domain, phone = acc_info[key][5], acc_info[key][6]
            c = Contact(
                id=uuid4(), account_id=accounts[key], name=name, designation=designation,
                email=f"{'.'.join(name.lower().replace('-', ' ').split())}@{domain}.com", phone=phone.replace("1000", str(2000 + i)),
                remarks=None, created_at=now, updated_at=now,
            )
            db.add(c)
            contacts.setdefault(key, []).append(c.id)
        await db.flush()

        stage_prob = {name: prob for name, prob, *_ in STAGES}
        opps: list[tuple[Opportunity, str, str]] = []  # (opp, account key, stage name)
        used: set[str] = set()
        services = list(SERVICES)
        for i, (stage_name, close) in enumerate(PLAN):
            acc_key = ACCOUNT_CYCLE[i % len(ACCOUNT_CYCLE)]
            acc_name, geo, region, vertical, *_ = acc_info[acc_key]
            service = services[(i * 3 + int(rnd.random() * 2)) % len(services)]
            names, pillars = SERVICES[service]
            short = " ".join(acc_name.split(" ")[:2])
            name = f"{short} – {rnd.choice(names)}"
            while name in used:
                name = f"{short} – {rnd.choice(names)} Ph {2 + int(rnd.random() * 2)}"
            used.add(name)
            pillar = "Digital" if vertical == "Banking" and geo == "Middle East" and i % 2 == 1 else rnd.choice(pillars)
            # Rajesh sells across geographies: no territory restriction.
            owner = "rajesh" if i % 6 == 1 else rnd.choice(GEO_OWNERS[geo])
            crore = round((0.4 + rnd.random() * rnd.random() * 6.5) * 20) / 20
            inr = crore * 1e7
            currency = "AED" if geo == "Middle East" and rnd.random() < 0.35 else "USD" if geo == "APAC" and rnd.random() < 0.5 else "INR"
            rate = {"AED": 22.7, "USD": 83.5}.get(currency, 1)
            value = inr if currency == "INR" else round(inr / rate / 1000) * 1000
            closed = stage_name in ("Closed Won", "Closed Lost")
            close_date = _d(close)
            anchor = close_date if closed else TODAY
            life = 60 + int(rnd.random() * 160)
            created = anchor - timedelta(days=life)
            prefix = {"india": "in-", "middle east": "me", "apac": "apac"}[geo.lower()]
            unit_key = next(
                (k for k, *_ in ORG if owner in members_of[k] and k.startswith(prefix)),
                next(k for k, *_ in ORG if owner in members_of[k]),
            )
            overridden = not closed and i % 9 == 4
            prob = min(95, stage_prob[stage_name] + 15) if overridden else stage_prob[stage_name]
            opp = Opportunity(
                id=uuid4(), code=f"OPP-2026-{i + 1:04d}", name=name, account_id=accounts[acc_key], owner_id=users[owner],
                org_unit_id=units[unit_key], value=value, currency=currency, expected_close_date=close_date,
                stage_id=base.stages[stage_name], probability=prob, probability_overridden=overridden,
                probability_justification="Verbal commitment from customer CIO; budget already approved." if overridden else None,
                description=f"{service} engagement for {acc_name}.", remarks=None,
                loss_reason_id=lk(LookupCategory.LOSS_REASON, LOSS_REASONS[i % 5]) if stage_name == "Closed Lost" else None,
                loss_notes="Customer chose an alternative proposal." if stage_name == "Closed Lost" else None,
                closed_date=close_date if closed else None, lead_id=None, sales_interest_id=None, created_by=users[owner],
                created_at=_at(created, 9), updated_at=_at(close_date if closed else created, 15),
            )
            db.add(opp)
            await db.flush()
            for dim_name, label in [("Geography", geo), ("Region", region), ("Vertical", vertical), ("Service Line", service), ("Pillar", pillar)]:
                db.add(OpportunityDimensionValue(id=uuid4(), opportunity_id=opp.id, dimension_id=dims[dim_name], value_id=values[(dim_name, label)]))
            if i % 3 == 0:
                db.add(OpportunityContributor(id=uuid4(), opportunity_id=opp.id, user_id=users["ravi"], contributor_role="Presales Lead"))
            elif i % 4 == 1:
                db.add(OpportunityContributor(id=uuid4(), opportunity_id=opp.id, user_id=users["john"], contributor_role="Delivery Lead"))
            # Stage history walks the open stages up to the current (or a random point for lost deals).
            reach = len(OPEN_ORDER) - 1 if stage_name == "Closed Won" else 1 + int(rnd.random() * 3) if stage_name == "Closed Lost" else OPEN_ORDER.index(stage_name)
            steps = reach + 1 + (1 if closed else 0)
            span = life if closed else max(10, life - 5)
            prev = None
            for s in range(reach + 1):
                eff = created + timedelta(days=span * s // steps)
                db.add(OpportunityStageHistory(
                    id=uuid4(), opportunity_id=opp.id, from_stage_id=prev, to_stage_id=base.stages[OPEN_ORDER[s]], effective_date=eff,
                    probability=stage_prob[OPEN_ORDER[s]], note="Opportunity created" if s == 0 else None, changed_by=users[owner],
                    recorded_at=_at(eff, 10),
                ))
                prev = base.stages[OPEN_ORDER[s]]
            if closed:
                db.add(OpportunityStageHistory(
                    id=uuid4(), opportunity_id=opp.id, from_stage_id=prev, to_stage_id=base.stages[stage_name], effective_date=close_date,
                    probability=stage_prob[stage_name], note="PO received" if stage_name == "Closed Won" else "Customer informed decision",
                    changed_by=users[owner], recorded_at=_at(close_date, 15),
                ))
            opps.append((opp, acc_key, stage_name))
        db.add(IdSequence(id=uuid4(), entity_code="OPPORTUNITY", period_key=str(datetime.now(UTC).year), last_number=len(PLAN)))
        await db.flush()

        def target(name, crore, quarters, by="arvind", status="Published", unit=None, person=None, dim_values=()):
            t = Target(
                id=uuid4(), name=name, fy_id=fys["FY26-27"], status=status, annual=crore * 1e7,
                q1=quarters[0] * 1e7, q2=quarters[1] * 1e7, q3=quarters[2] * 1e7, q4=quarters[3] * 1e7,
                org_unit_id=units[unit] if unit else None, include_sub_units=True, salesperson_id=users[person] if person else None,
                notes=None, created_by=users[by], created_at=_at(date(2026, 3, 20)), updated_at=_at(date(2026, 3, 20)),
            )
            db.add(t)
            for dim_name, label in dim_values:
                db.add(TargetDimensionValue(id=uuid4(), target_id=t.id, dimension_id=dims[dim_name], value_id=values[(dim_name, label)]))

        target("Global Sales – FY26-27", 60, (12, 15, 18, 15), unit="global")
        target("India Sales – FY26-27", 25, (5, 6, 7, 7), by="suresh", unit="india")
        target("Middle East Sales – FY26-27", 20, (4, 5, 6, 5), by="khalid", unit="me")
        target("APAC Sales – FY26-27", 8, (1.5, 2, 2.5, 2), by="kevin", unit="apac")
        target("Rajesh Kumar – Personal Quota", 5, (1, 1.25, 1.5, 1.25), by="suresh", person="rajesh")
        target("Banking Vertical", 15, (3, 4, 4, 4), dim_values=[("Vertical", "Banking")])
        target("ME Banking Digital", 8, (1.5, 2, 2.5, 2), dim_values=[("Geography", "Middle East"), ("Vertical", "Banking"), ("Pillar", "Digital")])
        target("Cybersecurity Service Line", 10, (2, 2.5, 3, 2.5), status="Draft", dim_values=[("Service Line", "Cybersecurity")])
        await db.flush()

        # Leads
        lead_rows = [
            ("Nikhil Joshi", "Zenith Logistics India", "Head of IT", "Event / Conference", "priya", "New"),
            ("Aisha Al-Harthy", "Muscat Ports Authority", "CIO", "Partner", "ahmed", "Contacted"),
            ("Ravi Prakash", "Surya Power Ltd", "CTO", "Referral", "sneha", "Qualified"),
            ("Lim Wei Jie", "Orchid Insurance Pte", "IT Director", "Website", "daniel", "Qualified"),
            ("Salma Qureshi", "Emirates Retail Hub", "Head of Digital", "LinkedIn", "omar", "Contacted"),
            ("Arun Kumar", "Vertex Auto Components", "Plant IT Head", "Cold Outreach", "rajesh", "New"),
            ("Farah Al-Mutairi", "Najd Healthcare Group", "CIO", "Event / Conference", "fatima", "Unqualified"),
            ("Meenakshi Iyer", "Coastal Bank of India", "VP Digital Banking", "Referral", "vikram", "Qualified"),
            ("Tan Siew Ling", "Lion City Retail", "Head of eCommerce", "Website", "meilin", "New"),
            ("Karan Mehta", "Deccan Manufacturing Ltd", "CFO", "Inbound Call", "ananya", "Converted"),
        ]
        leads = []
        for i, (name, company, designation, source, owner, status) in enumerate(lead_rows):
            created = TODAY - timedelta(days=8 + i * 9)
            domain = "".join(ch for ch in company.lower().split(" ")[0] if ch.isalpha())
            notes = (
                "Budget confirmed for next FY; decision maker engaged." if status == "Qualified"
                else "No budget this year; revisit in 6 months." if status == "Unqualified" else "Initial interest captured."
            )
            lead = Lead(
                id=uuid4(), name=name, company=company, designation=designation, email=f"{name.lower().split(' ')[0]}@{domain}.com",
                phone=f"+91 98450 {10000 + i * 37}", source_id=lk(LookupCategory.LEAD_SOURCE, source), owner_id=users[owner],
                status=status, notes=notes, remarks=None, created_by=users[owner], created_at=_at(created, 9, 30), updated_at=_at(created, 9, 30),
                converted_at=_at(created + timedelta(days=12), 11) if status == "Converted" else None,
                converted_account_id=accounts["dml"] if status == "Converted" else None,
                converted_contact_id=contacts["dml"][0] if status == "Converted" else None,
            )
            db.add(lead)
            leads.append(lead)
        await db.flush()
        dml_opp = next(o for o, k, _ in opps if k == "dml")
        dml_opp.lead_id = leads[-1].id

        # Sales interests
        interest_rows = [
            ("GenAI in customer service", "abc", "Converted", "CIO wants to explore GenAI assistants for retail banking contact centre."),
            ("Data platform modernization roadmap", "ifc", "Active", "Discussing a 3-year roadmap to retire legacy warehouse."),
            ("SAP S/4HANA upgrade discussions", "bsw", "Exploring", "Early conversations about ECC end-of-support."),
            ("Hospital digital front door", "shc", "Active", "Patient app, appointment booking and tele-consult integration."),
            ("OT security posture review", "oec", "Exploring", "Interest after regional OT incidents; wants an assessment."),
            ("Loyalty platform revamp", "anr", "On Hold", "Paused until new CDO joins in Q4."),
            ("Cloud cost optimisation", "smb", "Active", "FinOps review of Azure and AWS estates."),
            ("Smart factory analytics", "dml", "Dropped", "Customer chose in-house team."),
        ]
        open_names = set(OPEN_ORDER)
        interests = []
        for i, (title, acc_key, status, description) in enumerate(interest_rows):
            owner_id = users[acc_info[acc_key][4]]
            created = TODAY - timedelta(days=30 + i * 11)
            si = SalesInterest(
                id=uuid4(), title=title, account_id=accounts[acc_key], owner_id=owner_id, description=description, status=status,
                remarks=None, created_by=owner_id, created_at=_at(created), updated_at=_at(created),
            )
            db.add(si)
            await db.flush()
            interests.append(si)
            db.add(SalesInterestHistory(id=uuid4(), interest_id=si.id, text="Sales interest created", created_by=owner_id, created_at=_at(created)))
            acc_open = [o for o, k, s in opps if k == acc_key and s in open_names and o.sales_interest_id is None]
            linked = acc_open[:2] if status == "Converted" else acc_open[:1] if status == "Active" else []
            for k, o in enumerate(linked):
                o.sales_interest_id = si.id
                db.add(SalesInterestHistory(
                    id=uuid4(), interest_id=si.id, text=f"Linked to opportunity {o.code}", created_by=owner_id,
                    created_at=_at(created + timedelta(days=14 + k * 5)),
                ))
            if status not in ("Exploring", "Active"):
                db.add(SalesInterestHistory(
                    id=uuid4(), interest_id=si.id, text=f"Status changed to {status}", created_by=owner_id,
                    created_at=_at(created + timedelta(days=25)),
                ))
        await db.flush()

        # Activities
        subjects = {
            "Customer Visit": ["On-site workshop with IT leadership", "Quarterly business review"],
            "Phone Call": ["Follow-up call on proposal", "Clarification call with procurement"],
            "Virtual Meeting": ["Solution demo", "Architecture deep-dive"],
            "Email": ["Shared revised commercials", "Sent case studies"],
            "Internal Meeting": ["Deal review with presales", "Pricing approval discussion"],
        }
        types = list(subjects)
        purposes = ["Discovery / Requirements", "Solution Presentation", "Proposal Discussion", "Negotiation", "Follow-up", "Relationship Building", "Internal Review"]
        n = 0

        def log(context_type: str, context_id: UUID, by: UUID, offset: int, k: int) -> None:
            nonlocal n
            n += 1
            kind = types[(k + n) % len(types)]
            when = TODAY + timedelta(days=offset)
            hour = 9 + (k * 3 + n) % 8
            created = (TODAY - timedelta(days=2)) if offset > 0 else when
            db.add(Activity(
                id=uuid4(), type_id=lk(LookupCategory.ACTIVITY_TYPE, kind),
                purpose_id=lk(LookupCategory.ACTIVITY_PURPOSE, purposes[(k + n) % len(purposes)]),
                subject=subjects[kind][n % 2], activity_at=_at(when, hour, 30 if n % 2 else 0), context_type=context_type,
                context_id=context_id,
                notes="Aligned on win themes, pricing guardrails and delivery model." if kind == "Internal Meeting"
                else "Customer shared priorities and timelines; agreed next steps and owners.",
                remarks=None, created_by=by, created_at=_at(created, hour, 45), updated_at=_at(created, hour, 45),
            ))

        open_opps = [o for o, _, s in opps if s in open_names]
        closed_opps = [o for o, _, s in opps if s not in open_names]
        for k, o in enumerate(open_opps[:16]):
            log("opportunity", o.id, o.owner_id, -(k * 3 + 1), k)
            if k % 2 == 0:
                log("opportunity", o.id, o.owner_id, k + 2 if k < 6 else -(k * 4 + 10), k + 1)
        for k, o in enumerate(closed_opps[:4]):
            log("opportunity", o.id, o.owner_id, -(40 + k * 10), k)
        for k, lead in enumerate(leads[:6]):
            log("lead", lead.id, lead.owner_id, -(k * 2 + 1), k)
        for k, si in enumerate(interests[:5]):
            log("interest", si.id, si.owner_id, -(k * 5 + 3), k)
        for k, acc_key in enumerate(["abc", "ifc", "smb", "oec", "shc"]):
            log("account", accounts[acc_key], users[acc_info[acc_key][4]], -(k * 6 + 2), k + 2)

        # Tasks
        task_rows = [
            ("Prepare commercial proposal", "rajesh", "Sales", 3, "High", "In Progress", "opportunity", 0),
            ("Solution architecture review", "ravi", "Presales", 2, "High", "Not Started", "opportunity", 1),
            ("Legal review of MSA redlines", "lakshmi", "Legal", -3, "High", "In Progress", "opportunity", 2),
            ("Customer credit check", "neha", "Finance", -1, "Medium", "Not Started", "opportunity", 3),
            ("Delivery staffing plan", "john", "Delivery", 9, "Medium", "Not Started", "opportunity", 4),
            ("Send meeting minutes", "priya", "Sales", -5, "Low", "Completed", "opportunity", 5),
            ("Book executive sponsor meeting", "ahmed", "Sales", 6, "Medium", "In Progress", "opportunity", 6),
            ("Update effort estimates", "ravi", "Presales", -2, "Medium", "In Progress", "opportunity", 7),
            ("Prepare reference case studies", "fatima", "Sales", 12, "Low", "Not Started", "opportunity", 8),
            ("Pricing approval from finance", "neha", "Finance", 4, "High", "Not Started", "opportunity", 9),
            ("Qualify lead budget & timeline", "sneha", "Sales", 1, "Medium", "In Progress", "lead", 2),
            ("Call back on website enquiry", "daniel", "Sales", -4, "Medium", "Not Started", "lead", 3),
            ("Draft discovery questionnaire", "ravi", "Presales", 8, "Low", "Not Started", "interest", 1),
            ("Share FinOps assessment approach", "meilin", "Sales", 5, "Medium", "In Progress", "interest", 6),
            ("Account plan refresh", "vikram", "Sales", 15, "Low", "Not Started", "account", 0),
            ("NDA execution", "lakshmi", "Legal", -8, "Medium", "Completed", "account", 1),
            ("Raise PO acknowledgement", "neha", "Finance", -10, "Low", "Completed", None, 0),
            ("Internal win/loss review", "khalid", "Sales", 10, "Medium", "Not Started", None, 0),
            ("Transition plan for managed services", "john", "Delivery", -6, "High", "Cancelled", "opportunity", 10),
            ("Update CRM forecast before QBR", "omar", "Sales", 2, "Medium", "Not Started", None, 0),
        ]
        acc_ctx = ["abc", "ifc", "smb"]
        for title, assignee, dept, due, priority, status, ctx, idx in task_rows:
            if ctx == "opportunity":
                ctx_id, creator = open_opps[idx % len(open_opps)].id, open_opps[idx % len(open_opps)].owner_id
            else:
                ctx_id = {"lead": lambda: leads[idx].id, "interest": lambda: interests[idx].id, "account": lambda: accounts[acc_ctx[idx]]}.get(ctx, lambda: None)()
                creator = users["suresh"]
            due_date = TODAY + timedelta(days=due)
            created = _at(TODAY + timedelta(days=min(due, 0) - 7), 9)
            db.add(Task(
                id=uuid4(), title=title, description=None, assignee_id=users[assignee], department=dept, due_date=due_date,
                priority=priority, status=status, context_type=ctx if ctx_id else None, context_id=ctx_id, created_by=creator,
                completed_at=_at(due_date, 17) if status == "Completed" else None, created_at=created, updated_at=created,
            ))
        await db.commit()
    print(f"Seeded demo data: {len(USERS)} users, {len(PLAN)} opportunities, {len(lead_rows)} leads, {n} activities, {len(task_rows)} tasks")


if __name__ == "__main__":
    asyncio.run(main())
