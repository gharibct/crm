import type { ReportColumn, ReportInfo, ReportResult } from "@/lib/api/analytics";

// "Report details": what the report is, what it covers and what each column holds. Everything shown
// comes from the catalogue entry and the result already loaded, so it always matches the numbers below.

const KIND_LABELS: Record<ReportColumn["kind"], string> = {
  text: "Text",
  money: "Amount (USD)",
  count: "Count",
  pct: "Percentage",
  date: "Date",
  number: "Number",
};

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 font-medium break-words">{children}</dd>
    </div>
  );
}

export function ReportDetails({ info, result, filtersApplied }: { info?: ReportInfo; result: ReportResult | undefined; filtersApplied: number }) {
  return (
    <section aria-label="Report details" className="mb-4 rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)] px-5 py-4">
      <h2 className="text-md font-semibold text-ink">Report details</h2>
      <p className="mt-1 text-sm text-ink-body">{result?.description ?? info?.description}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4">
        <Item label="Group">{info?.group ?? "—"}</Item>
        <Item label="Period">{result?.period_label ?? "—"}</Item>
        <Item label="Currency">{result?.reporting_currency ?? "—"} (every amount at the configured rates)</Item>
        <Item label="Rows">
          {result ? result.rows.length.toLocaleString("en-US") : "—"}
          {result?.truncated ? <span className="text-warning"> (first 5,000 only)</span> : null}
        </Item>
        <Item label="Filters on this view">{filtersApplied ? `${filtersApplied} applied (chips above the table)` : "None besides the financial year"}</Item>
        <Item label="Scope">Only the records you are allowed to see</Item>
        <Item label="Formats">Excel (.xlsx, formatted) · CSV (.csv, plain)</Item>
      </dl>
      {result?.columns.length ? (
        <div className="mt-3">
          <h3 className="mb-1.5 text-xs font-bold tracking-wide text-ink-muted uppercase">Columns</h3>
          <ul className="flex flex-wrap gap-1.5">
            {result.columns.map((c) => (
              <li key={c.key} className="rounded-full bg-chip-bg px-2.5 py-0.5 text-xs text-chip-fg">
                <b className="font-semibold">{c.label}</b> · {KIND_LABELS[c.kind]}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
