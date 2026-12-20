"""Which deals are worth a model call (docs/AI_AGENTS.md 7.1, step 2)."""

from datetime import date, timedelta

from app.schemas.enums import FunnelCode
from app.services.agents.review.collect import Deal

QUIET_DAYS = 30
MANY_MOVES = 2


def worth_a_look(deal: Deal, today: date) -> bool:
    return (
        deal.funnel in (FunnelCode.L1.value, FunnelCode.L2.value)
        or bool(deal.attention_flags)
        or deal.close_date_moves >= MANY_MOVES
        or deal.last_activity_date is None
        or deal.last_activity_date < today - timedelta(days=QUIET_DAYS)
        or deal.probability > deal.stage_default_probability
    )


def pick(deals: list[Deal], today: date, cap: int) -> list[Deal]:
    """The largest first, so that the cap drops the smallest."""
    return sorted((d for d in deals if worth_a_look(d, today)), key=lambda d: -d.value_usd)[:cap]
