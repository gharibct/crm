"""Answer building blocks shared by the handlers: compact money for summary sentences, tiles, top-N chart points,
links. No figure arithmetic beyond presentation (top N + Others, percent change between two service figures)."""

from collections.abc import Iterable
from dataclasses import dataclass, field
from urllib.parse import urlencode

from app.schemas.assistant import (
    AnswerChart,
    AnswerColumn,
    AnswerFilter,
    AnswerLink,
    AnswerTable,
    AnswerTile,
    ChartPoint,
    ChartSeries,
)
from app.services.reference import REPORTING_CURRENCY

TABLE_ROWS = 10
CHART_POINTS = 10

# Theme token names (frontend/src/app/theme.css, var(--color-<token>)); never colours.
TOKEN_VALUE = "perf-won"
TOKEN_PRIOR = "perf-prior"
TOKEN_TARGET = "chart-step"
TOKEN_ACHIEVED = "perf-below"
TOKEN_COMMIT = "forecast-commit"
TOKEN_BEST = "forecast-best"
TOKEN_PIPELINE = "forecast-pipeline"
TOKEN_WEIGHTED = "bar-weighted"


def compact(value: float | None) -> str:
    """1234567 -> '1.2M' (summary sentences; the tiles carry the exact figure)."""
    if value is None:
        return "N/A"
    sign = "-" if value < 0 else ""
    v = abs(value)
    for limit, suffix in ((1e9, "B"), (1e6, "M"), (1e3, "K")):
        if v >= limit:
            text = f"{v / limit:.1f}".rstrip("0").rstrip(".")
            return f"{sign}{text}{suffix}"
    return f"{sign}{v:,.0f}"


def money(value: float | None) -> str:
    return f"{REPORTING_CURRENCY} {compact(value)}"


def pct_change(now: float, before: float | None) -> float | None:
    if before is None or before == 0:
        return None
    return round((now - before) * 100 / abs(before), 1)


def tone(change: float | None) -> str:
    if change is None or change == 0:
        return "neutral"
    return "pos" if change > 0 else "neg"


def change_words(change: float | None) -> str:
    if change is None:
        return ""
    return f"{'+' if change >= 0 else ''}{change:g}%"


def link(path: str, params: dict[str, str | list[str] | None]) -> str:
    """A screen link with its filters in the URL, as the screens keep them (frontend hooks/use-url-filter.ts): one
    key per filter, several values comma-joined (decision 2026-12-11: the existing URL filters, no new helper)."""
    clean: list[tuple[str, str]] = []
    for key, value in params.items():
        if value is None or value == "" or value == []:
            continue
        clean.append((key, ",".join(map(str, value)) if isinstance(value, list) else str(value)))
    return f"{path}?{urlencode(clean)}" if clean else path


@dataclass
class Parts:
    """What a handler returns; the engine adds the envelope (status, ids, route, time)."""

    title: str
    summary: str
    filters: list[AnswerFilter] = field(default_factory=list)
    tiles: list[AnswerTile] = field(default_factory=list)
    charts: list[AnswerChart] = field(default_factory=list)
    table: AnswerTable | None = None
    link: AnswerLink | None = None
    message: str | None = None


def flt(key: str, label: str, value: str) -> AnswerFilter:
    return AnswerFilter(key=key, label=label, value=value)


def tile(key: str, label: str, value, fmt: str, sub: str | None = None, tone_: str = "neutral") -> AnswerTile:
    return AnswerTile(key=key, label=label, value=value, format=fmt, sub=sub, tone=tone_)


def series(key: str, label: str, token: str) -> ChartSeries:
    return ChartSeries(key=key, label=label, token=token)


def top_points(rows: Iterable[tuple[str, dict[str, float | None], str | None]], value_key: str,
               limit: int = CHART_POINTS) -> list[ChartPoint]:
    """The first `limit` rows as points (already in the service's order); the rest summed as one "Others" point
    (only the plotted value; markers such as a target are not added up)."""
    rows = list(rows)
    points = [ChartPoint(label=label, values=values, href=href) for label, values, href in rows[:limit]]
    rest = rows[limit:]
    if rest:
        points.append(ChartPoint(label=f"Others ({len(rest)})",
                                 values={value_key: sum((values.get(value_key) or 0) for _, values, _ in rest)}))
    return points


def table(title: str, columns: list[tuple[str, str, str]], rows: list[dict], total_rows: int | None = None,
          row_href_key: str | None = None) -> AnswerTable:
    return AnswerTable(title=title, columns=[AnswerColumn(key=k, label=lab, format=f) for k, lab, f in columns],
                       rows=rows[:TABLE_ROWS], total_rows=len(rows) if total_rows is None else total_rows,
                       row_href_key=row_href_key)
