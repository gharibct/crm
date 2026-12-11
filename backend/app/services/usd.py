"""Stored USD values (decision 2026-12-08, docs/REQUIREMENTS.md, Currency).

Each lead, opportunity, line, revenue row and order **stores** its USD value, set here when the record is saved. Every
list, dashboard, report and export reads the stored figure; nothing converts at read time, so an Administrator changing
a rate affects new records only. A record keeps the rate it was created with (`exchange_rate`: 1 unit = rate USD)."""

from app.services.reference import REPORTING_CURRENCY, ConfigSnapshot


def current_rate(cfg: ConfigSnapshot, currency: str) -> float:
    """The Administration rate a new record takes."""
    return 1.0 if currency == REPORTING_CURRENCY else float(cfg.rates.get(currency, 1.0))


def at_rate(value: float | None, rate: float) -> float:
    return round(float(value or 0) * float(rate), 2)


def entered(currency: str, value: float | None, rate: float, given: float | None,
            old_value: float | None = None, old_usd: float | None = None) -> float:
    """The USD of a value a person enters (a line, a lead): what they typed; else what the record already holds while
    the value is unchanged (keeps an overwritten or migrated figure); else value x rate. USD records have one figure."""
    if currency == REPORTING_CURRENCY:
        return round(float(value or 0), 2)
    if given is not None:
        return round(float(given), 2)
    if old_usd is not None and old_value is not None and round(float(old_value), 2) == round(float(value or 0), 2):
        return float(old_usd)
    return at_rate(value, rate)
