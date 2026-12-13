"""Period words -> financial year, quarters and months against the fiscal calendar (docs/AI_ASSISTANT.md 8.4).

"This" means the financial year Settings marks current (the dashboards' current year), and the quarter / month of
today within it. Calendar month names map to FY months (May in an April-March year is FY month 2)."""

import re
from dataclasses import dataclass
from datetime import date

from app.models.config import FinancialYear
from app.services.assistant.errors import Clarify, Option
from app.services.assistant.params import Period, RelativePeriod
from app.services.reference import ConfigSnapshot, fy_months, fy_quarters

MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
               "november", "december"]


@dataclass(frozen=True)
class ResolvedPeriod:
    fy: FinancialYear
    quarters: tuple[int, ...] = ()  # FY quarters 1..4; empty = the whole year (unless months)
    months: tuple[int, ...] = ()  # FY months 1..12; takes precedence over quarters
    label: str = ""
    relative: str | None = None

    @property
    def full_fy(self) -> bool:
        return not self.quarters and not self.months

    @property
    def dash_quarter(self) -> int | None:
        """The one quarter the dashboards and reports (which filter by year or quarter) can use: the quarter holding
        every month, else None (the whole year)."""
        if self.months:
            quarters = {(m - 1) // 3 + 1 for m in self.months}
            return quarters.pop() if len(quarters) == 1 else None
        return self.quarters[0] if len(self.quarters) == 1 else None

    @property
    def dash_label(self) -> str:
        """The period the dashboards actually cover (may be wider than asked: a month -> its quarter)."""
        q = self.dash_quarter
        return fy_quarters(self.fy)[q - 1].label if q else self.fy.label

    @property
    def widened(self) -> bool:
        return self.dash_label != self.label


def _fy_options(cfg: ConfigSnapshot) -> list[Option]:
    current = cfg.current_fy
    return [Option(id=str(fy.id), label=fy.label, sub="current" if current and fy.id == current.id else None)
            for fy in reversed(cfg.financial_years)][:8]


def _clarify_fy(cfg: ConfigSnapshot, prompt: str) -> Clarify:
    return Clarify(param="period", prompt=prompt, options=_fy_options(cfg))


def fy_month_of(fy: FinancialYear, d: date) -> int | None:
    for n, p in enumerate(fy_months(fy), start=1):
        if p.start <= d <= p.end:
            return n
    return None


def _neighbour(cfg: ConfigSnapshot, fy: FinancialYear, step: int) -> FinancialYear | None:
    years = cfg.financial_years
    i = next((i for i, f in enumerate(years) if f.id == fy.id), None)
    if i is None or not 0 <= i + step < len(years):
        return None
    return years[i + step]


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def match_fy(cfg: ConfigSnapshot, label: str) -> FinancialYear | None:
    """'FY26-27', 'FY 2026-27', '2026-27', 'fy2026' ... against the configured labels and their years."""
    wanted = _norm(label)
    if not wanted:
        return None
    for fy in cfg.financial_years:
        s, e = fy.start_date.year, fy.end_date.year
        forms = {_norm(fy.label), f"fy{s % 100:02d}{e % 100:02d}", f"{s % 100:02d}{e % 100:02d}", f"{s}{e % 100:02d}",
                 f"fy{s}{e % 100:02d}", f"{s}{e}", f"fy{s}{e}"}
        if wanted in forms:
            return fy
    # A single year: the FY that starts in it ("FY2026", "2026").
    if m := re.fullmatch(r"(?:fy)?(\d{4}|\d{2})", wanted):
        year = int(m.group(1)) % 100
        return next((fy for fy in cfg.financial_years if fy.start_date.year % 100 == year), None)
    return None


def calendar_month(value: int | str) -> int | None:
    if isinstance(value, int):
        return value if 1 <= value <= 12 else None
    text = value.strip().lower()
    if text.isdigit():
        return calendar_month(int(text))
    return next((n for n, name in enumerate(MONTH_NAMES, start=1) if name.startswith(text[:3]) and len(text) >= 3), None)


def _fy_month_of_calendar(fy: FinancialYear, month: int) -> int:
    return next(n for n, p in enumerate(fy_months(fy), start=1) if p.start.month == month)


def resolve_period(cfg: ConfigSnapshot, p: Period | None, *, today: date | None = None,
                   chosen_fy_id: str | None = None) -> ResolvedPeriod:
    """`chosen_fy_id`: the financial year the user picked when asked to clarify (re-checked against the config)."""
    today = today or date.today()
    if not cfg.financial_years:
        raise Clarify(param="period", prompt="No financial year is configured yet.", options=[])
    p = p or Period(relative=RelativePeriod.THIS_QUARTER)
    chosen = next((fy for fy in cfg.financial_years if str(fy.id) == chosen_fy_id), None) if chosen_fy_id else None
    current = cfg.current_fy

    if p.relative is not None and chosen is None:
        rel = p.relative
        if rel in (RelativePeriod.THIS_FY, RelativePeriod.LAST_FY, RelativePeriod.NEXT_FY, RelativePeriod.YTD):
            fy = current if rel in (RelativePeriod.THIS_FY, RelativePeriod.YTD) else _neighbour(
                cfg, current, -1 if rel == RelativePeriod.LAST_FY else 1)
            if fy is None:
                raise _clarify_fy(cfg, f"No {'previous' if rel == RelativePeriod.LAST_FY else 'next'} financial year "
                                       f"is configured. Pick one financial year.")
            if rel == RelativePeriod.YTD:
                upto = fy_month_of(fy, today) or 12
                return ResolvedPeriod(fy=fy, months=tuple(range(1, upto + 1)), label=f"{fy.label} year to date",
                                      relative=rel.value)
            return ResolvedPeriod(fy=fy, label=fy.label, relative=rel.value)

        # Quarters and months count from today, inside the current year (or the year holding today).
        fy = current if current and current.start_date <= today <= current.end_date else next(
            (f for f in cfg.financial_years if f.start_date <= today <= f.end_date), None)
        if fy is None:
            raise _clarify_fy(cfg, "Today is outside every configured financial year. Pick one financial year.")
        month = fy_month_of(fy, today) or 1
        if rel in (RelativePeriod.THIS_MONTH, RelativePeriod.LAST_MONTH):
            if rel == RelativePeriod.LAST_MONTH:
                month -= 1
                if month == 0:
                    fy = _neighbour(cfg, fy, -1)
                    if fy is None:
                        raise _clarify_fy(cfg, "Last month is in a financial year that is not configured.")
                    month = 12
            return ResolvedPeriod(fy=fy, months=(month,), label=fy_months(fy)[month - 1].label, relative=rel.value)
        quarter = (month - 1) // 3 + 1
        if rel == RelativePeriod.LAST_QUARTER:
            quarter -= 1
        elif rel == RelativePeriod.NEXT_QUARTER:
            quarter += 1
        if quarter in (0, 5):
            fy = _neighbour(cfg, fy, -1 if quarter == 0 else 1)
            if fy is None:
                raise _clarify_fy(cfg, "That quarter is in a financial year that is not configured.")
            quarter = 4 if quarter == 0 else 1
        return ResolvedPeriod(fy=fy, quarters=(quarter,), label=fy_quarters(fy)[quarter - 1].label,
                              relative=rel.value)

    fy = chosen
    if fy is None and p.fy:
        fy = match_fy(cfg, p.fy)
        if fy is None:
            raise _clarify_fy(cfg, f"No financial year matching '{p.fy}'. Pick one financial year.")
    fy = fy or current
    if fy is None:
        raise _clarify_fy(cfg, "Pick one financial year.")
    if p.month is not None:
        month = calendar_month(p.month)
        if month is None:
            raise _clarify_fy(cfg, f"I couldn't read the month '{p.month}'.")
        n = _fy_month_of_calendar(fy, month)
        return ResolvedPeriod(fy=fy, months=(n,), label=fy_months(fy)[n - 1].label)
    if p.quarter is not None:
        return ResolvedPeriod(fy=fy, quarters=(p.quarter,), label=fy_quarters(fy)[p.quarter - 1].label)
    return ResolvedPeriod(fy=fy, label=fy.label)
