"""Deterministic keyword router (AI_PROVIDER=stub): tests and offline demos work without a model. It reads the same
system prompt a real model gets (the allowed names come from its JSON block) and returns the same route shape. It is
deliberately simple; the eval (scripts/assistant_eval.py) shows how far keywords go versus a real model."""

import json
import re
from typing import Any

from app.services.assistant.llm.base import Health, RouteResult, RouteSchema

NAMES_MARKER = "ALLOWED NAMES (JSON):"
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
          "november", "december"]
_SHORT_MONTHS = {m[:3]: m for m in MONTHS}

UNSUPPORTED_WORDS = r"\b(delete|remove|create|add|update|change|edit|assign|reassign|log|send|email|why|should|" \
                    r"recommend|advice|advise|predict|prediction|weather|joke)\b"
SUMMARY_PATTERNS = (r"how am i doing", r"\bmy (weekly |daily )?summary", r"\bmy (week|day)\b", r"how('s| is) my week",
                    r"what should i focus", r"\bmy home\b")
ACCOUNT_PATTERNS = (r"tell me about (?:the )?(?:account )?(.+)", r"how is (.+?) doing", r"snapshot (?:of|for) (.+)",
                    r"(?:account|customer) (?:summary|overview|snapshot) (?:of|for) (.+)", r"what about (.+)")
GROUP_WORDS = {"salesperson": "salesperson", "salespeople": "salesperson", "seller": "salesperson",
               "sellers": "salesperson", "owner": "salesperson", "person": "salesperson", "rep": "salesperson",
               "reps": "salesperson", "manager": "manager", "managers": "manager", "team": "manager",
               "geography": "geography", "geo": "geography", "region": "region", "regions": "region",
               "account": "account", "accounts": "account", "customer": "account", "customers": "account",
               "quarter": "quarter", "quarters": "quarter", "month": "month", "months": "month", "funnel": "funnel",
               "source": "lead_source", "sources": "lead_source", "channel": "lead_source", "type": "lead_type",
               "types": "lead_type", "status": "status", "category": "business_category"}


def allowed_names(system: str) -> dict[str, Any]:
    if NAMES_MARKER not in system:
        return {}
    block = system.split(NAMES_MARKER, 1)[1].strip().split("\n", 1)[0]
    try:
        return json.loads(block)
    except json.JSONDecodeError:
        return {}


def _mentioned(text: str, names: list[str]) -> str | None:
    """The longest allowed name written in the question (whole words, any case)."""
    hits = [n for n in names if n and re.search(rf"(?<!\w){re.escape(n.lower())}(?!\w)", text)]
    return max(hits, key=len) if hits else None


def _period(q: str, names: dict[str, Any]) -> dict[str, Any] | None:
    for pattern, relative in ((r"(this|current) quarter|this qtr", "this_quarter"),
                              (r"(last|previous) quarter", "last_quarter"), (r"next quarter", "next_quarter"),
                              (r"(this|current) month", "this_month"), (r"(last|previous) month", "last_month"),
                              (r"\bytd\b|year to date|so far this year", "ytd"),
                              (r"(last|previous) (fy|year|financial year)", "last_fy"),
                              (r"next (fy|year|financial year)", "next_fy"),
                              (r"(this|current) (fy|year|financial year)|this yr", "this_fy")):
        if re.search(pattern, q):
            return {"relative": relative, "fy": None, "quarter": None, "month": None}
    fy = _mentioned(q, names.get("financial_years", []))
    quarter = re.search(r"\bq([1-4])\b", q)
    month = next((m for m in MONTHS if re.search(rf"\b{m}\b", q)), None) or next(
        (full for short, full in _SHORT_MONTHS.items() if re.search(rf"\b{short}\b", q) and short != "may"), None)
    if fy or quarter or month:
        return {"relative": None, "fy": fy, "quarter": int(quarter.group(1)) if quarter else None,
                "month": month.title() if month else None}
    return None


def _person(question: str, names: dict[str, Any]) -> str | None:
    """A capitalised name after for / by / of that is not a configured name, month or common word."""
    known = {n.lower() for key in ("geographies", "regions", "lead_sources", "lead_types") for n in names.get(key, [])}
    known |= {v.lower() for values in names.get("classifications", {}).values() for v in values}
    known |= {c.lower() for c in names.get("classifications", {})}
    for match in re.finditer(r"\b(?:for|by|of|did|has|is)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)", question):
        candidate = match.group(1)
        first = candidate.split()[0].lower()
        if (candidate.lower() not in known and first not in MONTHS and first not in GROUP_WORDS
                and first not in {"the", "my", "our", "this", "last", "next", "q1", "q2", "q3", "q4", "i", "we",
                                  "sales", "revenue", "fy", "everyone", "company"}):
            return candidate
    return None


def _who(question: str, q: str, names: dict[str, Any]) -> dict[str, Any] | None:
    if person := _person(question, names):
        return {"kind": "person", "name": person}
    if re.search(r"\b(my|our|the) team\b|\bteam's\b|\bmy reportees\b", q):
        return {"kind": "my_team", "name": None}
    if re.search(r"\b(i|me|my|mine)\b", q):
        return {"kind": "me", "name": None}
    if re.search(r"\b(we|our|company|everyone|overall|total)\b", q):
        return {"kind": "everyone", "name": None}
    return None


