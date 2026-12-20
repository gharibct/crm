"""What each draft entity accepts: field names the model uses, how the server reads them, what is always required.
The stage-dependent and configured requirements come from the services (validate.py), never from here."""

import re
from dataclasses import dataclass
from enum import StrEnum

from app.schemas.enums import DraftEntity as E
from app.schemas.enums import LookupCategory as L
from app.services.reference import ConfigSnapshot


class Kind(StrEnum):
    TEXT = "text"
    NUMBER = "number"
    DATE = "date"
    DATETIME = "datetime"
    BOOL = "yes/no"
    LOOKUP = "list"
    GEOGRAPHY = "geography"
    REGION = "region"
    VALUE = "classification"
    CURRENCY = "currency"
    STAGE = "stage"
    FLOW = "flow"
    PERSON = "person"
    ACCOUNT = "account"
    CONTACTS = "contacts"
    LEAD = "lead"
    OPPORTUNITY = "opportunity"


@dataclass(frozen=True)
class Field:
    name: str
    label: str
    kind: Kind = Kind.TEXT
    target: str = ""  # payload key; default: the name
    required: bool = False
    category: L | None = None  # LOOKUP
    code: str = ""  # VALUE: the classification code
    line: bool = False  # belongs to an opportunity line (line_2_... for the second one)

    @property
    def key(self) -> str:
        return self.target or self.name


K, F = Kind, Field
_ACCOUNT = F("account", "Account", K.ACCOUNT, "account_id", required=True)
_OWNER = F("owner", "Owner", K.PERSON, "owner_id")
_PLACE = (F("geography", "Geography", K.GEOGRAPHY, "geography_id"), F("region", "Region", K.REGION, "region_id"))
_STEP = (F("next_step", "Next step"), F("next_follow_up_date", "Next follow-up", K.DATE))
_NOTES = (
    F("description", "Description"), F("bant_budget", "Budget"), F("bant_authority", "Authority"),
    F("bant_need", "Need"), F("bant_timeline", "Timeline"), F("qualification_remarks", "Qualification remarks"),
)
_SALES = (
    _ACCOUNT, F("name", "Name", required=True), _OWNER, F("flow", "Stage flow", K.FLOW, "flow_id"),
    F("stage", "Stage", K.STAGE, "sub_stage_id"), F("currency", "Currency", K.CURRENCY), *_PLACE,
    F("lead_type", "Lead type", K.LOOKUP, "lead_type_id", category=L.LEAD_TYPE),
    F("lead_source", "Lead source", K.LOOKUP, "lead_source_id", category=L.LEAD_SOURCE),
    F("business_category", "Business category", K.LOOKUP, "business_category_id", category=L.BUSINESS_CATEGORY),
    F("contacts", "Contacts", K.CONTACTS), *_STEP, *_NOTES,
)
_ABOUT = (F("opportunity", "Opportunity", K.OPPORTUNITY, "opportunity_id"), F("lead", "Lead", K.LEAD, "lead_id"),
          F("account", "Account", K.ACCOUNT, "account_id"))
_MOVE = (F("flow", "Stage flow", K.FLOW, "flow_id"), F("stage", "New stage", K.STAGE, "sub_stage_id", required=True),
         F("effective_date", "Effective date", K.DATE), F("remarks", "Remarks"))

SPECS: dict[E, tuple[Field, ...]] = {
    E.ACCOUNT: (
        F("name", "Account name", required=True), F("region", "Region", K.REGION, "region_id", required=True),
        F("geography", "Geography", K.GEOGRAPHY, "geography_id"),
        F("account_type", "Account type", K.LOOKUP, "account_type_id", category=L.ACCOUNT_TYPE),
        F("vertical", "Vertical", K.VALUE, "vertical_value_id", code="VERTICAL"),
        F("parent_account", "Parent account", K.ACCOUNT, "parent_account_id"), _OWNER, F("headquarters", "Headquarters", target="hq"),
        F("phone", "Phone"), F("website", "Website"), F("currency", "Currency", K.CURRENCY),
        F("billing_address", "Billing address"), F("description", "Description"),
    ),
    E.CONTACT: (
        _ACCOUNT, F("first_name", "First name", required=True), F("last_name", "Last name", required=True),
        F("designation", "Designation"), F("department", "Department", K.LOOKUP, "department_id", category=L.DEPARTMENT),
        F("email", "Email"), F("mobile", "Mobile"), F("office_phone", "Office phone"),
        F("role", "Contact role", K.LOOKUP, "account_role_id", category=L.CONTACT_ROLE), F("remarks", "Remarks"),
    ),
    E.LEAD: (*_SALES, F("value", "Indicative value", K.NUMBER, "provisional_value")),
    E.OPPORTUNITY: (
        *_SALES, F("expected_close_date", "Expected close date", K.DATE, required=True),
        F("probability", "Probability", K.NUMBER), F("probability_justification", "Probability justification"),
    ),
    E.ACTIVITY: (
        *_ABOUT, F("type", "Activity type", K.LOOKUP, "type_id", required=True, category=L.ACTIVITY_TYPE),
        F("purpose", "Purpose", K.LOOKUP, "purpose_id", category=L.ACTIVITY_PURPOSE),
        F("subject", "Subject", required=True), F("date", "Date", K.DATETIME, "activity_at"),
        F("contacts", "Contacts", K.CONTACTS), F("notes", "Notes"),
        F("follow_up_required", "Follow-up required", K.BOOL), *_STEP, F("follow_up_task", "Follow-up task"),
        F("follow_up_task_due_date", "Follow-up task due", K.DATE),
        F("follow_up_task_assignee", "Follow-up task assignee", K.PERSON),
    ),
    E.TASK: (
        F("title", "Title", required=True), F("due_date", "Due date", K.DATE, required=True),
        F("assignee", "Assignee", K.PERSON, "assignee_id"), *_ABOUT, F("description", "Description"),
    ),
    E.LEAD_UPDATE: (F("lead", "Lead", K.LEAD, "lead_id", required=True), *_STEP, *_NOTES),
    E.OPPORTUNITY_UPDATE: (
        F("opportunity", "Opportunity", K.OPPORTUNITY, "opportunity_id", required=True), *_STEP,
        F("expected_close_date", "Expected close date", K.DATE), *_NOTES,
    ),
    E.LEAD_STAGE: (F("lead", "Lead", K.LEAD, "lead_id", required=True), *_MOVE),
    E.OPPORTUNITY_STAGE: (
        F("opportunity", "Opportunity", K.OPPORTUNITY, "opportunity_id", required=True), *_MOVE,
        F("expected_close_date", "Expected close date", K.DATE), F("probability", "Probability", K.NUMBER),
        F("probability_justification", "Probability justification"),
    ),
}

