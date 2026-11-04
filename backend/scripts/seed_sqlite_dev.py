"""Dev seed for local SQLite: baseline configuration plus an interconnected CRM V1
demo dataset for an IT services company (users, sales teams, geographies / regions,
classification values, accounts, contacts, ~45 Sales Initiatives across Prospect /
Lead / Opportunity / Closed Won / Closed Lost / hold / disposition, line items,
customer orders, quarterly targets, activities and tasks).

Dates are relative to today, so dashboards always have a current quarter. Uses the
ORM plus the real code generator and derivation services (lifecycle, engagement,
last interaction), so the data obeys the business rules. Deterministic (fixed seed).
Not idempotent: delete dev.db and rerun bootstrap_sqlite + this script.

Run from backend/: python -m scripts.seed_sqlite_dev
"""

import asyncio
import random
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from app.core.db import AsyncSessionLocal
from app.models.accounts import Account, Contact
from app.models.config import AppSettings, Currency, FinancialYear
from app.models.engagement import Activity, ActivityContact, Task
from app.models.initiative import (
    InitiativeClassificationValue,
    InitiativeContact,
    InitiativeContactRole,
    InitiativeContributor,
    InitiativeHistory,
    InitiativeLineItem,
    SalesInitiative,
)
from app.models.order import CustomerOrder
from app.models.sales_structure import ClassificationValue, ClassificationValueLink, Geography, Region, SalesTeam, SalesTeamMember
from app.models.target import Target
from app.models.users import User
from app.schemas.enums import LookupCategory as LC
from app.schemas.enums import RoleCode
from app.services import accounts as account_svc
from app.services.code_generator import generate_code
from scripts.baseline import SUB_STAGES, seed_baseline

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

# Flat teams; rajesh and omar belong to two teams each (they must pick the accountable team).
TEAMS = [  # code, name, manager, members
    ("IN-ENT", "India Enterprise", "suresh", ["rajesh", "priya", "sneha"]),
    ("IN-SA", "India Strategic Accounts", "anita", ["vikram", "ananya"]),
    ("ME-ENT", "Middle East Enterprise", "khalid", ["ahmed", "omar", "rajesh"]),
    ("ME-SA", "Middle East Strategic Accounts", "khalid", ["fatima", "omar"]),
    ("APAC", "APAC Sales", "kevin", ["daniel", "meilin"]),
]

GEOGRAPHIES = [  # code, name, head, regions [(code, name, head)]
    ("IN", "India", "suresh", [("IN-N", "India North", None), ("IN-S", "India South", "anita")]),
    ("ME", "Middle East", "khalid", [("UAE", "UAE", "ahmed"), ("OM", "Oman", None), ("KSA", "Saudi Arabia", None)]),
    ("APAC", "APAC", "kevin", [("SG", "Singapore", None), ("MY", "Malaysia", None)]),
]

# classification code -> [(code, name, parent practice code)]
VALUES = {
    "SBU": [("DIG", "Digital", None), ("INF", "Infrastructure", None), ("EAP", "Enterprise Applications", None)],
    "PRACTICE": [("AID", "AI & Data", None), ("SEC", "Cybersecurity", None), ("CLD", "Cloud", None),
                 ("APP", "Application Services", None), ("MS", "Managed Services", None)],
    "OFFERING": [("GENAI", "GenAI Assistant", "AID"), ("DLAKE", "Data Platform Modernization", "AID"),
                 ("SOC", "SOC-as-a-Service", "SEC"), ("IAM", "Identity & Access Management", "SEC"),
                 ("MIG", "Cloud Migration", "CLD"), ("DR", "Disaster Recovery on Cloud", "CLD"),
                 ("PORTAL", "Customer Portal", "APP"), ("ERP", "ERP Upgrade", "APP"),
                 ("IMS", "Infrastructure Managed Services", "MS"), ("AMS", "Application Support", "MS")],
    "TECHNOLOGY": [("AZ", "Microsoft Azure", None), ("AWS", "AWS", None), ("SAP", "SAP", None), ("OAI", "OpenAI", None)],
    "VERTICAL": [("BFS", "Banking", None), ("NRG", "Energy", None), ("MFG", "Manufacturing", None),
                 ("HC", "Healthcare", None), ("RTL", "Retail", None)],
}
PRACTICE_SBU = {"AID": "DIG", "SEC": "INF", "CLD": "INF", "APP": "EAP", "MS": "INF"}
PRACTICE_TECH = {"AID": "OAI", "SEC": "AZ", "CLD": "AZ", "APP": "SAP", "MS": "AWS"}

