import Link from "next/link";

import { ExportButton } from "@/components/forms/export-button";
import { Card, initialsOf } from "@/components/shared/glass-kit";
import type { HomePersonRow } from "@/lib/api/home";
import { opportunitiesHref } from "@/lib/api/opportunities";
import type { ExportColumn } from "@/lib/export";
import { LEVEL_HINT, l0xHint } from "@/lib/funnel-levels";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// UX Home (2026-11-30): one standard per figure, for every row and the total, written under the table.
// Won is judged against today's pace (as on Sales Performance), coverage under 1.8x is thin, 5+ needing
// attention is highlighted.
const THIN_COVERAGE = 1.8;
const HOT_ATTENTION = 5;

const TH = "h-11 px-2.5 text-xs font-medium whitespace-nowrap text-ink-muted first:pl-6 last:pr-6";
const TD = "h-16 border-t border-line px-2.5 tabular-nums first:pl-6 last:pr-6";

function rules(r: HomePersonRow, pace: number) {
  const pct = r.target ? Math.round((r.won / r.target) * 100) : null;
  return {
    pct,
    low: !!r.target && r.won < (r.target * pace) / 100,
    thin: r.coverage !== null && r.coverage < THIN_COVERAGE,
    hot: r.attention_count >= HOT_ATTENTION,
  };
}

const coverage = (c: number | null) => (c === null ? "—" : `${c.toFixed(1)}×`);

function Bar({ pct, low }: { pct: number | null; low: boolean }) {
  return (
    <span className="relative block h-2 flex-1 overflow-hidden rounded-xs bg-bar-track">
      <i className={cn("absolute inset-y-0 left-0 rounded-xs", low ? "bg-danger" : "bg-forecast-commit")} style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
    </span>
  );
}

/** Avatar and name (DESIGN: person columns always show both); the name opens that branch's opportunities (the
 *  analysis pages have no Manager filter since 2026-12-11). */
function Who({ r }: { r: HomePersonRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span aria-hidden className="inline-grid size-[30px] flex-none place-items-center rounded-full bg-brand-soft text-2xs font-semibold text-brand">
        {initialsOf(r.label)}
      </span>
      <Link href={opportunitiesHref(r.drill)} className="truncate font-medium text-ink hover:text-link hover:underline">
        {r.label}
      </Link>
    </div>
  );
}

function Cells({ r, pace, total }: { r: HomePersonRow; pace: number; total?: boolean }) {
  const x = rules(r, pace);
  return (
    <>
      <td className={cn(TD, "text-right")}>{r.target === null ? <span className="text-ink-muted">N/A</span> : formatMoney(r.target)}</td>
      <td className={cn(TD, "text-right")}>{formatMoney(r.won - r.won_l0x)}</td>
      <td className={cn(TD, "text-right")}>{formatMoney(r.won_l0x)}</td>
      <td className={cn(TD, "text-right")}>{formatMoney(r.commit)}</td>
      <td className={TD}>
        <span className="flex items-center gap-2.5">
          <Bar pct={x.pct} low={x.low} />
          <b className="w-10 text-right font-semibold">{x.pct === null ? "N/A" : `${x.pct}%`}</b>
        </span>
      </td>
      <td className={cn(TD, "text-right", x.thin && "font-semibold text-danger")}>{coverage(r.coverage)}</td>
      <td className={cn(TD, "text-right")}>{r.open_count}</td>
      <td className={cn(TD, "text-right")}>
        {x.hot && !total ? (
          <span className="inline-grid h-[22px] min-w-[22px] place-items-center rounded-pill bg-danger-soft px-1.5 font-semibold text-danger">
            {r.attention_count}
          </span>
        ) : (
          r.attention_count
        )}
      </td>
    </>
  );
}

/** Phones: the total first, then one block per person / team with the bar and two lines of figures. */
function MobileRow({ r, pace, total }: { r: HomePersonRow; pace: number; total?: boolean }) {
  const x = rules(r, pace);
  return (
    <div className="grid gap-2 border-t border-line py-4 first:border-t-0 first:pt-1">
      <div className="flex items-center justify-between gap-3 text-sm font-semibold text-ink tabular-nums">
        {total ? <b>{r.label}</b> : <Who r={r} />}
        <b>{x.pct === null ? "N/A" : `${x.pct}%`}</b>
      </div>
      <Bar pct={x.pct} low={x.low} />
      <small className="text-xs leading-normal text-ink-muted tabular-nums">
        L0 {formatMoney(r.won - r.won_l0x)} + L0-X {formatMoney(r.won_l0x)} of {r.target === null ? "N/A" : formatMoney(r.target)} · L1{" "}
        {formatMoney(r.commit)}
        <br />
        Coverage <span className={cn(x.thin && "font-semibold text-danger")}>{coverage(r.coverage)}</span> · {r.open_count} open ·{" "}
        <span className={cn(x.hot && "font-semibold text-danger")}>{r.attention_count} need attention</span>
      </small>
    </div>
  );
}