_LINE = (
    F("sbu", "SBU", K.VALUE, "sbu_value_id", required=True, code="SBU", line=True),
    F("offering", "Service offering", K.VALUE, "offering_value_id", code="OFFERING", line=True),
    F("product", "Product", K.VALUE, "product_value_id", code="PRODUCT", line=True),
    F("line_value", "Value", K.NUMBER, line=True), F("line_description", "Line description", target="description", line=True),
)

# What the model may reasonably write instead.
_ALIASES = {"hq": "headquarters", "estimated_value": "line_value", "amount": "line_value", "service_offering": "offering",
            "close_date": "expected_close_date", "follow_up_date": "next_follow_up_date", "activity_type": "type",
            "contact": "contacts", "need": "bant_need", "budget": "bant_budget", "activity_date": "date",
            "line_item_value": "line_value", "title": "name", "source": "lead_source"}

LABELS = {E.ACCOUNT: "New account", E.CONTACT: "New contact", E.LEAD: "New lead", E.OPPORTUNITY: "New opportunity",
          E.ACTIVITY: "Activity", E.TASK: "Task", E.LEAD_UPDATE: "Lead update", E.OPPORTUNITY_UPDATE: "Opportunity update",
          E.LEAD_STAGE: "Lead stage change", E.OPPORTUNITY_STAGE: "Opportunity stage change"}

DUPLICATE = "duplicate"  # answer to a possible duplicate: "new", or the code of the record to use
MAX_LINES = 5
_LINE_NAME = re.compile(r"^line_([2-9])_(.+)$")


def line_fields(cfg: ConfigSnapshot) -> tuple[Field, ...]:
    """SBU, offering / product, value, plus any other classification an administrator put on the lines."""
    return (*_LINE, *(F(c.code.lower(), c.name, K.VALUE, required=c.is_mandatory, code=c.code, line=True)
                      for c in cfg.extra_line_classifications()))


def header_classes(cfg: ConfigSnapshot, entity: E) -> tuple[Field, ...]:
    skip = cfg.line_codes() if entity == E.OPPORTUNITY else ()
    return tuple(F(c.code.lower(), c.name, K.VALUE, required=c.is_mandatory, code=c.code)
                 for c in cfg.classifications if c.is_active and c.code not in skip)


def fields_of(cfg: ConfigSnapshot, entity: E) -> tuple[Field, ...]:
    base = SPECS[entity]
    if entity == E.LEAD:
        return (*base, *header_classes(cfg, entity))
    if entity == E.OPPORTUNITY:
        return (*base, *header_classes(cfg, entity), *line_fields(cfg))
    return base


def canonical(cfg: ConfigSnapshot, entity: E, name: str) -> str | None:
    """The field a name written by the model means, or None."""
    wanted = re.sub(r"[\s-]+", "_", name.strip().lower())
    if wanted == DUPLICATE:
        return DUPLICATE
    known = {f.name: f for f in fields_of(cfg, entity)}
    prefix = ""
    if entity == E.OPPORTUNITY and (m := _LINE_NAME.match(wanted)) and wanted not in known:
        if int(m.group(1)) > MAX_LINES:
            return None
        prefix, wanted = f"line_{m.group(1)}_", m.group(2)
        known = {n: f for n, f in known.items() if f.line}
    by_label = {re.sub(r"[\s-]+", "_", f.label.lower()): n for n, f in known.items()}
    alias = _ALIASES.get(wanted)
    if wanted == "value" and "value" not in known:
        alias = "line_value"
    if wanted == "description" and prefix:
        alias = "line_description"
    for candidate in (wanted, alias, by_label.get(wanted)):
        if candidate in known:
            return prefix + candidate
    return None