CURRENCIES = [("INR", "₹", 0.012), ("AED", "AED ", 0.2723), ("SAR", "SAR ", 0.2667), ("OMR", "OMR ", 2.6)]
GEO_CURRENCY = {"IN-N": "INR", "IN-S": "INR", "UAE": "AED", "OM": "OMR", "KSA": "SAR", "SG": "USD", "MY": "USD"}

ACCOUNTS = [  # key, name, region code, vertical code, hq, status
    ("abc", "ABC Bank", "UAE", "BFS", "Dubai", "Approved"),
    ("gnb", "Gulf National Bank", "KSA", "BFS", "Riyadh", "Approved"),
    ("oec", "Oman Energy Corporation", "OM", "NRG", "Muscat", "Approved"),
    ("rpc", "Riyadh Petrochemicals", "KSA", "NRG", "Jubail", "Approved"),
    ("anr", "Al Noor Retail Group", "UAE", "RTL", "Abu Dhabi", "Approved"),
    ("dlg", "Desert Industrial Holdings", "OM", "MFG", "Sohar", "Approved"),
    ("bsw", "Bharat Steel Works", "IN-N", "MFG", "Jamshedpur", "Approved"),
    ("dml", "Deccan Manufacturing Ltd", "IN-S", "MFG", "Hyderabad", "Approved"),
    ("ifc", "Indus Finance Corporation", "IN-N", "BFS", "Mumbai", "Approved"),
    ("shc", "Sundaram Healthcare", "IN-S", "HC", "Chennai", "Approved"),
    ("kvp", "Kaveri Pharma", "IN-S", "HC", "Bengaluru", "Approved"),
    ("lri", "Lotus Retail India", "IN-N", "RTL", "Gurugram", "Approved"),
    ("smb", "Singapore Metro Bank", "SG", "BFS", "Singapore", "Approved"),
    ("phs", "Pacific Health Systems", "MY", "HC", "Kuala Lumpur", "Approved"),
    ("sep", "Straits Energy Pte Ltd", "SG", "NRG", "Singapore", "Approved"),
    ("hzl", "Horizon Logistics", "UAE", None, "Dubai", "Fresh"),
    ("old", "Legacy Traders Co", "IN-S", "RTL", "Kochi", "Inactive"),
]
REGION_OWNERS = {"IN-N": ["priya", "vikram"], "IN-S": ["sneha", "ananya"], "UAE": ["ahmed", "fatima"],
                 "OM": ["omar"], "KSA": ["fatima", "ahmed"], "SG": ["daniel"], "MY": ["meilin"]}

CONTACTS = [
    ("Sameer", "Al-Hashimi", "CIO"), ("Layla", "Nasser", "Head of Digital"), ("Faisal", "Al-Qahtani", "CTO"),
    ("Hamad", "Al-Busaidi", "IT Director"), ("Yousef", "Al-Otaibi", "VP Operations"), ("Mariam", "Khalifa", "Head of Procurement"),
    ("Saif", "Al-Rawahi", "Plant IT Head"), ("Amit", "Verma", "CIO"), ("Kavitha", "Rao", "Head of IT"),
    ("Rohit", "Malhotra", "Chief Digital Officer"), ("Lakshmi", "Narayanan", "CISO"), ("Arjun", "Patel", "Head of Data"),
    ("Deepa", "Krishnan", "VP IT"), ("Tan", "Wei Ming", "CTO"), ("Nur", "Aisyah", "IT Director"), ("Jason", "Ong", "Head of Infrastructure"),
    ("Hassan", "Al-Farsi", "CFO"), ("Pooja", "Agarwal", "Procurement Manager"), ("Vivek", "Bansal", "Head of Applications"),
    ("Noura", "Al-Suwaidi", "Head of Retail Tech"), ("Karthik", "Subramanian", "Enterprise Architect"), ("Ibrahim", "Saleh", "Head of Security"),
    ("Michelle", "Lee", "Head of Analytics"), ("Sanjay", "Gupta", "IT Manager"), ("Rashid", "Al-Mazrouei", "Chief Risk Officer"),
]

