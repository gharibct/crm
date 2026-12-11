"""Salesforce backfill of the stored exchange rate and USD values (decision 2026-12-08). Writes files only; it never
changes the database.

    python -m scripts.backfill_stored_usd --export "<All SF ... .xlsx>" --export-date 2026-12-02 --out-dir <folder>

Needs opportunities.legacy_code = Salesforce Opportunity_number_new__c. Produces:
- backfill_stored_usd_<today>.sql: run it **after** db/add_stored_usd.sql;
- value_mismatch_<today>.xlsx: for the sales team, every opportunity whose header, sum of lines and sum of revenue
  disagree (as they will stand after the SQL), plus the USD totals before and after.

Rules: rate = 1 / Currency_Rate__c (else the Administration rate). The Salesforce Amount is restored where the import
had replaced it with the line sum. Header USD = Total_Order_Value_USD__c where Salesforce has one, else value x rate;
a USD record's USD is its value. Lines, revenue rows and orders: value x rate (Salesforce holds no USD for them).
A header that differs from its lines is left that way. On a restored deal that is not Closed Lost, the system revenue
row is recalculated (value - people's rows, 0 at least); rows people entered are never changed. Opportunities changed in CRM after the export date keep their
value and take value x rate.
"""

import argparse
import asyncio
import warnings
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path

import openpyxl
from openpyxl.styles import Font
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import Settings

TOLERANCE = 1.0  # differences of a unit or less are rounding, not mismatches


