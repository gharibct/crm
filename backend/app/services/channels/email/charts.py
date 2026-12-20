"""Answer charts as PNG for email clients, which show neither SVG nor scripts. Drawn with Pillow: always horizontal bars
with the value written at the end, which stay readable at phone width. Colours are the app's (frontend theme.css)."""

import io

from PIL import Image, ImageDraw, ImageFont

from app.schemas.assistant import AnswerChart
from app.services.assistant.answer import compact

INK, MUTED, LINE = "#0b1a3a", "#65686a", "#e3e9f3"
_COLOURS = {
    "perf-won": "#052870", "perf-prior": "#b9cbe6", "perf-below": "#5a86c9", "chart-step": "#6b778a",
    "forecast-commit": "#0042b7", "forecast-best": "#00a0e4", "forecast-pipeline": "#b9cbe6", "bar-weighted": "#98a3b3"}
SCALE = 2  # drawn at twice the size it is shown at, for sharp text
WIDTH, LABEL, VALUE, BAR, GAP, MAX_POINTS = 600, 160, 80, 16, 10, 12


def _font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    return ImageFont.load_default(size * SCALE)


def _show(value: float, unit: str) -> str:
    return compact(value) if unit == "money" else f"{value:.0f}%" if unit == "percent" else f"{value:,.0f}"


def _fit(draw: ImageDraw.ImageDraw, text: str, font, width: int) -> str:
    if draw.textlength(text, font=font) <= width:
        return text
    while text and draw.textlength(text + "…", font=font) > width:
        text = text[:-1]
    return text + "…"


def chart_png(chart: AnswerChart) -> bytes:
    bars = [s for s in chart.series if s.key != chart.marker_key]
    marker = next((s for s in chart.series if s.key == chart.marker_key), None)
    stacked, points = chart.kind.startswith("stacked"), chart.points[:MAX_POINTS]
    rows = 1 if stacked else len(bars)
    row_height = rows * BAR + (rows - 1) * 2 + GAP
    legend = len(chart.series) > 1
    top = 30 + (22 if legend else 0)
    s = SCALE
    image = Image.new("RGB", (WIDTH * s, (top + row_height * len(points) + 8) * s), "white")
    draw = ImageDraw.Draw(image)
    title, small = _font(14), _font(12)
    draw.text((0, 4 * s), _fit(draw, chart.title, title, WIDTH * s), fill=INK, font=title)
    if legend:
        x = 0
        for item in chart.series:
            draw.rectangle((x, 33 * s, x + 10 * s, 43 * s), fill=_COLOURS.get(item.token, MUTED))
            draw.text((x + 15 * s, 30 * s), item.label, fill=MUTED, font=small)
            x += int(draw.textlength(item.label, font=small)) + 32 * s

    def value(point, item) -> float:
        return max(float(point.values.get(item.key) or 0), 0)

    totals = [sum(value(p, b) for b in bars) if stacked else max((value(p, b) for b in bars), default=0) for p in points]
    biggest = max([*totals, *(value(p, marker) for p in points if marker)], default=0) or 1
    room = (WIDTH - LABEL - VALUE) * s
    for n, point in enumerate(points):
        y = (top + n * row_height) * s
        draw.text((0, y + (rows * BAR // 2 - 8) * s), _fit(draw, point.label, small, (LABEL - 12) * s), fill=INK, font=small)
        x, end = LABEL * s, LABEL * s
        for i, item in enumerate(bars):
            amount = value(point, item)
            length = int(room * amount / biggest)
            line = y if stacked else y + i * (BAR + 2) * s
            start = x if stacked else LABEL * s
            if length:
                draw.rectangle((start, line, start + length - (s if stacked else 0), line + BAR * s), fill=_COLOURS.get(item.token, MUTED))
            x, end = start + length, max(end, start + length)
            if not stacked:
                draw.text((start + length + 6 * s, line), _show(amount, chart.unit), fill=INK, font=small)
        if stacked:
            draw.text((end + 6 * s, y), _show(totals[n], chart.unit), fill=INK, font=small)
        if marker and point.values.get(marker.key):
            at = LABEL * s + int(room * value(point, marker) / biggest)
            draw.rectangle((at - s, y - 2 * s, at + s, y + (row_height - GAP + 2) * s), fill=_COLOURS.get(marker.token, MUTED))
    out = io.BytesIO()
    image.save(out, "PNG", optimize=True)
    return out.getvalue()
