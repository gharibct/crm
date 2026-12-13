"""What every handler gets, and the filter chips most of them share."""

from dataclasses import dataclass
from datetime import date

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Scope
from app.services.assistant.answer import flt
from app.services.assistant.params import Measure, WhoKind
from app.services.assistant.periods import ResolvedPeriod
from app.services.assistant.resolve import ResolvedWho, Resolver
from app.services.reference import ConfigSnapshot


@dataclass
class Context:
    db: AsyncSession
    cfg: ConfigSnapshot
    scope: Scope
    resolver: Resolver
    today: date


def subject(ctx: Context, who: ResolvedWho) -> str:
    """Who the summary sentence is about."""
    if who.kind in (WhoKind.ME, WhoKind.PERSON):
        return who.label
    if ctx.scope.whole_org:
        return "The company"
    return "Your team" if ctx.scope.has_reportees else "You"


def who_chip(ctx: Context, who: ResolvedWho):
    value = who.label if who.kind in (WhoKind.ME, WhoKind.PERSON) else (
        "Company" if ctx.scope.whole_org else "Your team" if ctx.scope.has_reportees else "Your records")
    return flt("who", "Who", value)


def measure_chip(measure: Measure):
    return flt("measure", "Measure", "Revenue" if measure == Measure.REVENUE else "Sales value")


def period_chip(period: ResolvedPeriod, label: str | None = None):
    return flt("period", "Period", label or period.label)