# (main status, sub-stage, close / stage offset in days from today: negative = past)
PLAN = [
    *[("Opportunity", "Closed Won", d) for d in (-360, -300, -245, -200, -170, -150, -120, -95, -70, -55, -40, -25, -12, -4)],
    ("Opportunity", "Closed Won – Extension", -60),
    *[("Opportunity", "Closed Lost", d) for d in (-280, -160, -90, -45, -15)],
    *[("Opportunity", "Contract Finalization", d) for d in (20, 45)],
    *[("Opportunity", "Commercial Negotiation", d) for d in (15, 40, 80)],
    *[("Opportunity", "Proposal Submission", d) for d in (30, 60, 95, 140)],
    *[("Opportunity", "Proposal Preparation", d) for d in (50, 110)],
    *[("Opportunity", "Solution Development", d) for d in (75, 130, 200)],
    ("Opportunity", "Client Meeting / Scope Discussion", None), ("Opportunity", "Opportunity Identification", 160),
    *[("Lead", s, None) for s in ("Qualified", "Qualification", "Active Dialogue", "Qualification")],
    *[("Prospect", s, None) for s in ("Engaged", "Initial Contact", "Identified")],
]
STAGE_PATH = {  # earlier stages walked before the final one (history rows)
    "Prospect": ["Identified"], "Lead": ["Identified", "Active Dialogue"],
    "Opportunity": ["Identified", "Qualified", "Opportunity Identification", "Solution Development", "Proposal Submission"],
}
LOSS_REASONS = ["Price / commercial", "Lost to competitor", "No budget", "No decision / deferred", "Scope mismatch"]

TODAY = date.today()
STAGE_STATUS = {name: status.value for status, name, *_ in SUB_STAGES}
STAGE_PROBABILITY = {name: probability for _, name, _, probability, *_ in SUB_STAGES}


def _at(d: date, hour: int = 10) -> datetime:
    return datetime.combine(d, time(hour, 0), tzinfo=UTC)


