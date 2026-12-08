from io import BytesIO

from openpyxl import load_workbook

from app.api.v1.endpoints.analytics import _with_legacy_id

URL = "/api/v1/exports/xlsx"
BODY = {
    "title": "Accounts",
    "subtitle": "2 rows",
    "columns": [{"header": "Name"}, {"header": "Value (USD)", "money": True}],
    "rows": [["=HYPERLINK(1)", 1250.5], ["Bad\u0001char", None]],
}


async def test_export_grid_writes_the_rows_as_given(seller):
    res = await seller.post(URL, json=BODY)
    assert res.status_code == 200
    assert 'filename="accounts.xlsx"' in res.headers["content-disposition"]
    ws = load_workbook(BytesIO(res.content)).active
    assert [c.value for c in ws[4]] == ["Name", "Value (USD)"]
    # Record text is never run as a formula, and control characters don't break the file.
    assert (ws["A5"].value, ws["A5"].data_type) == ("=HYPERLINK(1)", "s")
    assert (ws["B5"].value, ws["B5"].number_format) == (1250.5, "#,##0.00")
    assert ws["A6"].value == "Badchar"


async def test_export_grid_rejects_ragged_rows(seller):
    res = await seller.post(URL, json={**BODY, "rows": [["only one"]]})
    assert res.status_code == 422


async def test_export_grid_needs_a_session(client):
    res = await client.post(URL, json=BODY)
    assert res.status_code == 401


def test_downloads_of_opportunity_rows_add_the_legacy_id():
    columns = [("code", "Opportunity ID", "text"), ("value", "Value", "money")]
    assert [c[1] for c in _with_legacy_id(columns, [{"code": "OP-1", "legacy_code": "OP-9"}])] == ["Opportunity ID", "Legacy ID", "Value"]
    assert _with_legacy_id(columns, [{"stage": "Grouped report"}]) == columns
