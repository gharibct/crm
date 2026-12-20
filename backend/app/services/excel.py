"""One way to turn tabular results into an .xlsx download (opportunity export,
every predefined report and the on-screen grid export), so headers, number formats and filenames are consistent."""

import csv
import io
import re
from collections.abc import Iterable, Sequence
from datetime import date, datetime

from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _cell(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    # Control characters (pasted into remarks, imported data) would make openpyxl refuse the whole file.
    return ILLEGAL_CHARACTERS_RE.sub("", value) if isinstance(value, str) else value


def _append(ws, values: Sequence) -> None:
    ws.append(list(values))
    # openpyxl reads a string starting with "=" as a formula; record text must stay text.
    for cell in ws[ws.max_row]:
        if cell.data_type == "f":
            cell.data_type = "s"


def workbook_bytes(
    title: str, headers: Sequence[str], rows: Iterable[Sequence], *, subtitle: str | None = None, money_columns: set[int] | None = None
) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = re.sub(r"[\\/*?:\[\]]", "", title)[:31] or "Report"
    _append(ws, [_cell(title)])
    ws["A1"].font = Font(bold=True, size=13)
    if subtitle:
        _append(ws, [_cell(subtitle)])
    ws.append([])
    _append(ws, [_cell(h) for h in headers])
    header_row = ws.max_row
    for cell in ws[header_row]:
        cell.font = Font(bold=True)
    widths = [len(str(h)) for h in headers]
    for row in rows:
        values = [_cell(v) for v in row]
        _append(ws, values)
        for i, v in enumerate(values):
            widths[i] = max(widths[i], min(len(str(v)) if v is not None else 0, 60))
    for i in money_columns or set():
        for (cell,) in ws.iter_rows(min_row=header_row + 1, min_col=i + 1, max_col=i + 1):
            cell.number_format = "#,##0.00"
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w + 2
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def workbook_response(
    title: str, headers: Sequence[str], rows: Iterable[Sequence], *, subtitle: str | None = None, money_columns: set[int] | None = None
) -> StreamingResponse:
    content = workbook_bytes(title, headers, rows, subtitle=subtitle, money_columns=money_columns)
    return StreamingResponse(
        iter([content]), media_type=XLSX,
        headers={"Content-Disposition": f'attachment; filename="{_filename(title)}.xlsx"'},
    )


def _filename(title: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower() or "export"


def _csv_cell(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    # A text cell starting with = + - @ would run as a formula when the file is opened in a spreadsheet.
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return "" if value is None else value


def csv_response(title: str, headers: Sequence[str], rows: Iterable[Sequence]) -> StreamingResponse:
    """The same table as workbook_response, as CSV (UTF-8 with a BOM so Excel reads non-ASCII names).
    No title / subtitle rows: a CSV is meant to be loaded, so the first line is the header."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    for row in rows:
        writer.writerow([_csv_cell(v) for v in row])
    return StreamingResponse(
        iter([buf.getvalue().encode("utf-8-sig")]), media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_filename(title)}.csv"'},
    )


def multi_sheet_response(
    title: str, sheets: Sequence[tuple[str, Sequence[str], Sequence[Sequence], set[int], str | None]]
) -> StreamingResponse:
    """One workbook with several sheets: (name, headers, rows, money column indexes, subtitle) each, styled like
    workbook_response."""
    wb = Workbook()
    wb.remove(wb.active)
    for name, headers, rows, money, subtitle in sheets:
        ws = wb.create_sheet(re.sub(r"[\/*?:\[\]]", "", name)[:31] or "Sheet")
        _append(ws, [_cell(f"{title} · {name}")])
        ws["A1"].font = Font(bold=True, size=13)
        _append(ws, [_cell(subtitle or "")])
        ws.append([])
        _append(ws, [_cell(h) for h in headers])
        header_row = ws.max_row
        for cell in ws[header_row]:
            cell.font = Font(bold=True)
        widths = [len(str(h)) for h in headers]
        for row in rows:
            values = [_cell(v) for v in row]
            _append(ws, values)
            for i, v in enumerate(values):
                widths[i] = max(widths[i], min(len(str(v)) if v is not None else 0, 60))
        for i in money:
            for (cell,) in ws.iter_rows(min_row=header_row + 1, min_col=i + 1, max_col=i + 1):
                cell.number_format = "#,##0.00"
        for i, w in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(i)].width = w + 2
        ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    buf = io.BytesIO()
    wb.save(buf)
    return StreamingResponse(
        iter([buf.getvalue()]), media_type=XLSX,
        headers={"Content-Disposition": f'attachment; filename="{_filename(title)}.xlsx"'},
    )