async def main() -> None:
    rnd = random.Random(20261103)
    async with AsyncSessionLocal() as db:
        base = await seed_baseline(db, company_name="Nexus Technologies")
        now = datetime.now(UTC)

        def lk(cat: LC, label: str) -> UUID:
            return base.lookups[(cat, label)]

        def stage(name: str) -> UUID:
            return base.stages[name]

        for code, symbol, rate in CURRENCIES:
            db.add(Currency(id=uuid4(), code=code, symbol=symbol, rate_to_usd=rate, is_active=True))
        fy_start_year = TODAY.year if TODAY.month >= 4 else TODAY.year - 1
        fys = {}
        for offset in (-1, 0, 1):
            y = fy_start_year + offset
            fy = FinancialYear(id=uuid4(), label=f"FY{str(y)[2:]}-{str(y + 1)[2:]}", start_date=date(y, 4, 1),
                               end_date=date(y + 1, 3, 31), is_active=True)
            db.add(fy)
            fys[offset] = fy
        await db.flush()
        (await db.get(AppSettings, base.settings_id)).current_fy_id = fys[0].id

        users: dict[str, UUID] = {}
        for key, name, title, role in USERS:
            user = User(id=uuid4(), ldap_username=key, full_name=name, job_title=title, email=f"{key}@example.com",
                        role_id=base.roles[role], is_active=True, created_at=now, updated_at=now)
            db.add(user)
            users[key] = user.id
        await db.flush()

        teams: dict[str, UUID] = {}
        first_team: dict[str, UUID] = {}
        for code, name, manager, members in TEAMS:
            team = SalesTeam(id=uuid4(), code=code, name=name, manager_id=users[manager], description=None, is_active=True,
                             created_at=now, updated_at=now)
            db.add(team)
            await db.flush()
            teams[code] = team.id
            for m in members:
                db.add(SalesTeamMember(id=uuid4(), team_id=team.id, user_id=users[m]))
                first_team.setdefault(m, team.id)

        geo_ids: dict[str, UUID] = {}
        region_ids: dict[str, UUID] = {}
        region_geo: dict[str, str] = {}
        for code, name, head, regions in GEOGRAPHIES:
            geo = Geography(id=uuid4(), code=code, name=name, head_id=users[head], description=None, is_active=True,
                            created_by=users["meera"], updated_by=users["meera"], created_at=now, updated_at=now)
            db.add(geo)
            await db.flush()
            geo_ids[code] = geo.id
            for r_code, r_name, r_head in regions:
                region = Region(id=uuid4(), code=r_code, name=r_name, geography_id=geo.id,
                                head_id=users[r_head] if r_head else None, description=None, is_active=True,
                                created_by=users["meera"], updated_by=users["meera"], created_at=now, updated_at=now)
                db.add(region)
                region_ids[r_code] = region.id
                region_geo[r_code] = code

        values: dict[str, UUID] = {}
        for cls_code, rows in VALUES.items():
            for order, (code, name, parent) in enumerate(rows, start=1):
                v = ClassificationValue(id=uuid4(), classification_id=base.classifications[cls_code], code=code, name=name,
                                        description=None, sort_order=order, is_active=True)
                db.add(v)
                await db.flush()
                values[code] = v.id
                if parent:
                    db.add(ClassificationValueLink(id=uuid4(), value_id=v.id, parent_value_id=values[parent]))
        offerings = {p: [c for c, _, parent in VALUES["OFFERING"] if parent == p] for p in PRACTICE_SBU}
        offering_names = {c: n for c, n, _ in VALUES["OFFERING"]}

        accounts: dict[str, Account] = {}
        account_types = ["Private", "Government", "PSU"]
        for i, (key, name, region, vertical, hq, status_) in enumerate(ACCOUNTS):
            owners = REGION_OWNERS[region]
            acc = Account(
                id=uuid4(), code=await generate_code(db, "ACCOUNT"), name=name, owner_id=users[owners[i % len(owners)]],
                account_type_id=lk(LC.ACCOUNT_TYPE, account_types[i % 3]), parent_account_id=None, hq=hq,
                geography_id=geo_ids[region_geo[region]], region_id=region_ids[region],
                vertical_value_id=values[vertical] if vertical else None, phone="+971 4 300 1000" if region_geo[region] == "ME" else None,
                website=f"https://www.{name.split()[0].lower()}.example", currency=GEO_CURRENCY[region],
                billing_address=f"{hq}", description=None, is_strategic=i % 5 == 0, account_status=status_,
                lifecycle_status="Prospect", engagement_status="Active", last_interaction_date=None,
                verified_customer_since=date(2018, 4, 1) if key == "ifc" else None, created_by=users["meera"],
                created_at=now - timedelta(days=420), updated_at=now,
            )
            db.add(acc)
            accounts[key] = acc
        await db.flush()
        accounts["dlg"].parent_account_id = accounts["oec"].id  # subsidiary example

        contacts: dict[str, list[Contact]] = {k: [] for k in accounts}
        approved = [k for k, *_, s in ACCOUNTS if s == "Approved"]
        roles = ["Decision Maker", "Technical Evaluator", "Influencer", "Commercial Contact"]
        for i, (first, last, title) in enumerate(CONTACTS):
            key = approved[i % len(approved)]
            c = Contact(id=uuid4(), code=await generate_code(db, "CONTACT"), account_id=accounts[key].id, first_name=first,
                        last_name=last, designation=title, department_id=lk(LC.DEPARTMENT, "IT" if "IT" in title or "C" in title[:2] else "Business"),
                        email=f"{first.lower()}.{last.lower().replace(' ', '')}@{accounts[key].name.split()[0].lower()}.example",
                        mobile=None, office_phone=None, account_role_id=lk(LC.CONTACT_ROLE, roles[i % 4]),
                        status="Inactive" if i == 24 else "Active", remarks=None, created_by=users["meera"],
                        created_at=now - timedelta(days=400), updated_at=now)
            db.add(c)
            contacts[key].append(c)
        await db.flush()

        # --- Sales Initiatives -----------------------------------------------------------
        initiatives: list[SalesInitiative] = []
        practices = list(PRACTICE_SBU)
        for n, (main_status, final_stage, offset) in enumerate(PLAN):
            key = approved[(n * 7) % len(approved)]
            acc = accounts[key]
            owner_key = next(k for k, v in users.items() if v == acc.owner_id)
            practice = practices[n % len(practices)]
            offering = offerings[practice][n % len(offerings[practice])]
            terminal = final_stage.startswith("Closed")
            close = TODAY + timedelta(days=offset) if offset is not None else None
            stage_date = close if terminal else TODAY - timedelta(days=rnd.choice((6, 18, 35, 52, 70, 98, 125)))
            created = (close if terminal else stage_date) - timedelta(days=rnd.randint(40, 120))
            value = float(rnd.choice((80, 120, 180, 250, 400, 650, 900, 1400)) * 1000)
            rate = {"INR": 0.012, "AED": 0.2723, "SAR": 0.2667, "OMR": 2.6}.get(acc.currency, 1.0)
            si = SalesInitiative(
                id=uuid4(), code=await generate_code(db, "INITIATIVE"),
                name=f"{acc.name.split()[0]} – {offering_names[offering]}", account_id=acc.id, main_status=main_status,
                sub_stage_id=stage(final_stage), stage_effective_date=stage_date, owner_id=acc.owner_id,
                sales_team_id=first_team[owner_key], geography_id=acc.geography_id, region_id=acc.region_id,
                lead_type_id=lk(LC.LEAD_TYPE, "Existing Account New Lead" if n % 3 else "Green Field Lead"),
                lead_source_id=lk(LC.LEAD_SOURCE, ["Referral", "Website", "Partner", "Event / Conference"][n % 4]),
                business_category_id=lk(LC.BUSINESS_CATEGORY, [
                    "Existing Customer – Existing Business", "Existing Customer – New Business", "New Customer – New Business"][n % 3])
                if main_status == "Opportunity" else None,
                currency=acc.currency, provisional_value=round(value / rate, -3), estimated_value=round(value / rate, -3),
                probability=0, probability_overridden=False, probability_justification=None,
                expected_close_date=close if main_status == "Opportunity" else None,
                actual_close_date=close if terminal else None,
                next_step=None if terminal else "Schedule follow-up meeting",
                next_follow_up_date=None if terminal else TODAY + timedelta(days=7 + n % 10),
                description=f"{offering_names[offering]} for {acc.name}.", bant_budget="Approved" if n % 2 else None,
                bant_authority="CIO" if n % 3 else None, bant_need=f"{offering_names[offering]} requirement" if main_status != "Prospect" else None,
                bant_timeline="This FY" if n % 2 else None, qualification_remarks=None,
                loss_reason_id=lk(LC.LOSS_REASON, LOSS_REASONS[n % 5]) if final_stage == "Closed Lost" else None,
                closure_remarks=None, on_hold=False, hold_reason_id=None, hold_remarks=None, hold_resume_date=None,
                disposition=None, disposition_remarks=None, disposition_date=None, origin_initiative_id=None,
                origin_type=None, origin_at=None, created_by=acc.owner_id, updated_by=acc.owner_id,
                created_at=_at(created), updated_at=_at(stage_date),
            )
            db.add(si)
            await db.flush()
            initiatives.append(si)
            # Classifications: SBU, Practice, Offering, Technology, Vertical (from the account).
            for cls_code, v_code in (("SBU", PRACTICE_SBU[practice]), ("PRACTICE", practice), ("OFFERING", offering),
                                     ("TECHNOLOGY", PRACTICE_TECH[practice])):
                db.add(InitiativeClassificationValue(id=uuid4(), initiative_id=si.id, classification_id=base.classifications[cls_code],
                                                     value_id=values[v_code]))
            if acc.vertical_value_id:
                db.add(InitiativeClassificationValue(id=uuid4(), initiative_id=si.id, classification_id=base.classifications["VERTICAL"],
                                                     value_id=acc.vertical_value_id))
            # Line items for opportunities: services + (sometimes) licences.
            if main_status == "Opportunity":
                services = round(si.estimated_value * 0.6, -2)
                items = [(LC.SALES_ITEM_CATEGORY, "Professional Services", "Implementation services", services, "One-time")]
                items.append((LC.SALES_ITEM_CATEGORY, "Subscriptions" if n % 2 else "Support", "Subscriptions and support",
                              si.estimated_value - services, "Recurring"))
                for line, (_, cat, desc, line_value, stream) in enumerate(items, start=1):
                    db.add(InitiativeLineItem(id=uuid4(), initiative_id=si.id, line_number=line, category_id=lk(LC.SALES_ITEM_CATEGORY, cat),
                                              description=desc, quantity=None, unit_price=None, line_value=line_value,
                                              revenue_stream_id=lk(LC.REVENUE_STREAM, stream),
                                              arr=line_value if stream == "Recurring" else None, remarks=None))
            # Contacts with roles, contributors.
            if contacts[key]:
                link = InitiativeContact(id=uuid4(), initiative_id=si.id, contact_id=contacts[key][0].id)
                db.add(link)
                await db.flush()
                db.add(InitiativeContactRole(id=uuid4(), initiative_contact_id=link.id, role_id=lk(LC.CONTACT_ROLE, "Decision Maker")))
            if main_status == "Opportunity" and n % 2 == 0:
                db.add(InitiativeContributor(id=uuid4(), initiative_id=si.id, user_id=users["ravi"],
                                             role_id=lk(LC.CONTRIBUTOR_ROLE, "Presales Lead")))
            # History: walk a plausible path to the final stage.
            path = [s for s in STAGE_PATH[main_status] if s != final_stage] + [final_stage]
            path = path[-3:] if len(path) > 3 else path
            dates = [created + (stage_date - created) * i / max(len(path) - 1, 1) for i in range(len(path))]
            prev_stage = prev_status = None
            for s_name, d in zip(path, dates, strict=True):
                s_status, probability = STAGE_STATUS[s_name], STAGE_PROBABILITY[s_name]
                db.add(InitiativeHistory(id=uuid4(), initiative_id=si.id, from_main_status=prev_status, from_sub_stage_id=prev_stage,
                                         to_main_status=s_status, to_sub_stage_id=stage(s_name), effective_date=d, probability=probability,
                                         is_backward=False, remarks="Sales Initiative created" if prev_stage is None else None,
                                         changed_by=si.owner_id, recorded_at=_at(d, 11)))
                prev_stage, prev_status = stage(s_name), s_status
            si.probability = probability

        # Hold one negotiation and dispose one lead; one probability override.
        negotiation = next(si for si in initiatives if si.sub_stage_id == stage("Commercial Negotiation"))
        negotiation.on_hold, negotiation.hold_reason_id = True, lk(LC.HOLD_REASON, "Customer deferred")
        negotiation.hold_remarks, negotiation.hold_resume_date = "Customer budget freeze until next quarter", TODAY + timedelta(days=45)
        lead = next(si for si in initiatives if si.main_status == "Lead")
        lead.disposition, lead.disposition_remarks, lead.disposition_date = "Unqualified", "No budget this year", TODAY - timedelta(days=10)
        proposal = next(si for si in initiatives if si.sub_stage_id == stage("Proposal Submission"))
        proposal.probability, proposal.probability_overridden = 70, True
        proposal.probability_justification = "Preferred vendor after technical evaluation"
        await db.flush()

        # --- Customer orders: Draft for every win, most confirmed; plus historical orders ----------------
        for i, si in enumerate(s for s in initiatives if s.actual_close_date and s.sub_stage_id in (stage("Closed Won"), stage("Closed Won – Extension"))):
            confirmed = i % 4 != 3
            completed = confirmed and si.actual_close_date < TODAY - timedelta(days=200)
            db.add(CustomerOrder(
                id=uuid4(), code=await generate_code(db, "ORDER"), account_id=si.account_id, initiative_id=si.id,
                customer_reference=f"PO-{1000 + i}" if confirmed else None,
                order_date=si.actual_close_date + timedelta(days=7) if confirmed else None,
                order_value=round(si.estimated_value * (0.95 if i % 2 else 1.0), -2), currency=si.currency,
                status="Completed" if completed else "Open" if confirmed else "Draft", order_type="Current",
                expected_completion_date=si.actual_close_date + timedelta(days=180),
                actual_completion_date=si.actual_close_date + timedelta(days=150) if completed else None,
                salesperson_id=si.owner_id, cancellation_reason=None,
                remarks=f"Created automatically when {si.code} was Closed Won.", created_by=si.owner_id,
                created_at=_at(si.actual_close_date), updated_at=now,
            ))
        for key, year, value in (("ifc", 2019, 450_000), ("ifc", 2022, 320_000), ("gnb", 2023, 210_000)):
            acc = accounts[key]
            db.add(CustomerOrder(
                id=uuid4(), code=await generate_code(db, "ORDER"), account_id=acc.id, initiative_id=None,
                customer_reference=f"LEGACY-{year}", order_date=date(year, 6, 1), order_value=value, currency="USD",
                status="Completed", order_type="Historical", expected_completion_date=None,
                actual_completion_date=date(year, 12, 31), salesperson_id=acc.owner_id, cancellation_reason=None,
                remarks="Migrated from the legacy order book.", created_by=users["neha"], created_at=now, updated_at=now,
            ))
        await db.flush()

        # --- Targets (current FY, quarterly) -----------------------------------------------------
        fy = fys[0]

        # Single-dimension targets: exactly one of geography / region / salesperson / classification value.
        async def target(quarter: int, value: float, dimension: str, **dims) -> None:
            db.add(Target(id=uuid4(), code=await generate_code(db, "TARGET"), fy_id=fy.id, quarter=quarter,
                          dimension=dimension, target_value=value, currency="USD", remarks=None,
                          created_by=users["arvind"], updated_by=users["arvind"], created_at=now, updated_at=now, **dims))
            await db.flush()

        for q in (1, 2, 3, 4):
            for person in ("priya", "sneha", "vikram", "ahmed", "fatima", "daniel"):
                await target(q, 250_000 + 50_000 * (q % 2), "salesperson", salesperson_id=users[person])
            for code in geo_ids:
                await target(q, 1_500_000 if code != "APAC" else 600_000, "geography", geography_id=geo_ids[code])
            for sbu in ("DIG", "INF", "EAP"):
                await target(q, 1_000_000, "classification", classification_id=base.classifications["SBU"],
                             classification_value_id=values[sbu])

        # --- Activities and tasks ------------------------------------------------------------
        types = ["Customer / Prospect Visit", "Phone Call", "Virtual Meeting", "Email", "Messaging", "Event / Conference"]
        purposes = ["Introduction", "Discovery / Requirements", "Solution Presentation", "Proposal Discussion", "Negotiation", "Follow-up"]
        activities: list[Activity] = []
        for i in range(70):
            si = initiatives[i % len(initiatives)] if i % 3 else None
            acc = next(a for a in accounts.values() if a.id == (si.account_id if si else accounts[approved[i % len(approved)]].id))
            when = _at(TODAY - timedelta(days=(i * 5) % 170 + 1), 9 + i % 8)
            a = Activity(
                id=uuid4(), code=await generate_code(db, "ACTIVITY"),
                type_id=lk(LC.ACTIVITY_TYPE, "Internal Meeting" if i % 17 == 0 else types[i % len(types)]),
                purpose_id=lk(LC.ACTIVITY_PURPOSE, purposes[i % len(purposes)]),
                subject=f"{purposes[i % len(purposes)]} – {acc.name}", context_type="initiative" if si else "account",
                account_id=acc.id, initiative_id=si.id if si else None, activity_at=when, owner_id=acc.owner_id,
                notes="Discussed scope, timelines and next steps.", follow_up_required=i % 4 == 0, created_by=acc.owner_id,
                created_at=when, updated_at=when,
            )
            db.add(a)
            await db.flush()
            activities.append(a)
            key = next(k for k, v in accounts.items() if v.id == acc.id)
            if contacts[key] and contacts[key][0].status == "Active":
                db.add(ActivityContact(id=uuid4(), activity_id=a.id, contact_id=contacts[key][0].id))
        assignees = ["ravi", "john", "neha", "lakshmi", "priya", "ahmed", "daniel"]
        statuses = ["Not Started", "In Progress", "Completed", "Not Started", "Cancelled", "In Progress"]
        for i in range(28):
            src = activities[i * 2] if i % 2 == 0 else None
            due = TODAY + timedelta(days=(i % 9) - 4)
            status_ = statuses[i % len(statuses)]
            assigner = src.owner_id if src else users["suresh"]
            db.add(Task(
                id=uuid4(), code=await generate_code(db, "TASK"),
                title=["Prepare commercial proposal", "Solution architecture review", "Credit check", "Contract redlines",
                       "Send meeting minutes", "Arrange reference call", "Update BoQ"][i % 7],
                description=None, account_id=src.account_id if src else accounts[approved[i % len(approved)]].id,
                initiative_id=src.initiative_id if src else None, source_activity_id=src.id if src else None,
                parent_task_id=None, assignee_id=users[assignees[i % len(assignees)]], assigned_by=assigner, due_date=due,
                status=status_, completed_at=now if status_ == "Completed" else None, created_by=assigner,
                updated_by=assigner, created_at=now - timedelta(days=10), updated_at=now,
            ))
        await db.flush()

        # --- Derived account figures --------------------------------------------------------------
        for acc in accounts.values():
            await account_svc.recalc_lifecycle(db, acc.id)
            await account_svc.refresh_last_interaction(db, acc.id)
        await db.commit()

        total = len((await db.execute(select(SalesInitiative.id))).all())
    print(f"Seeded {len(USERS)} users, {len(TEAMS)} teams, {len(accounts)} accounts, {total} Sales Initiatives.")


if __name__ == "__main__":
    asyncio.run(main())
