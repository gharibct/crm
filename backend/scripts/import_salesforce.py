"""One-off Salesforce -> CRM migration (accounts, contacts, leads, opportunities, draft orders).

Four sub-commands, run from backend/ (nothing is applied without --commit):

  python -m scripts.import_salesforce extract-leads --source DIR --out DIR
      Writes Lead_2025_2026_active.csv (+ _review.csv) from the 230k-row Lead.csv.
  python -m scripts.import_salesforce users --source DIR --extract-dir DIR --out users.csv
      Writes the Salesforce user list (SfUserId, Name, Email, counts). Fill Name / Email
      later and re-run `import`: placeholder users are updated in place, never duplicated.
  python -m scripts.import_salesforce import --source DIR --extract-dir DIR --users users.csv \
        --work-dir DIR --as-user admin@company.com [--rates rates.csv] [--commit]
      Dry run by default: everything runs in one transaction that is rolled back, and the
      report shows what would be created and what was rejected and why.

  python -m scripts.import_salesforce hide-lead-accounts --work-dir DIR [--commit]
      Flags the accounts the import created from lead companies (ledger entity "company") as
      hidden. Needs db/add_account_is_hidden.sql applied first. Nothing is deleted.

Rules (see docs/SALESFORCE_IMPORT.md):
  * Accounts: all SF accounts; Lead companies without an account get one (hidden from the app,
    Approved). All are Approved. Industry maps onto the twelve Verticals (scripts/vertical_map.py).
  * Contacts: all, under their account. A duplicate business email is dropped (kept in remarks).
  * Leads: only the 2025/2026 active extract; imported into the Leads module. Website-form spam, job seekers and
    vendor pitches are screened out by extract-leads into Lead_2025_2026_spam.csv (docs/SALESFORCE_IMPORT.md).
  * Opportunities (Opportunities module): open, won (Closed Won, Contract Extension), Closed Lost (with the
    Salesforce loss reason, added to the Loss Reason list) and Hold (imported on hold, with the Salesforce hold
    reason; decision 2026-11-27: on hold counts nowhere until resumed).
  * Every Closed Won opportunity gets one Draft customer order, like the app does.
  * Re-running is safe: import_ledger.csv in --work-dir maps Salesforce Ids to CRM ids (entities "lead" and
    "opportunity"; rows from before the split, "initiative", are still recognised).
Raw data is processed locally only; reports and reject files carry Salesforce Ids and reasons, not data.
"""

import argparse
import asyncio
import csv
import re
import sys
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

from sqlalchemy import func, select, update

from app.models.accounts import Account, Contact
from app.models.config import AppSettings, Currency, LookupValue, SubStage
from app.models.lead import Lead, LeadClassificationValue, LeadHistory
from app.models.opportunity import (
    Opportunity,
    OpportunityClassificationValue,
    OpportunityHistory,
    OpportunityLineItem,
    OpportunityRevenueTerm,
)
from app.models.order import CustomerOrder
from app.models.sales_structure import Classification, ClassificationValue
from app.models.sequences import IdSequence
from app.models.users import Role, User
from app.schemas.enums import (
    AccountStatus,
    ContactStatus,
    EngagementStatus,
    LifecycleStatus,
    LookupCategory,
    MainStatus,
    OrderStatus,
    OrderType,
    RevenuePeriod,
    RevenueStatus,
    RoleCode,
    StageType,
)
from app.services.accounts import normalize_name
from scripts.vertical_map import INDUSTRY_TO_VERTICAL, NAME_OF

csv.field_size_limit(10**9)

# --- Mappings (edit here; every Salesforce value is mapped explicitly) --------------------------------------------

# Opportunity StageName -> CRM Opportunity sub-stage. "Hold" is not a stage: a held deal goes back to its last
# open stage (Last_StageName__c) and is imported on hold.
OPP_STAGE = {
    "Closed Won": "Closed Won",
    "Contract Extension": "Closed Won – Extension",
    "Opportunity Identification": "Opportunity Identification",
    "Client Meeting": "Client Meeting / Scope Discussion",
    "Services Scope Discussion": "Client Meeting / Scope Discussion",
    "Product Demo / Whitepaper presentation": "Solution Development",
    "Proposal Preparation": "Proposal Preparation",
    "Proposal Submission": "Proposal Submission",
    "Commercials Negotiation": "Commercial Negotiation",
    "Contract Finalization": "Contract Finalization",
    "Closed Lost": "Closed Lost",
}
HOLD_STAGE = "Hold"
HOLD_FALLBACK_STAGE = "Opportunity Identification"  # a held deal whose last open stage is unknown
# Salesforce loss / hold reasons are added to the CRM lists as they are (decision 2026-11-27); only obvious
# typos are fixed. Lookups match case-insensitively, so "Lost to Competitor" reuses "Lost to competitor".
REASON_FIXES = {"eligbility criterial not met": "Eligibility Criteria Not Met", "proposol on hold": "Proposal on Hold"}
OTHER_REASON = "Other"

# Lead Status (lower-cased) -> CRM Lead sub-stage. The many first-touch statuses (and their typos) all
# land in the first Lead stage; unknown statuses are rejected to the review file by extract-leads.
LEAD_STAGE_DEFAULT = "Active Dialogue"
LEAD_STAGE = {
    "active dialog": "Qualification",
    "interested ? expect meeting": "Qualification",
    "interested - expected meeting": "Qualification",
    "interested - expect meeting": "Qualification",
    "qualified": "Qualified",
}
LEAD_ACTIVE_STATUS = {
    "initial contact", "initital contact", "initial contaft", "intial contact", "cold", "active dialog", "qualified",
    "interested ? expect meeting", "interested - expected meeting", "interested - expect meeting", "read email",
    "early lead- open", "early lead- click",
}
LEAD_INACTIVE_STATUS = {"unqualified", "not interested"}

LEAD_SOURCE_ALIASES = {
    "zoom": "ZoomInfo", "zoom info": "ZoomInfo", "zoominfo": "ZoomInfo", "cold call": "Cold Outreach",
    "cold calling": "Cold Outreach", "outreach": "Cold Outreach", "trade show": "Event / Conference",
    "event": "Event / Conference", "customer event": "Event / Conference", "marketing event": "Event / Conference",
    "webinar": "Webinar", "marketing webinar": "Webinar", "employee referral": "Referral", "referral": "Referral",
    "partner": "Partner", "website": "Website", "linkedin": "LinkedIn", "marketing": "Marketing",
    "inside sales": "Inside Sales", "campaign": "Campaign", "purchased list": "Purchased List",
}
BUSINESS_CATEGORY = {
    "new customer": "New Customer – New Business",
    "new customer - new business": "New Customer – New Business",
    "existing customer - new business": "Existing Customer – New Business",
    "existing customer - existing business": "Existing Customer – Existing Business",
}
UNASSIGNED_SBU = "Unassigned"
UNASSIGNED_OFFERING = "Unassigned"
UNSPECIFIED_PRODUCT = "Unspecified"
# Opportunity line items (decision 2026-11-27): a line is a Product line when its Salesforce revenue stream is one of
# these, else Services. Salesforce fills Product__c on service lines too, so the stream decides, not the product.
PRODUCT_STREAMS = {"PRODUCT LICENSE", "SOFTWARE", "SAAS", "SAAS REVENUE STREAMS", "HARDWARE", "SUBSCRIPTION"}
STREAM_LABEL = {
    "IMPLEMENTATION SERVICES": "Implementation Services", "PROFESSIONAL SERVICES": "Professional Services",
    "PRODUCT LICENSE": "Product License", "AMC SUPPORT": "AMC Support", "MANAGED SERVICES": "Managed Services",
    "CONSULTING": "Consulting", "SAAS": "SaaS", "SAAS REVENUE STREAMS": "SaaS", "SOFTWARE": "Software",
    "HARDWARE": "Hardware", "TRAINING": "Training", "SUBSCRIPTION": "Subscription",
    "THIRD PARTY SERVICES": "Third Party Services", "T&M": "T&M",
}
PAYMENT_TERM_FIXES = {"30+days": "30 Days"}
# Revenue_Term__c.Milestone__c is mostly the revenue type (92% of rows: Implementation Services, T & M Based, AMC
# Support, Product License, SAAS, Payroll); the rest are milestone names, which take the line's revenue stream.
MILESTONE_TYPE = {**STREAM_LABEL, "T & M BASED": "T&M", "T & M": "T&M", "T": "T&M", "PAYROLL": "Managed Services"}
LAST_REVENUE_YEAR = 2100  # Salesforce has a few typo years (2209, 2210)
PLACEHOLDER_DOMAIN = "salesforce-import.invalid"
DEPARTMENTS = (  # (CRM department, substrings in the Salesforce text)
    ("IT", ("it", "information tech", "technology", "digital", "data", "infrastructure")),
    ("Finance", ("finance", "accounts", "treasury", "audit")),
    ("Procurement", ("procurement", "purchas", "supply", "sourcing", "logistics")),
    ("Operations", ("operation", "engineering", "delivery")),
    ("Business", ("sales", "marketing", "business", "executive", "corporate", "management")),
)


