"""One way to turn tabular results into an .xlsx download (initiative export and
every predefined report), so headers, number formats and filenames are consistent."""

import io
import re
from collections.abc import Iterable, Sequence
from datetime import date, datetime

from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def workbook_response(
    title: str, headers: Sequence[str], rows: Iterable[Sequence], *, subtitle: str | None = None, money_columns: set[int] | None = None
) -> StreamingResponse:
    wb = Workbook()
    ws = wb.active
    ws.title = re.sub(r"[\\/*?:\[\]]", "", title)[:31] or "Report"
    ws.append([title])
    ws["A1"].font = Font(bold=True, size=13)
    if subtitle:
        ws.append([subtitle])
    ws.append([])
    ws.append(list(headers))
    header_row = ws.max_row
    for cell in ws[header_row]:
        cell.font = Font(bold=True)
    widths = [len(str(h)) for h in headers]
    for row in rows:
        values = [v.isoformat() if isinstance(v, (date, datetime)) else v for v in row]
        ws.append(values)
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
    filename = re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-").lower() or "export"
    return StreamingResponse(
        iter([buf.getvalue()]), media_type=XLSX,
        headers={"Content-Disposition": f'attachment; filename="{filename}.xlsx"'},
    )