def _group_by(q: str, names: dict[str, Any], allowed: set[str]) -> str | None:
    codes = {c.lower(): c for c in names.get("classifications", {})}
    match = re.search(r"\b(?:by|per|each|across)\s+([a-z0-9_&-]+)", q)
    if match:
        word = match.group(1)
        if word in codes and "classification" in allowed:
            return codes[word]
        mapped = GROUP_WORDS.get(word)
        if mapped in allowed:
            return mapped
    if re.search(r"\btop (salespeople|sellers|reps|performers)\b|\bwho (are|is) the top\b", q) and "salesperson" in allowed:
        return "salesperson"
    if re.search(r"\btop (\d+ )?(accounts|customers)\b", q) and "account" in allowed:
        return "account"
    return None


def _classification(q: str, names: dict[str, Any]) -> dict[str, str] | None:
    best: tuple[str, str] | None = None
    for code, values in names.get("classifications", {}).items():
        hit = _mentioned(q, values)
        if hit and (best is None or len(hit) > len(best[1])):
            best = (code, hit)
    return {"code": best[0], "value": best[1]} if best else None


SALES_GROUPS = {"salesperson", "manager", "geography", "region", "account", "quarter", "month", "funnel",
                "business_category", "lead_source", "classification"}
LEAD_GROUPS = {"lead_source", "lead_type", "salesperson", "status", "quarter", "month"}


def route_question(question: str, system: str) -> dict[str, Any]:
    names = allowed_names(system)
    q = " ".join(question.lower().split())
    if re.search(UNSUPPORTED_WORDS, q):
        return {"type": "unsupported", "params": {"reason": "not a question about figures"}}
    if any(re.search(p, q) for p in SUMMARY_PATTERNS):
        return {"type": "my_summary", "params": {}}

    measure = "revenue" if re.search(r"revenue|billing|billed|recogni[sz]ed", q) else None
    period = _period(q, names)
    who = _who(question, q, names)
    geography = _mentioned(q, names.get("geographies", []))
    region = _mentioned(q, names.get("regions", []))

    if re.search(r"\btarget|\bquota|achievement|\bbehind\b|on track", q):
        return {"type": "target_achievement", "params": {"measure": measure, "period": period, "who": who,
                                                         "geography": geography, "region": region}}
    if re.search(r"\bleads?\b", q):
        status = ("open" if re.search(r"\bopen leads?\b", q) else "converted" if "convert" in q
                  else "disqualified" if "disqualif" in q else "any")
        group = _group_by(q, names, LEAD_GROUPS)
        return {"type": "lead_summary", "params": {
            "period": period, "who": who, "status": status,
            "lead_source": _mentioned(q, names.get("lead_sources", [])),
            "lead_type": _mentioned(q, names.get("lead_types", [])), "group_by": group}}
    for pattern in ACCOUNT_PATTERNS:
        if match := re.search(pattern, question, flags=re.IGNORECASE):
            account = match.group(1).strip().rstrip("?.!").strip()
            if account and not re.search(r"\b(pipeline|sales|revenue|team|target|leads?)\b", account.lower()):
                return {"type": "account_snapshot", "params": {"account": account}}
    account = None
    if match := re.search(r"\b(?:for|at|with|on) ((?:[A-Z][\w&.-]*\s?)+)", question):
        candidate = match.group(1).strip()
        if candidate.lower() not in {n.lower() for n in names.get("geographies", []) + names.get("regions", [])} \
                and (who or {}).get("name") != candidate and candidate.split()[0].lower() not in MONTHS \
                and not re.fullmatch(r"(FY|Q[1-4]).*", candidate):
            account = candidate
            if who and who.get("kind") == "person" and who.get("name") == candidate:
                who = None
    if re.search(r"pipeline|\bcommit\b|best case|open (deals|opportunit)|\bforecast\b|closing", q):
        funnel = [code for word, code in (("commit", "L1"), ("best case", "L2")) if word in q] or None
        if who and who.get("kind") == "person" and who.get("name") == account:
            who = None
        return {"type": "pipeline", "params": {
            "measure": measure, "period": period, "who": who, "geography": geography, "region": region,
            "account": account, "classification": _classification(q, names), "funnel": funnel}}
    if re.search(r"\bwon\b|\bwin\b|\bwins\b|\bsales\b|revenue|booked|bookings|\bsold\b|billing|top (salespeople|"
                 r"sellers|accounts|customers)|performance|how much", q):
        return {"type": "sales_performance", "params": {
            "measure": measure, "period": period, "who": who, "group_by": _group_by(q, names, SALES_GROUPS),
            "geography": geography, "region": region, "account": account,
            "classification": _classification(q, names)}}
    return {"type": "unsupported", "params": {"reason": "not recognised"}}


def intake(text: str) -> dict[str, Any]:
    """Question, capture or other, by keywords (services/agents/intake.py)."""
    q = re.sub(r"^subject:.*\n", "", text.lower()).strip()  # an email: the subject must not hide a question
    question = re.match(r"\s*(how|what|who|which|show|when|where|is|are|did|do)\b", q) or q.rstrip().endswith("?")
    capture = re.search(r"\b(met|called|spoke|create|add|log|update|new (lead|opportunity|deal|account|contact)|move|"
                        r"remind|task|next step|forwarded)\b", text.lower())
    return {"type": "question" if question else "capture" if capture else "other", "params": {}}


class StubClient:
    provider = "stub"
    model = "keyword-rules"

    async def route(self, system: str, question: str, schema: RouteSchema, *, correction: str | None = None
                    ) -> RouteResult:
        if any(t.name == "capture" for t in schema.tools):  # the agents' intake call
            return RouteResult(raw=intake(question), provider=self.provider, model=self.model, ms=0)
        return RouteResult(raw=route_question(question, system), provider=self.provider, model=self.model, ms=0)

    async def health(self) -> Health:
        return Health(True, "Stub router (no model).")