# --- Reading ------------------------------------------------------------------------------------------------------


def read_csv(path: Path) -> Iterator[dict]:
    """The exports mix UTF-8 and Windows-1252 lines, so decode line by line."""

    def lines() -> Iterator[str]:
        with open(path, "rb") as fh:
            for i, raw in enumerate(fh):
                if i == 0 and raw.startswith(b"\xef\xbb\xbf"):
                    raw = raw[3:]
                for enc in ("utf-8", "cp1252"):
                    try:
                        yield raw.decode(enc)
                        break
                    except UnicodeDecodeError:
                        continue
                else:
                    yield raw.decode("latin-1")

    yield from csv.DictReader(lines())


def s(row: dict, key: str) -> str:
    return (row.get(key) or "").strip()


def parse_date(value: str) -> date | None:
    try:
        d = date.fromisoformat((value or "").strip()[:10])
    except ValueError:
        return None
    return d if 1990 <= d.year <= 2100 else None


def parse_dt(value: str) -> datetime | None:
    d = parse_date(value)
    if d is None:
        return None
    try:
        t = datetime.fromisoformat(value.strip()[:19].replace(" ", "T"))
    except ValueError:
        t = datetime(d.year, d.month, d.day)
    return t.replace(tzinfo=UTC)


def month_end(d: date) -> date:
    """Revenue rows are monthly: Salesforce dates are month-ends, a few the 26th-29th."""
    return (d.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def money(value: str) -> float:
    try:
        return max(round(float(value), 2), 0.0)
    except (TypeError, ValueError):
        return 0.0


def clip(text: str, n: int) -> str | None:
    text = (text or "").strip()
    return text[:n] if text else None


# --- extract-leads / users ----------------------------------------------------------------------------------------

# Website-form noise. The public contact form is flooded with spam, job seekers and vendor pitches, none of
# which is a sales lead. Only leads from the Website source are screened; each rule is deliberately narrow, and
# anything doubtful (crypto mentions, partnership offers, "interested in your services") stays in the active
# file for a human. Excluded rows go to Lead_2025_2026_spam.csv with the reason, never silently dropped.
_SEO_PITCH = re.compile(r"SEO'?s working|your competitors|rank (your|higher)|backlink|free tool|promote your (site|website)|"
                        r"guest post|web traffic|lead generation (service|compan)", re.I)
_JOB_OR_STUDENT = re.compile(r"application for|apply(ing)? for|looking for (a )?job|job opportunit|internship|fresher|resume|"
                             r"curriculum vitae|follow-up on my application|hiring team|reference letter|recruit|\bhr contact|"
                             r"medical student", re.I)
_PARTNERSHIP_PITCH = re.compile(r"^\s*Subject:\s*(potential|exploring)\b[^.\n]{0,60}\bpartnership", re.I)


def website_spam_reason(row: dict) -> str | None:
    if s(row, "LeadSource").lower() != "website":
        return None
    company, desc = s(row, "Company"), s(row, "Lead_Description__c") or s(row, "Description")
    if len(desc) > 30 and desc.count("?") / len(desc) > 0.2:
        return "garbled text"
    if company.lower().startswith("google"):
        return "google-form spam"
    token = company.replace("\ufffd", "").strip()
    # Random mixed-case letters (e.g. "JsplsZmuHAn") are bot submissions; real company names have spaces or words.
    if re.fullmatch(r"[A-Za-z]{8,25}", token) and sum(c.isupper() for c in token[1:]) >= 3:
        return "random-letter company"
    head = desc[:400]
    if _SEO_PITCH.search(desc):
        return "SEO / marketing pitch"
    if _JOB_OR_STUDENT.search(head):
        return "job seeker / student"
    if _PARTNERSHIP_PITCH.search(desc):
        return "vendor partnership pitch"
    return None



def extract_leads(source: Path, out: Path) -> Counter:
    out.mkdir(parents=True, exist_ok=True)
    c: Counter = Counter()
    with open(out / "Lead_2025_2026_active.csv", "w", newline="", encoding="utf-8") as fa, \
         open(out / "Lead_2025_2026_review.csv", "w", newline="", encoding="utf-8") as fr,          open(out / "Lead_2025_2026_spam.csv", "w", newline="", encoding="utf-8") as fs:
        rows = read_csv(source / "Lead.csv")
        first = next(rows)
        wa = csv.DictWriter(fa, list(first))
        wr = csv.DictWriter(fr, [*first, "ReviewReason"])
        wsp = csv.DictWriter(fs, [*first, "SpamReason"])
        wa.writeheader()
        wr.writeheader()
        wsp.writeheader()
        for row in [first, *rows]:
            if s(row, "CreatedDate")[:4] not in ("2025", "2026"):
                c["outside 2025-26"] += 1
            elif s(row, "IsDeleted") == "1" or s(row, "MasterRecordId"):
                c["deleted or merged"] += 1
            elif s(row, "IsConverted") == "1":
                c["converted (excluded)"] += 1
            elif s(row, "Status").lower() in LEAD_INACTIVE_STATUS:
                c["inactive status (excluded)"] += 1
            elif s(row, "Status").lower() in LEAD_ACTIVE_STATUS:
                spam = website_spam_reason(row)
                if spam:
                    wsp.writerow({**row, "SpamReason": spam})
                    c["website spam (excluded)"] += 1
                else:
                    wa.writerow(row)
                    c["active, written"] += 1
            else:
                wr.writerow({**row, "ReviewReason": "status is not a valid lead status (column shift?)"})
                c["needs review"] += 1
    return c


def opp_is_importable(row: dict) -> bool:
    stage = s(row, "StageName")
    return s(row, "IsDeleted") != "1" and (stage in OPP_STAGE or stage == HOLD_STAGE)


def opp_outcome(row: dict) -> str:
    """won | lost | hold | open. Won deals stay won whatever their flags; a Lost / Hold flag on an open deal
    makes it lost / held (the flags win over a stale open stage)."""
    stage = s(row, "StageName")
    if OPP_STAGE.get(stage, "").startswith("Closed Won"):
        return "won"
    if stage == "Closed Lost" or s(row, "Lost__c") == "1":
        return "lost"
    if stage == HOLD_STAGE or s(row, "ON_HOLD__c") == "1":
        return "hold"
    return "open"


def reason_label(*values: str) -> str:
    """The first non-empty Salesforce reason, typo-fixed; "Other" when none is given."""
    raw = next((v.strip() for v in values if v and v.strip()), "")
    return REASON_FIXES.get(raw.lower(), raw) or OTHER_REASON


def collect_users(source: Path, extract_dir: Path, out: Path) -> int:
    counts: dict[str, Counter] = defaultdict(Counter)
    files = [("Accounts", source / "Account.csv", lambda r: s(r, "IsDeleted") != "1"),
             ("Contacts", source / "Contact.csv", lambda r: s(r, "IsDeleted") != "1"),
             ("Leads", extract_dir / "Lead_2025_2026_active.csv", lambda r: True),
             ("Opportunities", source / "Opportunity.csv", opp_is_importable)]
    for label, path, keep in files:
        if not path.exists():
            print(f"  (skipping {path.name}: not found)")
            continue
        for row in read_csv(path):
            if keep(row):
                for col in ("OwnerId", "CreatedById"):
                    if s(row, col):
                        counts[s(row, col)][label] += 1
    existing: dict[str, dict] = {}
    if out.exists():  # keep names / emails already filled in
        existing = {r["SfUserId"]: r for r in csv.DictReader(open(out, newline="", encoding="utf-8"))}
    with open(out, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["SfUserId", "Name", "Email", "Accounts", "Contacts", "Leads", "Opportunities"])
        for uid in sorted(counts, key=lambda u: -sum(counts[u].values())):
            old = existing.get(uid, {})
            w.writerow([uid, old.get("Name", ""), old.get("Email", ""), *(counts[uid][k] for k in ("Accounts", "Contacts", "Leads", "Opportunities"))])
    return len(counts)


# --- Import -------------------------------------------------------------------------------------------------------


@dataclass
class Options:
    source: Path
    extract_dir: Path
    users_file: Path
    work_dir: Path
    as_user: str
    rates_file: Path | None = None
    commit: bool = False


@dataclass
class Report:
    created: Counter = field(default_factory=Counter)
    skipped_existing: Counter = field(default_factory=Counter)
    rejected: Counter = field(default_factory=Counter)
    notes: Counter = field(default_factory=Counter)
    reject_rows: dict[str, list[tuple[str, str]]] = field(default_factory=lambda: defaultdict(list))

    def reject(self, entity: str, sf_id: str, reason: str) -> None:
        self.rejected[f"{entity}: {reason}"] += 1
        self.reject_rows[entity].append((sf_id, reason))


class Codes:
    """Block allocation of human-readable codes from id_sequences (same format as generate_code,
    without one SELECT ... FOR UPDATE per row)."""

    def __init__(self, seq: IdSequence, prefix: str):
        self.seq, self.prefix = seq, prefix

    def next(self) -> str:
        self.seq.last_number += 1
        return f"{self.prefix}-{self.seq.period_key}-{self.seq.last_number:04d}"


async def _codes(db, entity: str, prefix: str) -> Codes:
    year = str(datetime.now(UTC).year)
    seq = (await db.execute(select(IdSequence).where(IdSequence.entity_code == entity, IdSequence.period_key == year).with_for_update())).scalar_one_or_none()
    if seq is None:
        seq = IdSequence(id=uuid4(), entity_code=entity, period_key=year, last_number=0)
        db.add(seq)
        await db.flush()
    return Codes(seq, prefix)


def load_ledger(path: Path) -> dict[tuple[str, str], UUID]:
    if not path.exists():
        return {}
    return {(r["entity"], r["sf_id"]): UUID(r["crm_id"]) for r in csv.DictReader(open(path, newline="", encoding="utf-8"))}


def save_ledger(path: Path, ledger: dict[tuple[str, str], UUID]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["entity", "sf_id", "crm_id"])
        for (entity, sf_id), crm_id in ledger.items():
            w.writerow([entity, sf_id, crm_id])


def pick_department(text: str) -> tuple[str, bool]:
    """(CRM department, exact?). Anything unrecognised is Other and the original goes to remarks."""
    low = text.lower().strip()
    if not low:
        return "Other", True
    words = set(re.findall(r"[a-z]+", low))
    for dept, needles in DEPARTMENTS:
        if any((n in words) if len(n) <= 2 else (n in low) for n in needles):
            return dept, False
    return "Other", False


class Importer:
    def __init__(self, db, opts: Options, report: Report):
        self.db, self.opts, self.r = db, opts, report
        self.no_amount: set[UUID] = set()  # Salesforce had no Amount: the lines give the value
        self.ledger = load_ledger(opts.work_dir / "import_ledger.csv")
        self.new_ledger: dict[tuple[str, str], UUID] = {}
        self.users: dict[str, UUID] = {}
        self.accounts: dict[str, UUID] = {}  # SF account id -> CRM id
        self.account_obj: dict[UUID, Account] = {}
        self.by_name: dict[str, UUID] = {}  # normalized name -> account
        self.now = datetime.now(UTC)
        self.today = date.today()
        self.sf_account_names: dict[str, str] = {}  # SF account id -> name (competitors on lost deals)
        self.won_accounts: set[UUID] = set()
        self.open_opp_accounts: set[UUID] = set()
        self.lead_accounts: set[UUID] = set()
        # New lookup / classification rows have no relationship() to their users, so SQLAlchemy won't order the
        # inserts: flush them before anything that references them (sync) and children after their parent (drain).
        self.need_flush = False
        self.pending: list[tuple] = []

    # -- helpers
    async def sync(self) -> None:
        if self.need_flush:
            await self.db.flush()
            self.need_flush = False

    async def queue(self, record: Lead | Opportunity, sbu: str, account_id: UUID, order: CustomerOrder | None = None,
                    opened_at: SubStage | None = None) -> None:
        await self.sync()
        self.db.add(record)
        self.pending.append((record, sbu, account_id, order, opened_at))
        if len(self.pending) >= 500:
            await self.drain()

    async def drain(self) -> None:
        """Insert the queued leads / opportunities, then their history, classifications and draft orders."""
        await self.db.flush()
        self.need_flush = False
        sbu_ids = [self.class_value("SBU", sbu or UNASSIGNED_SBU) for _, sbu, _, _, _ in self.pending]
        self.unassigned_offering = self.class_value("OFFERING", UNASSIGNED_OFFERING)
        await self.sync()  # new SBU values must exist before the rows that point at them
        for (record, _, account_id, order, opened_at), sbu_id in zip(self.pending, sbu_ids, strict=True):
            self._attach(record, sbu_id, account_id, opened_at)
            if order is not None:
                self.db.add(order)
        await self.db.flush()
        self.pending.clear()

    def known(self, entity: str, sf_id: str) -> UUID | None:
        """Ledger rows from before the split into leads / opportunities are "initiative" rows."""
        return self.ledger.get((entity, sf_id)) or self.ledger.get(("initiative", sf_id))

    def remember(self, entity: str, sf_id: str, crm_id: UUID) -> None:
        self.ledger[(entity, sf_id)] = crm_id
        self.new_ledger[(entity, sf_id)] = crm_id

    def owner(self, sf_id: str) -> UUID:
        return self.users.get(sf_id) or self.admin_id

    async def ensure_sub_stages(self) -> None:
        """Every sub-stage the mapping targets must exist. A server seeded from an older baseline may lack one or
        spell it with a different dash (hyphen vs en dash): match those loosely, create the rest from the baseline."""
        from scripts.baseline import SUB_STAGES

        def norm(name: str) -> str:
            return re.sub(r"\s+", " ", name.replace("–", "-").replace("—", "-")).strip().lower()

        by_norm = {(m, norm(n)): row for (m, n), row in self.stages.items()}
        defs = {(m.value, n): (m, n, purpose, prob, kind, funnel, color, close_req)
                for m, n, purpose, prob, kind, funnel, color, close_req in SUB_STAGES}
        needed = [(MainStatus.LEAD.value, n) for n in sorted(set(LEAD_STAGE.values()) | {LEAD_STAGE_DEFAULT})] + [
            (MainStatus.OPPORTUNITY.value, n) for n in sorted(set(OPP_STAGE.values()))]
        for key in needed:
            if key in self.stages:
                continue
            if (key[0], norm(key[1])) in by_norm:
                self.stages[key] = by_norm[(key[0], norm(key[1]))]
                self.r.notes[f"sub-stage {key[1]!r} matched to an existing one with a different spelling"] += 1
                continue
            if key not in defs:
                raise SystemExit(f"Sub-stage {key} is not configured in this CRM and has no baseline definition.")
            _, name, purpose, prob, kind, funnel, color, close_req = defs[key]
            last = (await self.db.execute(select(func.max(SubStage.sort_order)))).scalar() or 0
            stage = SubStage(
                id=uuid4(), main_status=key[0], name=name, description=purpose, sort_order=last + 1,
                probability=prob, stage_type=kind.value, funnel_code=funnel.value if funnel else None, color=color,
                close_date_required=close_req, business_category_required=False, line_items_required=False,
                activity_purpose_id=None, is_active=True,
            )
            self.db.add(stage)
            await self.db.flush()
            self.stages[key] = stage
            self.r.created[f"sub-stage {name}"] += 1

    async def load_reference(self) -> None:
        db = self.db
        admin = (await db.execute(select(User).where(User.email == self.opts.as_user))).scalar_one_or_none()
        if admin is None:
            raise SystemExit(f"--as-user {self.opts.as_user!r} is not a CRM user.")
        self.admin_id = admin.id
        self.salesperson_role = (await db.execute(select(Role).where(Role.code == RoleCode.SALESPERSON.value))).scalar_one().id
        self.stages = {(x.main_status, x.name): x for x in (await db.execute(select(SubStage))).scalars()}
        await self.ensure_sub_stages()
        self.lookups = {(x.category, x.label.lower()): x for x in (await db.execute(select(LookupValue))).scalars()}
        self.classifications = {x.code: x for x in (await db.execute(select(Classification))).scalars()}
        self.values: dict[tuple[str, str], ClassificationValue] = {}
        self.value_codes: set[tuple[str, str]] = set()
        for v in (await db.execute(select(ClassificationValue))).scalars():
            self.values[(str(v.classification_id), v.name.lower())] = v
            self.value_codes.add((str(v.classification_id), v.code))
        self.currencies = {c.code for c in (await db.execute(select(Currency))).scalars()}
        self.rates = {c.code: float(c.rate_to_usd) for c in (await db.execute(select(Currency))).scalars()}
        if self.opts.rates_file:
            for row in csv.DictReader(open(self.opts.rates_file, newline="", encoding="utf-8")):
                if row["code"] not in self.currencies and (row.get("rate_to_usd") or "").strip():
                    self.db.add(Currency(id=uuid4(), code=row["code"], symbol=row.get("symbol") or row["code"],
                                         rate_to_usd=float(row["rate_to_usd"]), is_active=True))
                    self.currencies.add(row["code"])
                    self.rates[row["code"]] = float(row["rate_to_usd"])
                    self.r.created["currencies"] += 1
        settings = (await db.execute(select(AppSettings))).scalars().first()
        self.inactivity_months = settings.engagement_inactivity_months if settings else 6
        self.account_codes = await _codes(db, "ACCOUNT", "ACC")
        self.contact_codes = await _codes(db, "CONTACT", "CON")
        self.lead_codes = await _codes(db, "LEAD", "LD")
        self.opportunity_codes = await _codes(db, "OPPORTUNITY", "OP")
        self.order_codes = await _codes(db, "ORDER", "ORD")
        for acc in (await db.execute(select(Account.id, Account.name))).all():
            self.by_name.setdefault(normalize_name(acc.name) or acc.name.lower(), acc.id)

    def lookup(self, category: LookupCategory, label: str, *, create: bool = True) -> UUID | None:
        key = (category.value, label.lower())
        row = self.lookups.get(key)
        if row is None and create:
            order = 1 + max((x.sort_order for k, x in self.lookups.items() if k[0] == category.value), default=0)
            row = LookupValue(id=uuid4(), category=category.value, label=label, description=None, sort_order=order,
                              is_interaction=False, is_key_role=False, is_active=True)
            self.db.add(row)
            self.lookups[key] = row
            self.need_flush = True
            self.r.created[f"lookup {category.value}"] += 1
        return row.id if row else None

    def class_value(self, code: str, name: str) -> UUID | None:
        name = name.strip()
        if not name:
            return None
        cls = self.classifications.get(code)
        if cls is None:
            return None
        key = (str(cls.id), name.lower())
        row = self.values.get(key)
        if row is None:
            base = re.sub(r"[^A-Z0-9]+", "_", name.upper()).strip("_")[:36] or "VALUE"
            slug, i = base, 1
            while (str(cls.id), slug) in self.value_codes:  # different names can slug the same ("A/B" vs "A B")
                i += 1
                slug = f"{base}_{i}"
            self.value_codes.add((str(cls.id), slug))
            order = 1 + max((v.sort_order for k, v in self.values.items() if k[0] == str(cls.id)), default=0)
            row = ClassificationValue(id=uuid4(), classification_id=cls.id, code=slug, name=name[:100], description=None,
                                      sort_order=order, is_active=True)
            self.db.add(row)
            self.values[key] = row
            self.need_flush = True
            self.r.created[f"{code} values"] += 1
        return row.id

    def vertical(self, industry: str) -> UUID | None:
        """Salesforce Industry -> one of the company's twelve Verticals (scripts/vertical_map.py, seeded by
        db/seed_deployment.sql). No vertical where the map says none or does not know the Industry (reported)."""
        if not industry.strip():
            return None
        key = industry.strip().lower()
        if key not in INDUSTRY_TO_VERTICAL:
            self.r.notes[f"Industry {industry.strip()!r} not in scripts/vertical_map.py: account left without a vertical"] += 1
            return None
        code = INDUSTRY_TO_VERTICAL[key]
        return self.class_value("VERTICAL", NAME_OF[code]) if code else None

    # -- users
    async def import_users(self) -> None:
        existing = {u.email.lower(): u for u in (await self.db.execute(select(User))).scalars()}
        by_id = {u.id: u for u in existing.values()}
        for row in csv.DictReader(open(self.opts.users_file, newline="", encoding="utf-8")):
            sf_id, name, email = s(row, "SfUserId"), s(row, "Name"), s(row, "Email").lower()
            if not sf_id:
                continue
            placeholder = f"sf_{sf_id}@{PLACEHOLDER_DOMAIN}"
            linked = by_id.get(self.known("user", sf_id) or UUID(int=0))
            real = existing.get(email) if email else None
            if real is not None and (linked is None or linked.id != real.id):
                self.users[sf_id] = real.id  # a real CRM user already has this email: use them
                if linked is not None:
                    self.r.notes["placeholder users replaced by an existing CRM user (left inactive)"] += 1
                self.remember("user", sf_id, real.id)
                continue
            if linked is not None:  # placeholder from an earlier run: fill in the real details
                # Only a placeholder is filled in: a real user keeps the name, email and active flag the CRM has
                # (re-running must not re-activate users switched off on purpose, or rename people with two SF logins).
                if email and name and linked.email.endswith(f"@{PLACEHOLDER_DOMAIN}"):
                    linked.email, linked.ldap_username, linked.full_name, linked.is_active = email, email, name, True
                    linked.updated_at = self.now
                    self.r.created["placeholder users updated with real details"] += 1
                self.users[sf_id] = linked.id
                continue
            user = User(id=uuid4(), ldap_username=email or f"sf_{sf_id}", full_name=name or f"Salesforce user {sf_id}",
                        job_title=None, email=email or placeholder, role_id=self.salesperson_role,
                        is_active=bool(email and name), created_at=self.now, updated_at=self.now)
            self.db.add(user)
            existing[user.email.lower()] = user
            by_id[user.id] = user
            self.users[sf_id] = user.id
            self.remember("user", sf_id, user.id)
            self.r.created["users" if email else "placeholder users (inactive)"] += 1
        for (entity, sf_id), crm_id in self.ledger.items():
            if entity == "user":
                self.users.setdefault(sf_id, crm_id)
        await self.db.flush()

    # -- accounts
    async def import_accounts(self) -> None:
        for (entity, sf_id), crm_id in self.ledger.items():
            if entity == "account":
                self.accounts[sf_id] = crm_id
        pending_parents: list[tuple[UUID, str]] = []
        batch = 0
        for row in read_csv(self.opts.source / "Account.csv"):
            sf_id = s(row, "Id")
            self.sf_account_names[sf_id] = s(row, "Name")
            if s(row, "IsDeleted") == "1" or s(row, "MasterRecordId"):
                self.r.reject("account", sf_id, "deleted or merged")
                continue
            if sf_id in self.accounts:
                self.r.skipped_existing["accounts"] += 1
                continue
            name = clip(s(row, "Name"), 255)
            if not name:
                self.r.reject("account", sf_id, "no name")
                continue
            currency = s(row, "CurrencyIsoCode") or "USD"
            if currency not in self.currencies:
                self.r.reject("account", sf_id, f"currency {currency} not configured")
                continue
            owner = self.owner(s(row, "OwnerId"))
            addr = ", ".join(p for p in (s(row, "BillingStreet"), s(row, "BillingCity"), s(row, "BillingState"),
                                         s(row, "BillingPostalCode"), s(row, "BillingCountry")) if p)
            vertical = self.vertical(s(row, "Industry"))
            created = parse_dt(s(row, "CreatedDate")) or self.now
            acc = Account(
                id=uuid4(), code=self.account_codes.next(), name=name, owner_id=owner, account_type_id=None,
                parent_account_id=None, hq=None, geography_id=None, region_id=None, vertical_value_id=vertical,
                phone=clip(s(row, "Phone"), 60), website=clip(s(row, "Website"), 255), currency=currency,
                billing_address=clip(addr, 500), description=clip(s(row, "Description"), 4000), is_strategic=False,
                account_status=AccountStatus.APPROVED.value, lifecycle_status=LifecycleStatus.PROSPECT.value,
                engagement_status=EngagementStatus.ACTIVE.value,
                last_interaction_date=parse_date(s(row, "LastActivityDate")), verified_customer_since=None,
                created_by=self.users.get(s(row, "CreatedById")) or owner, created_at=created, updated_at=created,
            )
            await self.sync()
            self.db.add(acc)
            self.accounts[sf_id] = acc.id
            self.account_obj[acc.id] = acc
            self.by_name.setdefault(normalize_name(name) or name.lower(), acc.id)
            self.remember("account", sf_id, acc.id)
            self.r.created["accounts"] += 1
            if s(row, "ParentId"):
                pending_parents.append((acc.id, s(row, "ParentId")))
            batch += 1
            if batch % 2000 == 0:
                await self.db.flush()
        await self.db.flush()
        for acc_id, parent_sf in pending_parents:
            parent = self.accounts.get(parent_sf)
            if parent and parent != acc_id and acc_id in self.account_obj:
                self.account_obj[acc_id].parent_account_id = parent
        await self.db.flush()

    # -- contacts
    async def import_contacts(self) -> None:
        emails = {e.lower() for e in (await self.db.execute(select(Contact.email).where(Contact.email.is_not(None)))).scalars()}
        dept_ids = {d: self.lookup(LookupCategory.DEPARTMENT, d) for d in ("IT", "Business", "Finance", "Procurement", "Operations", "Other")}
        await self.sync()
        n = 0
        for row in read_csv(self.opts.source / "Contact.csv"):
            sf_id = s(row, "Id")
            if s(row, "IsDeleted") == "1" or s(row, "MasterRecordId"):
                self.r.reject("contact", sf_id, "deleted or merged")
                continue
            if self.known("contact", sf_id):
                self.r.skipped_existing["contacts"] += 1
                continue
            account_id = self.accounts.get(s(row, "AccountId"))
            if account_id is None:
                self.r.reject("contact", sf_id, "account not in the export")
                continue
            remarks = []
            email = s(row, "Email").lower() or None
            if email and email in emails:
                remarks.append(f"Email {email} is also used by another contact in Salesforce; not unique, so not stored.")
                email = None
            elif email:
                emails.add(email)
            dept, exact = pick_department(s(row, "Department"))
            if not exact:
                remarks.append(f"Salesforce department: {s(row, 'Department')}")
            if s(row, "Description"):
                remarks.append(s(row, "Description"))
            created = parse_dt(s(row, "CreatedDate")) or self.now
            owner = self.owner(s(row, "OwnerId"))
            contact = Contact(
                id=uuid4(), code=self.contact_codes.next(), account_id=account_id,
                first_name=clip(s(row, "FirstName"), 100) or "-", last_name=clip(s(row, "LastName"), 100) or "-",
                designation=clip(s(row, "Title"), 255), department_id=dept_ids[dept], email=email,
                mobile=clip(s(row, "MobilePhone"), 60), office_phone=clip(s(row, "Phone"), 60), account_role_id=None,
                status=ContactStatus.ACTIVE.value, remarks=clip("\n".join(remarks), 4000),
                created_by=self.users.get(s(row, "CreatedById")) or owner, created_at=created, updated_at=created,
            )
            self.db.add(contact)
            self.remember("contact", sf_id, contact.id)
            self.r.created["contacts"] += 1
            n += 1
            if n % 2000 == 0:
                await self.db.flush()
        await self.db.flush()

    # -- leads and opportunities
    def _opportunity(self, *, name, account_id, stage: SubStage, owner, created_by, currency, value, created, effective,
                     expected_close=None, actual_close=None, lead_source=None, business_category=None, description=None,
                     bant_need=None, next_step=None, rate=None, value_usd=None) -> Opportunity:
        # Salesforce's own rate and USD figure win; without them the CRM rate (decision 2026-12-08).
        rate = 1.0 if currency == "USD" else rate or self.rates.get(currency, 1.0)
        value_usd = value if currency == "USD" else value_usd or round((value or 0) * rate, 2)
        return Opportunity(
            exchange_rate=rate, estimated_value_usd=value_usd or 0,
            id=uuid4(), code=self.opportunity_codes.next(), name=name, account_id=account_id, lead_id=None,
            sub_stage_id=stage.id, stage_effective_date=effective, owner_id=owner,
            geography_id=None, region_id=None, lead_type_id=None, lead_source_id=lead_source,
            business_category_id=business_category, currency=currency, provisional_value=value, estimated_value=value,
            probability=stage.probability, probability_overridden=False, probability_justification=None,
            expected_close_date=expected_close, actual_close_date=actual_close, next_step=clip(next_step, 255),
            next_follow_up_date=None, description=clip(description, 4000), bant_budget=None, bant_authority=None,
            bant_need=bant_need, bant_timeline=None, qualification_remarks=None, loss_reason_id=None,
            closure_remarks="Imported from Salesforce" if actual_close else None, on_hold=False, hold_reason_id=None,
            hold_remarks=None, hold_resume_date=None, origin_opportunity_id=None, origin_type=None, origin_at=None,
            created_by=created_by, updated_by=created_by, created_at=created, updated_at=created,
        )

    def _lead(self, *, name, account_id, stage: SubStage, owner, created_by, currency, created, lead_type=None,
              lead_source=None, description=None) -> Lead:
        return Lead(
            id=uuid4(), code=self.lead_codes.next(), name=name, account_id=account_id, sub_stage_id=stage.id,
            stage_effective_date=min(created.date(), self.today), owner_id=owner, geography_id=None,
            region_id=None, lead_type_id=lead_type, lead_source_id=lead_source, business_category_id=None,
            currency=currency, provisional_value=0.0, indicative_value=0.0, indicative_value_usd=0.0,
            exchange_rate=self.rates.get(currency, 1.0), next_step=None, next_follow_up_date=None,
            description=clip(description, 4000), bant_budget=None, bant_authority=None, bant_need=None, bant_timeline=None,
            qualification_remarks=None, status="open", disposition=None, disposition_remarks=None, disposition_date=None,
            created_by=created_by, updated_by=created_by, created_at=created, updated_at=created,
        )

    def _attach(self, record: Lead | Opportunity, sbu_id: UUID | None, account_id: UUID, opened_at: SubStage | None) -> None:
        """Stage history (one row; a closed-lost deal also gets the open stage it was lost from, on its creation
        date), the Vertical classification, and the SBU: on a lead's header; on an opportunity, one line worth its
        value (Services, offering Unassigned) that the line_items step replaces with the Salesforce lines."""
        is_lead = isinstance(record, Lead)
        history, value, fk = (LeadHistory, LeadClassificationValue, "lead_id") if is_lead else (
            OpportunityHistory, OpportunityClassificationValue, "opportunity_id")
        rows = []
        if opened_at is not None:
            rows.append((opened_at.id, min(record.created_at.date(), record.stage_effective_date), opened_at.probability, None))
        rows.append((record.sub_stage_id, record.stage_effective_date, getattr(record, "probability", 0),
                     opened_at.id if opened_at is not None else None))
        for stage_id, effective, probability, from_stage in rows:
            extra = {} if is_lead else {"probability": probability}
            self.db.add(history(
                id=uuid4(), **{fk: record.id}, from_sub_stage_id=from_stage, to_sub_stage_id=stage_id, effective_date=effective,
                is_backward=False, remarks="Imported from Salesforce", changed_by=record.created_by, recorded_at=self.now, **extra,
            ))
        if sbu_id and is_lead and "SBU" in self.classifications:
            self.db.add(value(id=uuid4(), **{fk: record.id}, classification_id=self.classifications["SBU"].id, value_id=sbu_id))
        elif sbu_id and not is_lead:
            self.db.add(OpportunityLineItem(
                id=uuid4(), opportunity_id=record.id, line_number=1, sbu_value_id=sbu_id, item_type="Services",
                offering_value_id=self.unassigned_offering, product_value_id=None, description=record.name[:500],
                quantity=None, unit_price=None, line_value=record.estimated_value or 0,
                line_value_usd=record.estimated_value_usd or 0, revenue_stream_id=None, arr=None,
                remarks=None))
        acc = self.account_obj.get(account_id)
        if acc is not None and acc.vertical_value_id and "VERTICAL" in self.classifications:
            self.db.add(value(id=uuid4(), **{fk: record.id}, classification_id=self.classifications["VERTICAL"].id,
                              value_id=acc.vertical_value_id))

    def _lead_source(self, raw: str) -> UUID | None:
        low = raw.lower().strip()
        if not low:
            return None
        label = LEAD_SOURCE_ALIASES.get(low) or (self.lookups[("LEAD_SOURCE", low)].label if ("LEAD_SOURCE", low) in self.lookups else "Other")
        return self.lookup(LookupCategory.LEAD_SOURCE, label)

    def _open_stage(self, sf_stage: str) -> SubStage:
        """The open Opportunity sub-stage a Salesforce stage name maps to; the fallback for anything else (Hold,
        closed stages, blanks)."""
        name = OPP_STAGE.get(sf_stage)
        stage = self.stages.get((MainStatus.OPPORTUNITY.value, name)) if name else None
        if stage is None or stage.stage_type != StageType.OPEN.value:
            stage = self.stages[(MainStatus.OPPORTUNITY.value, HOLD_FALLBACK_STAGE)]
        return stage

    async def import_opportunities(self) -> None:
        for row in read_csv(self.opts.source / "Opportunity.csv"):
            sf_id, stage_name = s(row, "Id"), s(row, "StageName")
            if s(row, "IsDeleted") == "1":
                self.r.notes["opportunities ignored: deleted"] += 1
                continue
            if not opp_is_importable(row):
                self.r.reject("opportunity", sf_id, f"unmapped stage {stage_name!r}")
                continue
            if self.known("opportunity", sf_id):
                self.r.skipped_existing["opportunities"] += 1
                continue
            account_id = self.accounts.get(s(row, "AccountId"))
            if account_id is None:
                self.r.reject("opportunity", sf_id, "account not in the export")
                continue
            currency = s(row, "CurrencyIsoCode") or "USD"
            if currency not in self.currencies:
                self.r.reject("opportunity", sf_id, f"currency {currency} not configured")
                continue
            outcome = opp_outcome(row)
            won, lost, held = outcome == "won", outcome == "lost", outcome == "hold"
            opened_at = None
            if lost:
                stage = self.stages[(MainStatus.OPPORTUNITY.value, "Closed Lost")]
                opened_at = self._open_stage(s(row, "Last_StageName__c"))  # the stage it was lost from
            elif held:
                stage = self._open_stage(stage_name if stage_name != HOLD_STAGE else s(row, "Last_StageName__c"))
            else:
                stage = self.stages[(MainStatus.OPPORTUNITY.value, OPP_STAGE[stage_name])]
            created = parse_dt(s(row, "CreatedDate")) or self.now
            close = parse_date(s(row, "CloseDate"))
            stage_change = parse_date(s(row, "LastStageChangeDate")) or parse_date(s(row, "LastModifiedDate")) or created.date()
            actual = None
            if won or lost:
                actual = close if close and close <= self.today else min(stage_change, self.today)
                effective = actual
            else:
                effective = min(stage_change, self.today)
            owner = self.owner(s(row, "OwnerId"))
            category = BUSINESS_CATEGORY.get(s(row, "Type").lower())
            desc = s(row, "Description")
            si = self._opportunity(
                name=clip(s(row, "Name"), 255) or f"Salesforce opportunity {sf_id}", account_id=account_id,
                stage=stage, owner=owner,
                created_by=self.users.get(s(row, "CreatedById")) or owner, currency=currency,
                value=money(s(row, "Amount")), created=created, effective=effective, expected_close=close,
                actual_close=actual, lead_source=self._lead_source(s(row, "LeadSource")),
                business_category=self.lookup(LookupCategory.BUSINESS_CATEGORY, category) if category else None,
                rate=1 / money(s(row, "Currency_Rate__c")) if money(s(row, "Currency_Rate__c")) else None,
                value_usd=money(s(row, "Total_Order_Value_USD__c")) or None,
                description=desc, bant_need=clip(desc, 500) or "Imported from Salesforce", next_step=s(row, "NextStep"),
            )
            si.legacy_code = s(row, "Opportunity_number_new__c") or None  # the number users know from Salesforce
            if not s(row, "Amount").strip():
                self.no_amount.add(si.id)
            if lost:
                si.loss_reason_id = self.lookup(LookupCategory.LOSS_REASON, reason_label(s(row, "Lost_Reason__c"), s(row, "Hold_Lost_Reason__c")))
                competitor = self.sf_account_names.get(s(row, "LOST_TO_COMPETITOR__c"))
                si.closure_remarks = clip("\n".join(p for p in (
                    s(row, "Lost_Description__c") or s(row, "Hold_Lost_Description__c"),
                    f"Lost to competitor: {competitor}" if competitor else "",
                ) if p) or "Imported from Salesforce (Closed Lost)", 4000)
            if held:
                si.on_hold = True
                si.hold_reason_id = self.lookup(LookupCategory.HOLD_REASON, reason_label(s(row, "Hold_Reason__c"), s(row, "Hold_Lost_Reason__c")))
                si.hold_remarks = clip(s(row, "Hold_Description__c") or s(row, "Hold_Lost_Description__c"), 4000) or "Imported from Salesforce (Hold)"
            order = None
            self.remember("opportunity", sf_id, si.id)
            self.r.created[f"opportunities {outcome}"] += 1
            if won:
                self.won_accounts.add(account_id)
                order = CustomerOrder(
                    id=uuid4(), code=self.order_codes.next(), account_id=account_id, opportunity_id=si.id,
                    customer_reference=clip(s(row, "CONTRACT_PO_NUMBER__c"), 255), order_date=None,
                    order_value=si.estimated_value, currency=currency, exchange_rate=si.exchange_rate,
                    order_value_usd=si.estimated_value_usd, status=OrderStatus.DRAFT.value,
                    order_type=OrderType.CURRENT.value, expected_completion_date=None, actual_completion_date=None,
                    salesperson_id=owner, cancellation_reason=None, variance_reason=None,
                    remarks=f"Created from the Salesforce import of {si.code}; replace the value with the PO value.",
                    created_by=si.created_by, created_at=created, updated_at=created,
                )
                self.r.created["draft orders"] += 1
            elif outcome == "open":  # lost and held deals count nowhere (decision 2026-11-27)
                self.open_opp_accounts.add(account_id)
            await self.queue(si, s(row, "SRSBU__c"), account_id, order, opened_at)
        await self.drain()

    async def import_leads(self) -> None:
        path = self.opts.extract_dir / "Lead_2025_2026_active.csv"
        if not path.exists():
            self.r.notes["leads: Lead_2025_2026_active.csv not found, run extract-leads first"] += 1
            return
        for (entity, key), crm_id in self.ledger.items():
            if entity == "company":
                self.by_name.setdefault(key, crm_id)
        for row in read_csv(path):
            sf_id = s(row, "Id")
            if self.known("lead", sf_id):
                self.r.skipped_existing["leads"] += 1
                continue
            company = clip(s(row, "Company"), 255)
            if not company:
                self.r.reject("lead", sf_id, "no company")
                continue
            currency = s(row, "CurrencyIsoCode") or "USD"
            if currency not in self.currencies:
                self.r.reject("lead", sf_id, f"currency {currency} not configured")
                continue
            owner = self.owner(s(row, "OwnerId"))
            created = parse_dt(s(row, "CreatedDate")) or self.now
            key = normalize_name(company) or company.lower()
            account_id = self.by_name.get(key)
            if account_id is None:
                addr = ", ".join(p for p in (s(row, "Street"), s(row, "City"), s(row, "State"), s(row, "PostalCode"), s(row, "Country")) if p)
                acc = Account(
                    id=uuid4(), code=self.account_codes.next(), name=company, owner_id=owner, account_type_id=None,
                    parent_account_id=None, hq=None, geography_id=None, region_id=None,
                    vertical_value_id=None,  # the lead Industry picklist is free text: not turned into Vertical values
                    phone=clip(s(row, "Phone"), 60), website=clip(s(row, "Website"), 255), currency=currency,
                    billing_address=clip(addr, 500), description=None, is_strategic=False,
                    account_status=AccountStatus.APPROVED.value, lifecycle_status=LifecycleStatus.PROSPECT.value,
                    engagement_status=EngagementStatus.ACTIVE.value, last_interaction_date=None,
                    verified_customer_since=None, is_hidden=True, created_by=owner, created_at=created, updated_at=created,
                )
                await self.sync()
                self.db.add(acc)
                await self.db.flush()
                account_id = acc.id
                self.account_obj[acc.id] = acc
                self.by_name[key] = acc.id
                self.remember("company", key, acc.id)
                self.r.created["accounts (from lead companies)"] += 1
            stage_name = LEAD_STAGE.get(s(row, "Status").lower(), LEAD_STAGE_DEFAULT)
            stage = self.stages[(MainStatus.LEAD.value, stage_name)]
            person = ", ".join(p for p in (" ".join(x for x in (s(row, "FirstName"), s(row, "LastName")) if x), s(row, "Title"),
                                            s(row, "Email"), s(row, "Phone") or s(row, "MobilePhone")) if p)
            desc = "\n".join(p for p in (s(row, "Lead_Description__c") or s(row, "Description"), f"Lead contact: {person}" if person else "") if p)
            offering = s(row, "Competency_Product_Line__c") or s(row, "Business_Unit__c")
            lead_type = {"green field lead": "Green Field Lead", "existing account new lead": "Existing Account New Lead"}.get(s(row, "Lead_Type__c").lower())
            lead = self._lead(
                name=f"{company} – {offering or 'Lead'}"[:255], account_id=account_id, stage=stage, owner=owner,
                created_by=self.users.get(s(row, "CreatedById")) or owner, currency=currency, created=created,
                lead_type=self.lookup(LookupCategory.LEAD_TYPE, lead_type) if lead_type else None,
                lead_source=self._lead_source(s(row, "LeadSource")), description=desc,
            )
            self.remember("lead", sf_id, lead.id)
            self.lead_accounts.add(account_id)
            self.r.created["leads"] += 1
            await self.queue(lead, s(row, "Business_Unit__c"), account_id)
        await self.drain()

    async def derive_account_state(self) -> None:
        """Same precedence as services.accounts.recalc_lifecycle (Customer > Opportunity > Lead > Prospect),
        and Active = interaction (else creation date) within the inactivity threshold."""
        won, opp, lead = self.won_accounts, self.open_opp_accounts, self.lead_accounts
        # Accounts that already existed in the CRM and received new leads / deals are re-derived too.
        for acc in (await self.db.execute(select(Account).where(Account.id.in_((won | opp | lead) - set(self.account_obj))))).scalars():
            self.account_obj[acc.id] = acc
        cutoff = self.today - timedelta(days=30 * self.inactivity_months)
        for acc in self.account_obj.values():
            acc.lifecycle_status = (LifecycleStatus.CUSTOMER if acc.id in won else LifecycleStatus.OPPORTUNITY if acc.id in opp
                                    else LifecycleStatus.LEAD if acc.id in lead else LifecycleStatus.PROSPECT).value
            reference = acc.last_interaction_date or acc.created_at.date()
            acc.engagement_status = (EngagementStatus.ACTIVE if reference >= cutoff else EngagementStatus.DORMANT).value
        await self.db.flush()


    # -- opportunity line items and revenue terms (decision 2026-11-27)
    async def import_line_items(self) -> None:
        """Salesforce lines (Opportunity_Line_Item__c) and their revenue schedules (Revenue_Term__c) for every
        imported opportunity. The first time an opportunity gets its Salesforce lines, the placeholder line made at
        import / migration is replaced. Opportunities keep the Salesforce Amount. Ledger entities opp_line / revenue_term make a re-run
        safe; report_value_mismatch.csv lists opportunities whose value differs from their lines."""
        sbu_of = {s(row, "Id"): s(row, "SRSBU__c") for row in read_csv(self.opts.source / "Opportunity.csv")}
        opps = {o.id: o for o in (await self.db.execute(select(Opportunity))).scalars()}
        current: dict[UUID, list[tuple[UUID, int]]] = defaultdict(list)
        for line_id, opp_id, number in (await self.db.execute(
            select(OpportunityLineItem.id, OpportunityLineItem.opportunity_id, OpportunityLineItem.line_number))).tuples():
            current[opp_id].append((line_id, number))
        by_opp: dict[str, list[dict]] = defaultdict(list)
        for row in read_csv(self.opts.source / "Opportunity_Line_Item__c.csv"):
            if s(row, "IsDeleted") == "1":
                self.r.notes["line items ignored: deleted"] += 1
                continue
            by_opp[s(row, "Opportunity_ID__c")].append(row)

        touched: set[UUID] = set()
        drop: list[UUID] = []
        plan: list[tuple[UUID, str, int, list[dict]]] = []  # (opportunity, Salesforce id, last kept number, new rows)
        for opp_sf, rows in by_opp.items():
            opp_id = self.known("opportunity", opp_sf)
            if opp_id is None or opp_id not in opps:
                self.r.notes["line items of opportunities not imported (ignored)"] += len(rows)
                continue
            new = [r for r in rows if not self.known("opp_line", s(r, "Id"))]
            if not new:
                self.r.skipped_existing["opportunity line items"] += len(rows)
                continue
            sf_line_ids = {self.known("opp_line", s(r, "Id")) for r in rows} - {None}
            kept = [(i, n) for i, n in current[opp_id] if i in sf_line_ids]
            placeholders = [i for i, _ in current[opp_id] if i not in sf_line_ids]
            drop += placeholders
            self.r.notes["placeholder lines replaced"] += len(placeholders)
            plan.append((opp_id, opp_sf, max((n for _, n in kept), default=0), new))
        # Placeholders go first, so the new lines can take their numbers.
        for start in range(0, len(drop), 500):
            await self.db.execute(OpportunityLineItem.__table__.delete().where(OpportunityLineItem.id.in_(drop[start:start + 500])))
        for opp_id, opp_sf, number, new in plan:
            sbu_id = self.class_value("SBU", sbu_of.get(opp_sf) or UNASSIGNED_SBU)
            for row in sorted(new, key=lambda r: (s(r, "CreatedDate"), s(r, "Name"))):
                number += 1
                line = self._line(row, opp_id, number, sbu_id)
                line.line_value_usd = round(line.line_value * opps[opp_id].exchange_rate, 2)
                await self.sync()  # new classification values / lookups first (no relationship() orders them)
                self.db.add(line)
                self.remember("opp_line", s(row, "Id"), line.id)
                self.r.created["opportunity line items"] += 1
            touched.add(opp_id)
        await self.sync()
        await self.db.flush()

        line_info = {
            line_id: (opp_id, stream_id, desc) for line_id, opp_id, stream_id, desc in (await self.db.execute(
                select(OpportunityLineItem.id, OpportunityLineItem.opportunity_id, OpportunityLineItem.revenue_stream_id,
                       OpportunityLineItem.description))).tuples()
        }
        for row in read_csv(self.opts.source / "Revenue_Term__c.csv"):
            sf_id = s(row, "Id")
            if s(row, "IsDeleted") == "1" or self.known("revenue_term", sf_id):
                if s(row, "IsDeleted") != "1":
                    self.r.skipped_existing["revenue terms"] += 1
                continue
            line_id = self.known("opp_line", s(row, "Opportunity_line_item_id__c"))
            if line_id is None:
                self.r.notes["revenue terms of lines not imported (ignored)"] += 1
                continue
            when = parse_date(s(row, "Revenue_Date__c"))
            if when is None or when.year > LAST_REVENUE_YEAR:
                self.r.reject("revenue_term", sf_id, f"bad revenue date {s(row, 'Revenue_Date__c')!r}")
                continue
            term = s(row, "Revenue_Term__c")
            term = PAYMENT_TERM_FIXES.get(term.lower(), term)
            sr_no = s(row, "srNo__c")
            recognized = s(row, "Recognized_Amount__c")
            remarks = " · ".join(x for x in (s(row, "Milestone_Description__c"), s(row, "Change_Reason__c")) if x)
            opp_id, line_stream, line_desc = line_info[line_id]
            milestone = s(row, "Milestone__c")
            type_label = MILESTONE_TYPE.get(milestone.upper())
            revenue_type = self.lookup(LookupCategory.REVENUE_STREAM, type_label, create=False) if type_label else None
            recognized_value = money(recognized) if recognized else None
            term_row = OpportunityRevenueTerm(
                id=uuid4(), opportunity_id=opp_id, line_item_id=line_id, sr_no=int(float(sr_no)) if sr_no else 0,
                # Revenue tab: description, type, month (its end), value, status (2026-11-29).
                description=clip(s(row, "Milestone_Description__c") or (milestone if type_label is None else "") or line_desc, 300),
                revenue_type_id=revenue_type or line_stream, period_type=RevenuePeriod.MONTH.value,
                revenue_date=month_end(when), amount=money(s(row, "Milestone_Amount__c")),
                amount_usd=round(money(s(row, "Milestone_Amount__c")) * opps[opp_id].exchange_rate, 2),
                status=(RevenueStatus.RECOGNIZED if recognized_value else RevenueStatus.PROJECTED).value,
                milestone=clip(milestone, 300),
                payment_term_id=self.lookup(LookupCategory.PAYMENT_TERM, term) if term else None,
                recognized_amount=recognized_value, remarks=remarks or None,
            )
            await self.sync()
            self.db.add(term_row)
            self.remember("revenue_term", sf_id, term_row.id)
            self.r.created["revenue terms"] += 1
            if self.r.created["revenue terms"] % 5000 == 0:
                await self.db.flush()
        await self.db.flush()
        await self._value_from_lines(touched, {v: k[1] for k, v in self.ledger.items() if k[0] in ("opportunity", "initiative")})

    def _line(self, row: dict, opp_id: UUID, number: int, sbu_id: UUID | None) -> OpportunityLineItem:
        stream_raw = s(row, "Revenue_Stream__c").upper()
        stream = STREAM_LABEL.get(stream_raw)
        product = s(row, "Product__c")
        product = "" if product.lower() in ("", "none") else product
        is_product = stream_raw in PRODUCT_STREAMS
        offering = s(row, "Competency__c") or s(row, "Pillar__c") or UNASSIGNED_OFFERING
        sold = (product or UNSPECIFIED_PRODUCT) if is_product else offering
        notes = [f"Salesforce line {s(row, 'Name')}"]
        if not is_product and product:
            notes.append(f"Product: {product}")  # kept: a Services line names its offering, not a product
        if stream_raw and stream is None:
            notes.append(f"Revenue stream: {s(row, 'Revenue_Stream__c')}")
        arr = s(row, "ARR_Annual_Recurring_Revenue__c")
        return OpportunityLineItem(
            id=uuid4(), opportunity_id=opp_id, line_number=number, sbu_value_id=sbu_id,
            item_type="Product" if is_product else "Services",
            offering_value_id=None if is_product else self.class_value("OFFERING", offering),
            product_value_id=self.class_value("PRODUCT", product or UNSPECIFIED_PRODUCT) if is_product else None,
            description=clip(f"{sold} – {stream}" if stream else sold, 500) or sold, quantity=None, unit_price=None,
            line_value=money(s(row, "Total_Value__c")), revenue_stream_id=self.lookup(LookupCategory.REVENUE_STREAM, stream) if stream else None,
            arr=money(arr) if arr and money(arr) else None, remarks=" · ".join(notes),
        )

    async def _value_from_lines(self, touched: set[UUID], sf_of: dict[UUID, str]) -> None:
        """The Salesforce Amount is kept in every stage (decision 2026-12-08, replacing the revaluation of open deals
        to their lines); differences are reported for the sales team to check. Without an Amount there is nothing to
        keep: the value is the sum of the lines."""
        if not touched:
            return
        sums: dict[UUID, tuple[float, float]] = {}
        ids = list(touched)
        for start in range(0, len(ids), 500):
            for opp_id, total, usd in (await self.db.execute(
                select(OpportunityLineItem.opportunity_id, func.sum(OpportunityLineItem.line_value),
                       func.sum(OpportunityLineItem.line_value_usd))
                .where(OpportunityLineItem.opportunity_id.in_(ids[start:start + 500]))
                .group_by(OpportunityLineItem.opportunity_id))).tuples():
                sums[opp_id] = (float(total or 0), float(usd or 0))
        mismatches = []
        for opp in (await self.db.execute(select(Opportunity).where(Opportunity.id.in_(ids)))).scalars():
            lines_total, lines_usd = (round(x, 2) for x in sums.get(opp.id, (0, 0)))
            if opp.id in self.no_amount:
                opp.estimated_value, opp.estimated_value_usd = lines_total, lines_usd
                continue
            if abs(float(opp.estimated_value) - lines_total) > 0.5:
                mismatches.append((opp.code, sf_of.get(opp.id, ""), "Salesforce Amount kept", opp.currency, opp.estimated_value, lines_total))
                self.r.notes["opportunities whose Amount differs from their lines (kept)"] += 1
        await self.db.flush()
        with open(self.opts.work_dir / "report_value_mismatch.csv", "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["code", "sf_id", "action", "currency", "opportunity_value", "lines_total"])
            w.writerows(mismatches)


def write_rejects(work_dir: Path, report: Report) -> None:
    for entity, rows in report.reject_rows.items():
        with open(work_dir / f"rejects_{entity}.csv", "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["sf_id", "reason"])
            w.writerows(rows)


def print_report(report: Report, committed: bool) -> None:
    print("\n=== Salesforce import report (" + ("COMMITTED" if committed else "DRY RUN, nothing saved") + ") ===")
    for title, counter in (("Created", report.created), ("Already imported (skipped)", report.skipped_existing),
                           ("Rejected", report.rejected), ("Notes", report.notes)):
        if counter:
            print(f"\n{title}:")
            for k, v in sorted(counter.items()):
                print(f"  {v:>8,}  {k}")


async def run_import(db, opts: Options) -> Report:
    report = Report()
    opts.work_dir.mkdir(parents=True, exist_ok=True)
    imp = Importer(db, opts, report)
    await imp.load_reference()
    await imp.import_users()
    await imp.import_accounts()
    await imp.import_contacts()
    await imp.import_opportunities()
    await imp.import_leads()
    await imp.import_line_items()
    await imp.derive_account_state()
    if opts.commit:
        await db.commit()
        save_ledger(opts.work_dir / "import_ledger.csv", imp.ledger)
    else:
        await db.rollback()
    write_rejects(opts.work_dir, report)
    return report


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("extract-leads", "users", "import"):
        sp = sub.add_parser(name)
        sp.add_argument("--source", type=Path, required=True, help="folder with the Salesforce CSV exports")
        if name == "extract-leads":
            sp.add_argument("--out", type=Path, required=True)
        else:
            sp.add_argument("--extract-dir", type=Path, required=True, help="folder holding Lead_2025_2026_active.csv")
        if name == "users":
            sp.add_argument("--out", type=Path, required=True)
        if name == "import":
            sp.add_argument("--users", type=Path, required=True)
            sp.add_argument("--work-dir", type=Path, required=True)
            sp.add_argument("--as-user", required=True, help="email of the CRM admin the import runs as")
            sp.add_argument("--rates", type=Path, help="csv: code,symbol,rate_to_usd for currencies the CRM lacks")
            sp.add_argument("--commit", action="store_true", help="save the changes (default is a dry run)")
    lp = sub.add_parser("line-items", help="import only the opportunity line items and revenue terms")
    lp.add_argument("--source", type=Path, required=True, help="folder with the Salesforce CSV exports")
    lp.add_argument("--work-dir", type=Path, required=True, help="folder holding import_ledger.csv")
    lp.add_argument("--as-user", required=True, help="email of the CRM admin the import runs as")
    lp.add_argument("--commit", action="store_true", help="save the changes (default is a dry run)")
    hp = sub.add_parser("hide-lead-accounts")
    hp.add_argument("--work-dir", type=Path, required=True, help="folder holding import_ledger.csv")
    hp.add_argument("--commit", action="store_true", help="save the changes (default is a dry run)")
    a = p.parse_args()
    if a.cmd == "line-items":
        from app.core.db import AsyncSessionLocal

        async def lines() -> None:
            async with AsyncSessionLocal() as db:
                opts = Options(a.source, a.source, a.source, a.work_dir, a.as_user, None, a.commit)
                report = Report()
                imp = Importer(db, opts, report)
                await imp.load_reference()
                imp.unassigned_offering = imp.class_value("OFFERING", UNASSIGNED_OFFERING)
                await imp.import_line_items()
                if a.commit:
                    await db.commit()
                    save_ledger(a.work_dir / "import_ledger.csv", imp.ledger)
                else:
                    await db.rollback()
                write_rejects(a.work_dir, report)
                print_report(report, a.commit)

        asyncio.run(lines())
    elif a.cmd == "hide-lead-accounts":
        from app.core.db import AsyncSessionLocal

        async def hide() -> None:
            ids = [i for (entity, _), i in load_ledger(a.work_dir / "import_ledger.csv").items() if entity == "company"]
            async with AsyncSessionLocal() as db:
                changed = 0
                for start in range(0, len(ids), 1000):
                    result = await db.execute(
                        update(Account).where(Account.id.in_(ids[start:start + 1000]), Account.is_hidden.is_(False))
                        .values(is_hidden=True))
                    changed += result.rowcount
                await (db.commit() if a.commit else db.rollback())
            print(f"{len(ids):,} lead-company accounts in the ledger, {changed:,} " + ("hidden" if a.commit else "would be hidden (dry run)"))

        asyncio.run(hide())
    elif a.cmd == "extract-leads":
        for k, v in extract_leads(a.source, a.out).items():
            print(f"{v:>9,}  {k}")
    elif a.cmd == "users":
        print(f"{collect_users(a.source, a.extract_dir, a.out):,} Salesforce users written to {a.out}")
    else:
        from app.core.db import AsyncSessionLocal

        async def go() -> None:
            async with AsyncSessionLocal() as db:
                opts = Options(a.source, a.extract_dir, a.users, a.work_dir, a.as_user, a.rates, a.commit)
                print_report(await run_import(db, opts), a.commit)

        asyncio.run(go())


if __name__ == "__main__":
    sys.exit(main())
