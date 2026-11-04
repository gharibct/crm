import * as React from "react";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Building blocks shared by the dashboard cards. Colours are theme tokens
// (app/theme.css: forecast-*, perf-*, bar-*).

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className,
  ...rest
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
} & Omit<React.ComponentProps<"section">, "title">) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-xl border border-line bg-surface px-5 py-5 shadow-card sm:px-6",
        className,
      )}
      {...rest}
    >
      <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          {subtitle ? (
            <p className="text-[13px] text-ink-muted">{subtitle}</p>
          ) : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Swatch({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2.5 shrink-0 rounded-[2px]", className)}
    />
  );
}

export function Legend({
  items,
}: {
  items: [label: string, swatch: string][];
}) {
  return (
    <div className="flex flex-wrap items-center gap-3.5 text-xs text-slate-700">
      {items.map(([label, swatch]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <Swatch className={swatch} />
          {label}
        </span>
      ))}
    </div>
  );
}

export const GROSS_WEIGHTED_LEGEND: [string, string][] = [
  ["Gross", "bg-bar-gross"],
  ["Weighted", "bg-bar-weighted"],
];

export type BarRow = {
  key: string;
  label: string;
  meta: string;
  gross: number;
  weighted: number;
};

/** Selectable rows with a gross bar and an inset weighted bar, scaled to the largest gross value. */
export function BarRows({
  rows,
  selected,
  onPick,
  canPick = () => true,
}: {
  rows: BarRow[];
  selected: string | undefined;
  onPick: (key: string) => void;
  canPick?: (row: BarRow) => boolean;
}) {
  const max = Math.max(...rows.map((r) => r.gross), 0.01);
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map((r) => {
        const on = selected === r.key;
        const pickable = canPick(r);
        return (
          <button
            key={r.key}
            type="button"
            aria-pressed={on}
            disabled={!pickable}
            title={
              pickable ? undefined : "This group can't be used as a filter"
            }
            onClick={() => onPick(r.key)}
            className={cn(
              "grid w-full grid-cols-[minmax(0,170px)_minmax(0,1fr)_80px] items-center gap-3 rounded-lg border px-2.5 py-2 text-left transition-colors",
              on
                ? "border-brand bg-table-row-hover"
                : "border-transparent enabled:hover:bg-table-row-alt",
              !pickable && "cursor-default",
            )}
          >
            <span className="flex min-w-0 flex-col">
              <span
                className="truncate text-[13px] font-semibold text-ink"
                title={r.label}
              >
                {r.label}
              </span>
              <span className="truncate text-xs text-ink-muted">{r.meta}</span>
            </span>
            <span className="relative h-[22px] overflow-hidden rounded bg-bar-track">
              <span
                className="absolute inset-y-0 left-0 bg-bar-gross"
                style={{ width: `${(r.gross / max) * 100}%` }}
              />
              <span
                className="absolute inset-y-[5px] left-0 rounded-r-[2px] bg-bar-weighted"
                style={{ width: `${(r.weighted / max) * 100}%` }}
              />
            </span>
            <span className="flex flex-col text-right tabular-nums">
              <span className="font-semibold text-ink">
                {formatMoney(r.gross)}
              </span>
              <span className="text-xs text-brand">
                {formatMoney(r.weighted)}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** "1 opp" / "3 opps", or with a qualifier "1 open opportunity" / "3 open opportunities". */
export function opportunities(n: number, qualifier?: string) {
  if (!qualifier) return `${n} opp${n === 1 ? "" : "s"}`;
  return `${n} ${qualifier} ${n === 1 ? "opportunity" : "opportunities"}`;
}

/** Achievement tone shared by the hero badges and the quarter charts. */
export function attainmentTone(ratio: number | null, warnFrom = 0.9) {
  if (ratio === null) return "text-ink-muted";
  return ratio >= 1
    ? "text-success"
    : ratio >= warnFrom
      ? "text-warning"
      : "text-danger";
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
/** "2026-04-01" -> "Apr 2026". */
export const monYear = (iso: string) =>
  `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Header actions of both dashboards: when the figures were fetched, and Export. */
export function DashboardActions({
  updatedAt,
  onExport,
}: {
  updatedAt: number;
  onExport: () => void;
}) {
  const updated = updatedAt
    ? new Date(updatedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;
  return (
    <>
      {updated ? (
        <span className="mr-1.5 inline-flex items-center gap-1.5 text-xs text-ink-muted">
          <span className="size-2 rounded-full bg-success" aria-hidden />
          Updated {updated}
        </span>
      ) : null}
      <Button onClick={onExport}>
        <Download className="size-4" /> Export
      </Button>
    </>
  );
}

/** A dashboard KPI tile; clickable when it narrows the list below. */
export function KpiCard({
  label,
  value,
  sub,
  onClick,
  alert,
}: {
  label: string;
  value: string;
  sub: string;
  onClick?: () => void;
  alert?: boolean;
}) {
  const body = (
    <>
      <span className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
        {label}
      </span>
      <span
        className={cn(
          "text-[26px] leading-tight font-bold tabular-nums",
          alert ? "text-danger" : "text-ink",
        )}
      >
        {value}
      </span>
      <span className="text-xs text-ink-muted">{sub}</span>
    </>
  );
  const cls =
    "flex min-h-28 flex-col gap-1 rounded-xl border border-line bg-surface p-4 text-left";
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(cls, "transition-colors hover:border-brand/40")}
    >
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export const scrollToId = (id: string) =>
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