def number(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def read_export(path: Path) -> tuple[dict, dict, dict]:
    """({legacy number: opportunity row}, {opportunity id: sum of lines}, {opportunity id: sum of revenue})."""
    warnings.filterwarnings("ignore", module="openpyxl")
    book = openpyxl.load_workbook(path, read_only=True)

    def rows(sheet: str):
        found = book[sheet].iter_rows(values_only=True)
        head = [str(h) for h in next(found)]
        return (dict(zip(head, r, strict=False)) for r in found)

    def deleted(r: dict) -> bool:
        return str(r.get("IsDeleted")).lower() in ("1", "true")

    opportunities = {str(r["Opportunity_number_new__c"]).strip(): r for r in rows("All Opps")}
    lines, opp_of_line = defaultdict(float), {}
    for r in rows("All Opp.Line.Items"):
        if not deleted(r):
            opp_of_line[r["Id"]] = r["Opportunity_ID__c"]
            lines[r["Opportunity_ID__c"]] += number(r.get("Total_Value__c")) or 0
    revenue = defaultdict(float)
    for r in rows("All Revenues"):
        if not deleted(r) and r.get("Opportunity_line_item_id__c") in opp_of_line:
            revenue[opp_of_line[r["Opportunity_line_item_id__c"]]] += number(r.get("Milestone_Amount__c")) or 0
    return opportunities, lines, revenue


async def read_crm() -> tuple[list, dict, dict, dict, dict]:
    engine = create_async_engine(Settings().database_url)
    async with engine.connect() as db:
        await db.execute(text("SET TRANSACTION READ ONLY"))
        opps = list(await db.execute(text("""
            SELECT o.id, o.code, o.legacy_code, o.name, a.name AS account, u.full_name AS owner, s.name AS stage,
                   CASE WHEN o.on_hold AND s.stage_type = 'open' THEN 'hold' ELSE s.stage_type END AS state,
                   o.currency, o.estimated_value, o.updated_at
              FROM opportunities o JOIN accounts a ON a.id = o.account_id JOIN users u ON u.id = o.owner_id
              JOIN sub_stages s ON s.id = o.sub_stage_id ORDER BY o.code""")))
        lines = {r[0]: [float(x or 0) for x in r[1:]] for r in await db.execute(text("""
            SELECT opportunity_id, SUM(line_value) FROM opportunity_line_items WHERE status <> 'Dropped' GROUP BY 1"""))}
        revenue = {r[0]: float(r[1] or 0) for r in await db.execute(text("""
            SELECT r.opportunity_id, SUM(r.amount) FROM opportunity_revenue_terms r
              LEFT JOIN opportunity_line_items l ON l.id = r.line_item_id
             WHERE l.status IS DISTINCT FROM 'Dropped' GROUP BY 1"""))}
        rates = {r[0]: float(r[1]) for r in await db.execute(text("SELECT code, rate_to_usd FROM currencies"))}
        system = defaultdict(list)  # opportunity id -> [(row id, amount)] of its system revenue rows
        for r in await db.execute(text("""
                SELECT opportunity_id, id, amount FROM opportunity_revenue_terms
                 WHERE system_generated AND line_item_id IS NULL""")):
            system[r[0]].append((r[1], float(r[2] or 0)))
    await engine.dispose()
    return opps, lines, revenue, system, rates


def plan(opps, lines, revenue, system, rates, export, cutoff: datetime) -> list[dict]:
    sf_opps, sf_lines, sf_revenue = export
    out = []
    for o in opps:
        sf = sf_opps.get(o.legacy_code or "")
        edited = o.updated_at.astimezone(UTC) > cutoff
        value = float(o.estimated_value or 0)
        line_sum = lines.get(o.id, [0.0])[0]
        sf_rate = number(sf.get("Currency_Rate__c")) if sf else None
        rate = 1.0 if o.currency == "USD" else 1 / sf_rate if sf_rate else rates.get(o.currency, 1.0)
        sf_amount = number(sf.get("Amount")) if sf else None
        sf_usd = number(sf.get("Total_Order_Value_USD__c")) if sf else None
        restored = (sf_amount is not None and sf_amount >= 0 and not edited
                    and abs(value - sf_amount) > 0.5 and abs(value - line_sum) <= TOLERANCE)
        new_value = round(sf_amount, 2) if restored else value
        from_sf = o.currency != "USD" and not edited and bool(sf_usd) and sf_usd > 0 and abs(new_value - (sf_amount or 0)) <= 0.5
        new_usd = new_value if o.currency == "USD" else round(sf_usd, 2) if from_sf else round(new_value * rate, 2)
        rows_total = revenue.get(o.id, 0.0)
        system_row = None  # (row id, new amount) when the restored value moves the system row
        if restored and o.state != "lost" and len(system.get(o.id, [])) == 1:
            row_id, amount = system[o.id][0]
            wanted = max(round(new_value - (rows_total - amount), 2), 0.0)
            if abs(wanted - amount) >= 0.005:
                system_row, rows_total = (row_id, wanted), rows_total - amount + wanted
        out.append({
            "o": o, "system_row": system_row, "sf": sf, "edited": edited, "restored": restored, "from_sf": from_sf, "rate": rate,
            "value": new_value, "usd": new_usd, "usd_today": value * rates.get(o.currency, 1.0),
            "lines": line_sum, "lines_usd": round(line_sum * rate, 2), "revenue": rows_total,
            "revenue_usd": round(rows_total * rate, 2),
            "sf_amount": sf_amount, "sf_usd": sf_usd,
            "sf_lines": sf_lines.get(sf["Id"]) if sf else None, "sf_revenue": sf_revenue.get(sf["Id"]) if sf else None,
        })
    return out


def write_sql(path: Path, items: list[dict], cutoff: datetime) -> None:
    matched = [p for p in items if p["sf"] is not None and not p["edited"]]
    sql = [
        "-- Salesforce rate, amount and USD values for migrated opportunities (scripts/backfill_stored_usd.py).",
        "-- Run after db/add_stored_usd.sql and before the new application is used. Safe to run again.",
        f"-- {len(matched)} opportunities. Records changed after {cutoff:%Y-%m-%d} are left alone.",
        "BEGIN;",
        "CREATE TEMP TABLE usd_backfill (id UUID PRIMARY KEY, rate NUMERIC(18, 10), value NUMERIC(18, 2), usd NUMERIC(18, 2)) ON COMMIT DROP;",
    ]
    for start in range(0, len(matched), 1000):
        sql.append("INSERT INTO usd_backfill VALUES")
        sql.append(",\n".join(f"  ('{p['o'].id}', {p['rate']:.10f}, {p['value']:.2f}, {p['usd']:.2f})"
                              for p in matched[start:start + 1000]) + ";")
    changed = f"o.id = b.id AND o.updated_at <= '{cutoff.isoformat()}'"
    sql += [
        f"DELETE FROM usd_backfill b WHERE NOT EXISTS (SELECT 1 FROM opportunities o WHERE {changed});",
        "UPDATE opportunities o SET exchange_rate = b.rate, estimated_value = b.value, estimated_value_usd = b.usd",
        "  FROM usd_backfill b WHERE o.id = b.id;",
        *[f"UPDATE opportunity_revenue_terms SET amount = {p['system_row'][1]:.2f} WHERE id = '{p['system_row'][0]}' "
          f"AND EXISTS (SELECT 1 FROM usd_backfill b WHERE b.id = '{p['o'].id}');" for p in matched if p["system_row"]],
        "UPDATE opportunity_line_items l SET line_value_usd = ROUND(l.line_value * b.rate, 2)",
        "  FROM usd_backfill b WHERE l.opportunity_id = b.id;",
        "UPDATE opportunity_revenue_terms r SET amount_usd = ROUND(r.amount * b.rate, 2)",
        "  FROM usd_backfill b WHERE r.opportunity_id = b.id;",
        "-- The system row takes what is left of the header USD, so a reconciled deal's revenue adds up in USD too.",
        "UPDATE opportunity_revenue_terms s SET amount_usd = GREATEST(b.usd - COALESCE((",
        "         SELECT SUM(r.amount_usd) FROM opportunity_revenue_terms r",
        "           LEFT JOIN opportunity_line_items l ON l.id = r.line_item_id",
        "          WHERE r.opportunity_id = b.id AND NOT r.system_generated AND l.status IS DISTINCT FROM 'Dropped'), 0), 0)",
        "  FROM usd_backfill b",
        " WHERE s.opportunity_id = b.id AND s.system_generated AND s.amount > 0",
        "   AND ABS(b.value - (SELECT SUM(r.amount) FROM opportunity_revenue_terms r",
        "                        LEFT JOIN opportunity_line_items l ON l.id = r.line_item_id",
        "                       WHERE r.opportunity_id = b.id AND l.status IS DISTINCT FROM 'Dropped')) <= 1;",
        "UPDATE customer_orders c SET exchange_rate = b.rate,",
        "       order_value_usd = CASE WHEN c.order_value = b.value THEN b.usd ELSE ROUND(c.order_value * b.rate, 2) END",
        "  FROM usd_backfill b, opportunities o",
        " WHERE c.opportunity_id = b.id AND o.id = b.id AND c.currency = o.currency;",
        "SELECT count(*) AS opportunities_updated, ROUND(SUM(usd), 2) AS total_usd FROM usd_backfill;",
        "COMMIT;",
        "",
    ]
    path.write_text("\n".join(sql), encoding="utf-8")


def _sheet(book, title: str, headers: list[str], rows: list[list], widths: dict[int, int] | None = None):
    sheet = book.create_sheet(title)
    sheet.append(headers)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for row in rows:
        sheet.append(row)
    for column in range(1, len(headers) + 1):
        letter = openpyxl.utils.get_column_letter(column)
        sheet.column_dimensions[letter].width = (widths or {}).get(column, 18)
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            if isinstance(cell.value, float):
                cell.number_format = "#,##0.00"
            elif isinstance(cell.value, str) and cell.value.startswith("="):
                cell.data_type = "s"  # a name is text, never a formula
    sheet.freeze_panes = "B2"
    sheet.auto_filter.ref = sheet.dimensions
    return sheet


def mismatches(p: dict) -> tuple[bool, bool, bool]:
    """(header differs from lines, header differs from revenue, lines differ from revenue)."""
    return (abs(p["value"] - p["lines"]) > TOLERANCE, abs(p["value"] - p["revenue"]) > TOLERANCE,
            abs(p["lines"] - p["revenue"]) > TOLERANCE)


def write_report(path: Path, items: list[dict]) -> int:
    book = openpyxl.Workbook()
    book.remove(book.active)
    states = ("open", "hold", "won", "lost")
    summary = []
    for state in (*states, None):
        group = [p for p in items if state is None or p["o"].state == state]
        flags = [mismatches(p) for p in group]
        summary.append([state or "All", len(group), sum(f[0] for f in flags), sum(f[1] for f in flags), sum(f[2] for f in flags),
                        sum(any(f) for f in flags), round(sum(p["usd"] for p in group), 2),
                        round(sum(p["lines_usd"] for p in group), 2), round(sum(p["revenue_usd"] for p in group), 2)])
    _sheet(book, "Summary", ["Stage", "Opportunities", "Header differs from lines", "Header differs from revenue",
                             "Lines differ from revenue", "With any mismatch", "Header total (USD)", "Lines total (USD)",
                             "Revenue total (USD)"], summary, {c: 26 for c in range(1, 10)})
    detail = []
    for p in items:
        flags = mismatches(p)
        if not any(flags):
            continue
        o = p["o"]
        detail.append([
            o.code, o.legacy_code or "", o.name, o.account, o.owner, o.stage, o.state, o.currency,
            p["value"], p["lines"], p["revenue"],
            round(p["value"] - p["lines"], 2) if flags[0] else 0.0,
            round(p["value"] - p["revenue"], 2) if flags[1] else 0.0,
            round(p["lines"] - p["revenue"], 2) if flags[2] else 0.0,
            p["usd"], p["lines_usd"], p["revenue_usd"], p["sf_amount"], p["sf_usd"], p["sf_lines"], p["sf_revenue"],
            "Yes" if p["restored"] else "",
        ])
    detail.sort(key=lambda r: -max(abs(r[14] - r[15]), abs(r[14] - r[16])))
    _sheet(book, "Mismatches", [
        "Opportunity ID", "Legacy ID", "Name", "Account", "Owner", "Sub-Stage", "Stage type", "Currency",
        "Header value", "Sum of lines", "Sum of revenue", "Header - Lines", "Header - Revenue", "Lines - Revenue",
        "Header (USD)", "Lines (USD)", "Revenue (USD)", "Salesforce Amount", "Salesforce USD", "Salesforce lines",
        "Salesforce revenue", "Amount restored",
    ], detail, {3: 40, 4: 32})
    currencies = []
    for code in sorted({p["o"].currency for p in items}):
        group = [p for p in items if p["o"].currency == code]
        currencies.append([code, len(group), round(sum(p["usd_today"] for p in group), 2), round(sum(p["usd"] for p in group), 2),
                           round(sum(p["usd"] - p["usd_today"] for p in group), 2), sum(p["restored"] for p in group),
                           sum(p["from_sf"] for p in group)])
    _sheet(book, "USD before-after", ["Currency", "Opportunities", "USD shown today", "USD after the update", "Change",
                                      "Amounts restored", "USD taken from Salesforce"], currencies, {c: 24 for c in range(1, 8)})
    book.save(path)
    return len(detail)


async def run(a: argparse.Namespace) -> None:
    cutoff = datetime.combine(date.fromisoformat(a.export_date) + timedelta(days=1), time.min, tzinfo=UTC)
    export = read_export(a.export)
    items = plan(*await read_crm(), export, cutoff)
    a.out_dir.mkdir(parents=True, exist_ok=True)
    today = date.today().isoformat()
    sql, report = a.out_dir / f"backfill_stored_usd_{today}.sql", a.out_dir / f"value_mismatch_{today}.xlsx"
    write_sql(sql, items, cutoff)
    listed = write_report(report, items)
    print(f"opportunities {len(items)}, not in the export {sum(p['sf'] is None for p in items)}, "
          f"changed in CRM since {a.export_date} {sum(p['edited'] for p in items)}")
    print(f"amounts restored {sum(p['restored'] for p in items)}, USD taken from Salesforce {sum(p['from_sf'] for p in items)}")
    print(f"USD today {sum(p['usd_today'] for p in items):,.0f} -> after {sum(p['usd'] for p in items):,.0f}")
    print(f"system revenue rows recalculated {sum(bool(p['system_row']) for p in items)}")
    print(f"mismatches listed {listed}")
    print(sql)
    print(report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--export", type=Path, required=True)
    parser.add_argument("--export-date", required=True, help="YYYY-MM-DD the Salesforce export was taken")
    parser.add_argument("--out-dir", type=Path, required=True)
    asyncio.run(run(parser.parse_args()))