const exportColumns = (who: string): ExportColumn<HomePersonRow>[] => [
  { header: who, value: (r) => r.label },
  { header: "Target (USD)", value: (r) => r.target, money: true },
  { header: "L0 (USD)", value: (r) => r.won - r.won_l0x, money: true },
  { header: "L0-X (USD)", value: (r) => r.won_l0x, money: true },
  { header: "L1 (USD)", value: (r) => r.commit, money: true },
  { header: "L0 + L0-X vs target %", value: (r) => (r.target ? Math.round((r.won / r.target) * 100) : null) },
  { header: "Coverage", value: (r) => r.coverage },
  { header: "Open", value: (r) => r.open_count },
  { header: "Need attention", value: (r) => r.attention_count },
];

/** By salesperson (manager) / By sales team (head): one row per direct reportee, each rolling up their reporting
 *  branch against their own target, then the total. */
export function PeopleTable({
  head,
  rows,
  total,
  quarterLabel,
  pace,
}: {
  head: boolean;
  rows: HomePersonRow[];
  total: HomePersonRow;
  quarterLabel: string;
  pace: number;
}) {
  const title = head ? "By sales team" : "By salesperson";
  return (
    <Card
      title={title}
      subtitle={quarterLabel}
      aria-label={title}
      aside={
        <ExportButton
          size="sm"
          title={`${title} ${quarterLabel}`}
          columns={exportColumns(head ? "Sales team" : "Salesperson")}
          rows={() => [...rows, total]}
          disabled={!rows.length}
        />
      }
    >
      {rows.length === 0 ? (
        <p className="pt-1 pb-2 text-sm text-ink-muted">Nobody reports to you yet.</p>
      ) : (
        <>
          <div className="-mx-5 overflow-x-auto max-md:hidden sm:-mx-6">
            <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
              <colgroup>
                <col className="w-[21%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                <col className="w-[16%]" />
                <col className="w-[8%]" />
                <col className="w-[8%]" />
                <col className="w-[11%]" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className={cn(TH, "text-left")}>{head ? "Sales team" : "Salesperson"}</th>
                  <th scope="col" className={cn(TH, "text-right")}>Target</th>
                  <th scope="col" title={LEVEL_HINT.L0} className={cn(TH, "text-right")}>L0</th>
                  <th scope="col" title={l0xHint("sales", undefined)} className={cn(TH, "text-right")}>L0-X</th>
                  <th scope="col" title={LEVEL_HINT.L1} className={cn(TH, "text-right")}>L1</th>
                  <th scope="col" className={cn(TH, "text-left")}>L0 + L0-X vs target</th>
                  <th scope="col" className={cn(TH, "text-right")}>Coverage</th>
                  <th scope="col" className={cn(TH, "text-right")}>Open</th>
                  <th scope="col" className={cn(TH, "text-right")}>Need attention</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td className={TD}>
                      <Who r={r} />
                    </td>
                    <Cells r={r} pace={pace} />
                  </tr>
                ))}
                <tr className="bg-surface-subtle font-semibold text-ink">
                  <td className={TD}>{total.label}</td>
                  <Cells r={total} pace={pace} total />
                </tr>
              </tbody>
            </table>
          </div>
          <div className="md:hidden">
            <MobileRow r={total} pace={pace} total />
            {rows.map((r) => (
              <MobileRow key={r.key} r={r} pace={pace} />
            ))}
          </div>
        </>
      )}
      <p className="mt-4 text-xs leading-normal text-ink-muted max-md:border-t max-md:border-line max-md:pt-3">
        <b className="font-semibold text-danger">Red</b>: L0 + L0-X below today&apos;s pace ({pace}% of the quarter) · coverage under {THIN_COVERAGE}×. Need
        attention {HOT_ATTENTION} or more is highlighted.
      </p>
    </Card>
  );
}
