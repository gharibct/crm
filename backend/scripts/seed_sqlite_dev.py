"""Dev seed for local SQLite: baseline configuration plus an interconnected CRM V1
demo dataset for an IT services company (users, sales teams, geographies / regions,
classification values, accounts, contacts, ~38 opportunities (open / Closed Won / Closed Lost / hold) and ~8
leads (open / disqualified / converted), line items, customer orders, monthly targets, activities and tasks).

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
from app.models.lead import Lead, LeadClassificationValue, LeadContact, LeadContactRole, LeadHistory
from app.models.opportunity import (
    Opportunity,
    OpportunityClassificationValue,
    OpportunityContact,
    OpportunityContactRole,
    OpportunityContributor,
    OpportunityHistory,
    OpportunityLineItem,
)
from app.models.order import CustomerOrder
from app.models.access import CorporateTeam, CorporateTeamMember, SalesOrganization, VisibilityProfile, VisibilityProfileValue
from app.models.sales_structure import ClassificationValue, Geography, Region
from app.models.target import Target
from app.models.users import User
from app.schemas.enums import LookupCategory as LC
from app.schemas.enums import RoleCode
from app.services import accounts as account_svc
from app.services.access import rebuild_effective_access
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

# One Sales Organization headed by arvind (docs/user-access-data-visibility.md): user -> reporting manager.
SALES_ORG = ("GLOBAL", "Global Sales", "arvind")
REPORTS_TO = {
    "suresh": "arvind", "anita": "arvind", "khalid": "arvind", "kevin": "arvind",
    "rajesh": "suresh", "priya": "suresh", "sneha": "suresh", "vikram": "anita", "ananya": "anita",
    "ahmed": "khalid", "fatima": "khalid", "omar": "khalid", "daniel": "kevin", "meilin": "kevin",
}  # fmt: skip
CORPORATE_USERS = ("meera", "ravi", "john", "neha", "lakshmi")
# Data Visibility Profiles: code, name, hierarchy visibility, all data, granted values (offering / product codes)
# The illustrative profiles of docs/user-access-data-visibility.md, section 7.
PROFILES = [
    ("DV001", "Standard Sales", True, False, []),
    ("DV002", "IP Sales", True, False, ["MAXIMO", "M365"]),
    ("DV003", "AI Delivery", False, False, ["GENAI", "DLAKE"]),
    ("DV004", "ERP Delivery", False, False, ["S4", "ERP"]),
    ("DV005", "Executive Management", False, True, []),
]
# kevin (APAC) also sees IP product deals anywhere in the organization, and so does arvind above him.
PROFILE_ASSIGNMENTS = {"kevin": "DV002"}
CORPORATE_TEAMS = [  # code, name, profile, members
    ("AI-DEL", "AI Delivery", "DV003", ["ravi", "john"]),
    ("ERP-DEL", "ERP Delivery", "DV004", ["john"]),
    ("FIN", "Finance", "DV005", ["neha"]),
]

GEOGRAPHIES = [  # code, name, regions [(code, name)] -- per docs/regions.xlsx
    ("APAC", "APAC", [("BRUNEI", "BRUNEI"), ("SINGAPORE", "SINGAPORE"), ("INDIA", "INDIA")]),
    ("US", "US", [("US", "US")]),
    ("MEA", "MEA", [("UAE", "UAE"), ("QATAR", "QATAR"), ("UK", "UK"), ("OMAN", "OMAN"), ("SAUDI", "SAUDI")]),
]

# classification code -> [(code, name, demo practice)]. The practice only pairs offerings with practices in the
# generated leads and opportunities; Offering is independent of Practice, so no value links are created.
VALUES = {
    "SBU": [("DIG", "Digital", None), ("INF", "Infrastructure", None), ("EAP", "Enterprise Applications", None)],
    "PRACTICE": [("AID", "AI & Data", None), ("SEC", "Cybersecurity", None), ("CLD", "Cloud", None),
                 ("APP", "Application Services", None), ("MS", "Managed Services", None)],
    "OFFERING": [("GENAI", "GenAI Assistant", "AID"), ("DLAKE", "Data Platform Modernization", "AID"),
                 ("SOC", "SOC-as-a-Service", "SEC"), ("IAM", "Identity & Access Management", "SEC"),
                 ("MIG", "Cloud Migration", "CLD"), ("DR", "Disaster Recovery on Cloud", "CLD"),
                 ("PORTAL", "Customer Portal", "APP"), ("ERP", "ERP Upgrade", "APP"),
                 ("IMS", "Infrastructure Managed Services", "MS"), ("AMS", "Application Support", "MS")],
    "PRODUCT": [("MAXIMO", "IBM Maximo", None), ("S4", "SAP S/4HANA", None), ("M365", "Microsoft 365", None)],
    "VERTICAL": [("BFS", "Banking", None), ("NRG", "Energy", None), ("MFG", "Manufacturing", None),
                 ("HC", "Healthcare", None), ("RTL", "Retail", None)],
}
DEMO_PRODUCTS = VALUES["PRODUCT"]
PRACTICE_SBU = {"AID": "DIG", "SEC": "INF", "CLD": "INF", "APP": "EAP", "MS": "INF"}

CURRENCIES = [("INR", "₹", 0.012), ("AED", "AED ", 0.2723), ("SAR", "SAR ", 0.2667), ("OMR", "OMR ", 2.6), ("QAR", "QAR ", 0.2747), ("GBP", "£", 1.27)]
GEO_CURRENCY = {"INDIA": "INR", "UAE": "AED", "OMAN": "OMR", "SAUDI": "SAR", "QATAR": "QAR", "UK": "GBP",
                "SINGAPORE": "USD", "BRUNEI": "USD", "US": "USD"}

ACCOUNTS = [  # key, name, region code, vertical code, hq, status
    ("abc", "ABC Bank", "UAE", "BFS", "Dubai", "Approved"),
    ("gnb", "Gulf National Bank", "SAUDI", "BFS", "Riyadh", "Approved"),
    ("oec", "Oman Energy Corporation", "OMAN", "NRG", "Muscat", "Approved"),
    ("rpc", "Riyadh Petrochemicals", "SAUDI", "NRG", "Jubail", "Approved"),
    ("anr", "Al Noor Retail Group", "UAE", "RTL", "Abu Dhabi", "Approved"),
    ("dlg", "Desert Industrial Holdings", "OMAN", "MFG", "Sohar", "Approved"),
    ("bsw", "Bharat Steel Works", "INDIA", "MFG", "Jamshedpur", "Approved"),
    ("dml", "Deccan Manufacturing Ltd", "INDIA", "MFG", "Hyderabad", "Approved"),
    ("ifc", "Indus Finance Corporation", "INDIA", "BFS", "Mumbai", "Approved"),
    ("shc", "Sundaram Healthcare", "INDIA", "HC", "Chennai", "Approved"),
    ("kvp", "Kaveri Pharma", "INDIA", "HC", "Bengaluru", "Approved"),
    ("lri", "Lotus Retail India", "INDIA", "RTL", "Gurugram", "Approved"),
    ("smb", "Singapore Metro Bank", "SINGAPORE", "BFS", "Singapore", "Approved"),
    ("phs", "Pacific Health Systems", "BRUNEI", "HC", "Kuala Lumpur", "Approved"),
    ("sep", "Straits Energy Pte Ltd", "SINGAPORE", "NRG", "Singapore", "Approved"),
    ("hzl", "Horizon Logistics", "UAE", None, "Dubai", "Pending Approval"),  # sent for approval (Home queue)
    ("old", "Legacy Traders Co", "INDIA", "RTL", "Kochi", "Inactive"),
]
REGION_OWNERS = {"INDIA": ["priya", "vikram", "sneha", "ananya"], "UAE": ["ahmed", "fatima"], "OMAN": ["omar"],
                 "SAUDI": ["fatima", "ahmed"], "SINGAPORE": ["daniel"], "BRUNEI": ["meilin"]}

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

# (module, sub-stage, close / stage offset in days from today: negative = past)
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
    *[("Lead", s, None) for s in ("Engaged", "Initial Contact", "Identified")],
]
STAGE_PATH = {  # earlier stages walked before the final one (history rows)
    "Lead": ["Identified", "Active Dialogue"],
    "Opportunity": ["Opportunity Identification", "Solution Development", "Proposal Submission"],
}
LOSS_REASONS = ["Price / commercial", "Lost to competitor", "No budget", "No decision / deferred", "Scope mismatch"]

TODAY = date.today()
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

        usd_rate = {code: rate for code, _symbol, rate in CURRENCIES} | {"USD": 1.0}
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

        org_code, org_name, head = SALES_ORG
        org = SalesOrganization(id=uuid4(), code=org_code, name=org_name, head_user_id=users[head], is_active=True,
                                created_at=now, updated_at=now)
        db.add(org)
        await db.flush()
        for key in [head, *REPORTS_TO]:
            user = await db.get(User, users[key])
            user.user_type, user.sales_org_id = "SALES", org.id
            user.reports_to_id = users[REPORTS_TO[key]] if key in REPORTS_TO else None
        for key in CORPORATE_USERS:
            (await db.get(User, users[key])).user_type = "CORPORATE"

        geo_ids: dict[str, UUID] = {}
        region_ids: dict[str, UUID] = {}
        region_geo: dict[str, str] = {}
        for code, name, regions in GEOGRAPHIES:
            geo = Geography(id=uuid4(), code=code, name=name, description=None, is_active=True,
                            created_by=users["meera"], updated_by=users["meera"], created_at=now, updated_at=now)
            db.add(geo)
            await db.flush()
            geo_ids[code] = geo.id
            for r_code, r_name in regions:
                region = Region(id=uuid4(), code=r_code, name=r_name, geography_id=geo.id, description=None, is_active=True,
                                created_by=users["meera"], updated_by=users["meera"], created_at=now, updated_at=now)
                db.add(region)
                region_ids[r_code] = region.id
                region_geo[r_code] = code

        values: dict[str, UUID] = {}
        for cls_code, rows in VALUES.items():
            for order, (code, name, _practice) in enumerate(rows, start=1):
                v = ClassificationValue(id=uuid4(), classification_id=base.classifications[cls_code], code=code, name=name,
                                        description=None, sort_order=order, is_active=True)
                db.add(v)
                await db.flush()
                values[code] = v.id
        profiles: dict[str, UUID] = {}
        for code, name, hierarchy, all_data, granted in PROFILES:
            profile = VisibilityProfile(id=uuid4(), code=code, name=name, hierarchy_visibility=hierarchy,
                                        all_data=all_data, is_active=True, created_at=now, updated_at=now)
            db.add(profile)
            await db.flush()
            profiles[code] = profile.id
            for value_code in granted:
                db.add(VisibilityProfileValue(id=uuid4(), profile_id=profile.id, value_id=values[value_code]))
        for code, name, profile_code, members in CORPORATE_TEAMS:
            team = CorporateTeam(id=uuid4(), code=code, name=name, visibility_profile_id=profiles[profile_code],
                                 is_active=True, created_at=now, updated_at=now)
            db.add(team)
            await db.flush()
            for key in members:
                db.add(CorporateTeamMember(id=uuid4(), team_id=team.id, user_id=users[key]))
        for key, profile_code in PROFILE_ASSIGNMENTS.items():
            (await db.get(User, users[key])).visibility_profile_id = profiles[profile_code]
        await db.flush()
        await rebuild_effective_access(db)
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
                vertical_value_id=values[vertical] if vertical else None, phone="+971 4 300 1000" if region_geo[region] == "MEA" else None,
                website=f"https://www.{name.split()[0].lower()}.example", currency=GEO_CURRENCY[region],
                billing_address=f"{hq}", description=None, is_strategic=i % 5 == 0, account_status=status_,
                lifecycle_status="Prospect", engagement_status="Active", last_interaction_date=None,
                verified_customer_since=date(2018, 4, 1) if key == "ifc" else None, created_by=users["meera"],
                created_at=now - timedelta(days=420), updated_at=now,
                submitted_at=now - timedelta(days=2) if status_ == "Pending Approval" else None,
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

        # --- Leads and opportunities ---------------------------------------------------------
        opportunities: list[Opportunity] = []
        leads: list[Lead] = []
        practices = list(PRACTICE_SBU)
        for n, (module, final_stage, offset) in enumerate(PLAN):
            key = approved[(n * 7) % len(approved)]
            acc = accounts[key]
            practice = practices[n % len(practices)]
            offering = offerings[practice][n % len(offerings[practice])]
            terminal = final_stage.startswith("Closed")
            close = TODAY + timedelta(days=offset) if offset is not None else None
            stage_date = close if terminal else TODAY - timedelta(days=rnd.choice((6, 18, 35, 52, 70, 98, 125)))
            created = (close if terminal else stage_date) - timedelta(days=rnd.randint(40, 120))
            value = float(rnd.choice((80, 120, 180, 250, 400, 650, 900, 1400)) * 1000)
            rate = {"INR": 0.012, "AED": 0.2723, "SAR": 0.2667, "OMR": 2.6}.get(acc.currency, 1.0)
            common = dict(
                name=f"{acc.name.split()[0]} – {offering_names[offering]}", account_id=acc.id,
                sub_stage_id=stage(final_stage), stage_effective_date=stage_date, owner_id=acc.owner_id,
                geography_id=acc.geography_id, region_id=acc.region_id,
                lead_type_id=lk(LC.LEAD_TYPE, "Existing Account New Lead" if n % 3 else "Green Field Lead"),
                lead_source_id=lk(LC.LEAD_SOURCE, ["Referral", "Website", "Partner", "Event / Conference"][n % 4]),
                currency=acc.currency, provisional_value=round(value / rate, -3), exchange_rate=usd_rate[acc.currency],
                next_step=None if terminal else "Schedule follow-up meeting",
                next_follow_up_date=None if terminal else TODAY + timedelta(days=7 + n % 10),
                description=f"{offering_names[offering]} for {acc.name}.", bant_budget="Approved" if n % 2 else None,
                bant_authority="CIO" if n % 3 else None, bant_need=f"{offering_names[offering]} requirement",
                bant_timeline="This FY" if n % 2 else None, qualification_remarks=None, created_by=acc.owner_id,
                updated_by=acc.owner_id, created_at=_at(created), updated_at=_at(stage_date),
            )
            if module == "Lead":
                record = Lead(id=uuid4(), code=await generate_code(db, "LEAD"), business_category_id=None,
                              indicative_value=common["provisional_value"],
                              indicative_value_usd=round(common["provisional_value"] * common["exchange_rate"], 2),
                              status="open", disposition=None,
                              disposition_remarks=None, disposition_date=None, **common)
                leads.append(record)
                cls_model, contact_model, role_model, history_model, fk = (
                    LeadClassificationValue, LeadContact, LeadContactRole, LeadHistory, "lead_id")
            else:
                record = Opportunity(
                    id=uuid4(), code=await generate_code(db, "OPPORTUNITY"),
                    business_category_id=lk(LC.BUSINESS_CATEGORY, [
                        "Existing Customer – Existing Business", "Existing Customer – New Business", "New Customer – New Business"][n % 3]),
                    estimated_value=common["provisional_value"],
                    estimated_value_usd=round(common["provisional_value"] * common["exchange_rate"], 2),
                    probability=0, probability_overridden=False,
                    probability_justification=None, expected_close_date=close, actual_close_date=close if terminal else None,
                    loss_reason_id=lk(LC.LOSS_REASON, LOSS_REASONS[n % 5]) if final_stage == "Closed Lost" else None,
                    closure_remarks=None, on_hold=False, hold_reason_id=None, hold_remarks=None, hold_resume_date=None,
                    origin_opportunity_id=None, origin_type=None, origin_at=None, **common,
                )
                opportunities.append(record)
                cls_model, contact_model, role_model, history_model, fk = (
                    OpportunityClassificationValue, OpportunityContact, OpportunityContactRole, OpportunityHistory, "opportunity_id")
            db.add(record)
            await db.flush()
            # Classifications: leads carry SBU on the header; an opportunity's SBU and offering are on its lines
            # (decision 2026-11-27). Vertical comes from the account.
            if module != "Opportunity":
                db.add(cls_model(id=uuid4(), **{fk: record.id}, classification_id=base.classifications["SBU"],
                                 value_id=values[PRACTICE_SBU[practice]]))
            if acc.vertical_value_id:
                db.add(cls_model(id=uuid4(), **{fk: record.id}, classification_id=base.classifications["VERTICAL"],
                                 value_id=acc.vertical_value_id))
            # Line items for opportunities: implementation services + a licence or support line.
            if module == "Opportunity":
                services = round(record.estimated_value * 0.6, -2)
                sbu = values[PRACTICE_SBU[practice]]
                db.add(OpportunityLineItem(
                    id=uuid4(), opportunity_id=record.id, line_number=1, sbu_value_id=sbu, item_type="Services",
                    offering_value_id=values[offering], product_value_id=None, description="Implementation services",
                    quantity=None, unit_price=None, line_value=services, line_value_usd=round(services * record.exchange_rate, 2),
                    revenue_stream_id=lk(LC.REVENUE_STREAM, "Implementation Services"), arr=None, remarks=None))
                rest = record.estimated_value - services
                if n % 2:
                    db.add(OpportunityLineItem(
                        id=uuid4(), opportunity_id=record.id, line_number=2, sbu_value_id=sbu, item_type="Product",
                        offering_value_id=None, product_value_id=values[DEMO_PRODUCTS[n % len(DEMO_PRODUCTS)][0]],
                        description="Licences", quantity=None, unit_price=None, line_value=rest, line_value_usd=round(rest * record.exchange_rate, 2),
                        revenue_stream_id=lk(LC.REVENUE_STREAM, "Product License"), arr=None, remarks=None))
                else:
                    db.add(OpportunityLineItem(
                        id=uuid4(), opportunity_id=record.id, line_number=2, sbu_value_id=sbu, item_type="Services",
                        offering_value_id=values[offering], product_value_id=None, description="Support",
                        quantity=None, unit_price=None, line_value=rest, line_value_usd=round(rest * record.exchange_rate, 2),
                        revenue_stream_id=lk(LC.REVENUE_STREAM, "AMC Support"), arr=rest, remarks=None))
            # Contacts with roles, contributors.
            if contacts[key]:
                link = contact_model(id=uuid4(), **{fk: record.id}, contact_id=contacts[key][0].id)
                db.add(link)
                await db.flush()
                db.add(role_model(id=uuid4(), **{f"{fk.removesuffix('_id')}_contact_id": link.id},
                                  role_id=lk(LC.CONTACT_ROLE, "Decision Maker")))
            if module == "Opportunity" and n % 2 == 0:
                db.add(OpportunityContributor(id=uuid4(), opportunity_id=record.id, user_id=users["ravi"],
                                              role_id=lk(LC.CONTRIBUTOR_ROLE, "Presales Lead")))
            # History: walk a plausible path to the final stage.
            path = [x for x in STAGE_PATH[module] if x != final_stage] + [final_stage]
            path = path[-3:] if len(path) > 3 else path
            dates = [created + (stage_date - created) * i / max(len(path) - 1, 1) for i in range(len(path))]
            prev_stage = None
            for s_name, d in zip(path, dates, strict=True):
                extra = {"probability": STAGE_PROBABILITY[s_name]} if module == "Opportunity" else {}
                db.add(history_model(id=uuid4(), **{fk: record.id}, from_sub_stage_id=prev_stage, to_sub_stage_id=stage(s_name),
                                     effective_date=d, is_backward=False, remarks="Created" if prev_stage is None else None,
                                     changed_by=record.owner_id, recorded_at=_at(d, 11), **extra))
                prev_stage = stage(s_name)
            if module == "Opportunity":
                record.probability = STAGE_PROBABILITY[final_stage]

        # Hold one negotiation, disqualify one lead, convert one lead into the early opportunity; one probability override.
        negotiation = next(o for o in opportunities if o.sub_stage_id == stage("Commercial Negotiation"))
        negotiation.on_hold, negotiation.hold_reason_id = True, lk(LC.HOLD_REASON, "Customer deferred")
        negotiation.hold_remarks, negotiation.hold_resume_date = "Customer budget freeze until next quarter", TODAY + timedelta(days=45)
        leads[0].status, leads[0].disposition = "disqualified", "Unqualified"
        leads[0].disposition_remarks, leads[0].disposition_date = "No budget this year", TODAY - timedelta(days=10)
        early = next(o for o in opportunities if o.sub_stage_id == stage("Opportunity Identification"))
        qualified = next(x for x in leads if x.sub_stage_id == stage("Qualification") and x.status == "open")
        qualified.status, qualified.converted_opportunity_id, qualified.converted_at = "converted", early.id, early.created_at
        early.lead_id = qualified.id
        proposal = next(o for o in opportunities if o.sub_stage_id == stage("Proposal Submission"))
        proposal.probability, proposal.probability_overridden = 70, True
        proposal.probability_justification = "Preferred vendor after technical evaluation"
        await db.flush()

        # --- Customer orders: Draft for every win, most confirmed; plus historical orders ----------------
        for i, si in enumerate(o for o in opportunities if o.actual_close_date and o.sub_stage_id in (stage("Closed Won"), stage("Closed Won – Extension"))):
            confirmed = i % 4 != 3
            completed = confirmed and si.actual_close_date < TODAY - timedelta(days=200)
            db.add(CustomerOrder(
                id=uuid4(), code=await generate_code(db, "ORDER"), account_id=si.account_id, opportunity_id=si.id,
                customer_reference=f"PO-{1000 + i}" if confirmed else None,
                order_date=si.actual_close_date + timedelta(days=7) if confirmed else None,
                order_value=round(si.estimated_value * (0.95 if i % 2 else 1.0), -2), currency=si.currency,
                exchange_rate=si.exchange_rate,
                order_value_usd=round(round(si.estimated_value * (0.95 if i % 2 else 1.0), -2) * si.exchange_rate, 2),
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
                id=uuid4(), code=await generate_code(db, "ORDER"), account_id=acc.id, opportunity_id=None,
                customer_reference=f"LEGACY-{year}", order_date=date(year, 6, 1), order_value=value, currency="USD", exchange_rate=1.0, order_value_usd=value,
                status="Completed", order_type="Historical", expected_completion_date=None,
                actual_completion_date=date(year, 12, 31), salesperson_id=acc.owner_id, cancellation_reason=None,
                remarks="Migrated from the legacy order book.", created_by=users["neha"], created_at=now, updated_at=now,
            ))
        await db.flush()

        # --- Targets (current FY, monthly; a quarter's target is the sum of its months) -----------------
        fy = fys[0]

        # Single-dimension targets: exactly one of geography / region / salesperson / classification value.
        # Each quarter's figure is spread over its three months (whole units, remainder on the last month).
        async def target(quarter: int, value: float, dimension: str, **dims) -> None:
            share = int(value // 3)
            for i, month in enumerate(range(3 * quarter - 2, 3 * quarter + 1)):
                db.add(Target(id=uuid4(), code=await generate_code(db, "TARGET"), fy_id=fy.id, month=month,
                              dimension=dimension, target_value=value - 2 * share if i == 2 else share, currency="USD",
                              remarks=None, created_by=users["arvind"], updated_by=users["arvind"], created_at=now,
                              updated_at=now, **dims))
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
        records: list[Lead | Opportunity] = [*opportunities, *leads]
        for i in range(70):
            si = records[i % len(records)] if i % 3 else None
            acc = next(a for a in accounts.values() if a.id == (si.account_id if si else accounts[approved[i % len(approved)]].id))
            when = _at(TODAY - timedelta(days=(i * 5) % 170 + 1), 9 + i % 8)
            a = Activity(
                id=uuid4(), code=await generate_code(db, "ACTIVITY"),
                type_id=lk(LC.ACTIVITY_TYPE, "Internal Meeting" if i % 17 == 0 else types[i % len(types)]),
                purpose_id=lk(LC.ACTIVITY_PURPOSE, purposes[i % len(purposes)]),
                subject=f"{purposes[i % len(purposes)]} – {acc.name}",
                context_type="account" if si is None else "lead" if isinstance(si, Lead) else "opportunity", account_id=acc.id,
                lead_id=si.id if isinstance(si, Lead) else None, opportunity_id=si.id if isinstance(si, Opportunity) else None,
                activity_at=when, owner_id=acc.owner_id,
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
                lead_id=src.lead_id if src else None, opportunity_id=src.opportunity_id if src else None,
                source_activity_id=src.id if src else None,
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

        n_opps = len((await db.execute(select(Opportunity.id))).all())
        n_leads = len((await db.execute(select(Lead.id))).all())
    print(f"Seeded {len(USERS)} users, {len(CORPORATE_TEAMS)} corporate teams, {len(accounts)} accounts, {n_leads} leads, {n_opps} opportunities.")


if __name__ == "__main__":
    asyncio.run(main())
