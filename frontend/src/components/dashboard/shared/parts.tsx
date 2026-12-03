import * as React from "react";

import type { Kpi } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Older dashboard helpers still used by Home, Reports and Targets; new pages use ./kit (blue-glass redesign).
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
        "min-w-0 rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)] px-5 py-5 shadow-card sm:px-6",
        className,
      )}
      {...rest}
    >
      <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          {subtitle ? (
            <p className="text-sm text-ink-muted">{subtitle}</p>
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

/** A KPI's value as text: N/A when unavailable, counts plain, percentages to one decimal, money compact. */
export function kpiValue(k: Kpi): string {
  if (k.value === null) return "N/A";
  if (k.kind === "count") return String(k.value);
  if (k.kind === "pct") return `${k.value.toFixed(1)}%`;
  return formatMoney(k.value);
}
