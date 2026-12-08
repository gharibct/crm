"""Excel export of an on-screen grid. The screen reads the rows through its own list endpoint (which applies
permission and visibility) and posts them here to be formatted, so this route reads nothing from the database
and can never return a record the caller did not already have. Exports that need more than the grid shows
(Opportunities, Leads, reports, Funnel Matrix) keep their own endpoints."""

from fastapi import APIRouter

from app.schemas.export import GridExport
from app.services.excel import workbook_response

router = APIRouter(prefix="/exports", tags=["exports"])


@router.post("/xlsx")
async def export_grid(body: GridExport):
    return workbook_response(
        body.title,
        [c.header for c in body.columns],
        body.rows,
        subtitle=body.subtitle,
        money_columns={i for i, c in enumerate(body.columns) if c.money},
    )
