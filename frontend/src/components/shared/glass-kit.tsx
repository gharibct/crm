import * as React from "react";

import { cn } from "@/lib/utils";

// Blue-glass building blocks shared by the dashboards (Pipeline & forecast, Sales performance) and the
// list pages that follow the same design (docs/UI_REDESIGN.md). Colours come from theme.css only.

/** A glass card with a title row. */
export function Card({
  title,
  subtitle,
  aside,
  className,
  children,
  ...rest
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ComponentProps<"section">, "title">) {
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6",
        className,
      )}
      {...rest}
    >
      <div className="mb-4 flex items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">{title}</h2>
          {subtitle ? <p className="mt-1 text-xs text-ink-muted">{subtitle}</p> : null}
        </div>
        {aside ? <div className="ml-auto flex flex-none flex-wrap items-center gap-3">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Zone header: dot, title and what the zone covers. */
export function ZoneHead({ title, scope }: { title: string; scope: React.ReactNode }) {
  return (
    <div className="col-span-full mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 first:mt-0">
      <h2 className="flex items-center text-lg font-semibold tracking-tight text-ink">
        <span aria-hidden className="mr-2.5 inline-block size-2 rounded-full bg-linear-to-br from-forecast-best to-forecast-commit" />
        {title}
      </h2>
      <span className="text-xs text-ink-muted">{scope}</span>
    </div>
  );
}

/** Dashed underline = definition on hover, never a click target. */
export function Def({ tip, children }: { tip: string; children: React.ReactNode }) {
  return (
    <span tabIndex={0} title={tip} className="cursor-help border-b border-dashed border-current">
      {children}
    </span>
  );
}

export function Swatch({ className }: { className: string }) {
  return <i aria-hidden className={cn("inline-block size-2.5 flex-none rounded-xs", className)} />;
}

export function Legend({ items }: { items: [swatch: string, label: string][] }) {
  return (
    <div className="flex flex-wrap gap-3.5 text-xs text-ink-body">
      {items.map(([cls, n]) => (
        <span key={n} className="inline-flex items-center gap-1.5">
          {cls === "target" ? (
            <i aria-hidden className="inline-block w-3.5 border-t-2 border-dashed border-brand" />
          ) : cls === "tick" ? (
            <i aria-hidden className="inline-block h-3 w-0.5 rounded-2xs bg-ink" />
          ) : (
            <Swatch className={cls} />
          )}
          {n}
        </span>
      ))}
    </div>
  );
}

/** Funnel code shown as a pill beside each forecast category wherever categories are listed (decision 2026-11-24):
 *  Closed won is L0 (with L0-X, Closed Won – Extension), Commit L1, Best case L2, Pipeline L3. */
export const CATEGORY_CODE = { "Closed won": "L0", Commit: "L1", "Best case": "L2", Pipeline: "L3" } as const;

export function CodePill({ code }: { code: string | null }) {
  if (!code) return null;
  return (
    <span className="inline-flex h-5 flex-none items-center rounded-pill bg-ice px-[7px] text-2xs font-semibold text-forecast-commit">
      {code}
    </span>
  );
}

export function SoWhat({ children }: { children: React.ReactNode }) {
  return <p className="mt-auto pt-4 text-xs text-ink-muted [&_b]:font-medium [&_b]:text-ink-body">{children}</p>;
}

export function Empty({ title = "Nothing to show", children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-3 py-9 text-center text-sm text-ink-muted">
      <b className="mb-1 block font-medium text-ink-body">{title}</b>
      {children}
    </div>
  );
}

export function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

/** Owner avatar (initials) with name and a second line. */
export function Person({ name, sub }: { name: string; sub?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden
        className="inline-grid size-[30px] flex-none place-items-center rounded-full bg-brand-soft text-2xs font-semibold text-brand"
      >
        {initialsOf(name)}
      </span>
      <div className="min-w-0">
        <div className="truncate text-ink-body">{name || "—"}</div>
        {sub !== undefined ? <div className="mt-0.5 truncate text-xs text-ink-muted">{sub}</div> : null}
      </div>
    </div>
  );
}

/** Pill tabs at the top of the card whose content they filter; midnight when selected, count in a pill. */
export function PillTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: { key: T; label: string; count?: number; hot?: boolean }[];
  value: T;
  onChange: (key: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cn("flex flex-wrap gap-1.5", className)}>
      {tabs.map((t) => {
        const on = t.key === value;
        const hot = Boolean(t.hot && t.count);
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.key)}
            className={cn(
              "inline-flex h-8 items-center gap-[7px] rounded-pill border px-3.5 text-sm transition-colors",
              on ? "border-brand bg-brand font-semibold text-white" : "border-line bg-glass-soft text-ink-body hover:text-ink",
            )}
          >
            {t.label}
            {t.count !== undefined ? (
              <span
                className={cn(
                  "inline-grid h-[18px] min-w-5 place-items-center rounded-control px-1.5 text-2xs font-medium",
                  on
                    ? hot
                      ? "bg-danger-pill text-danger"
                      : "bg-on-dark-soft text-white"
                    : hot
                      ? "bg-danger-soft text-danger"
                      : "bg-brand-wash text-ink-muted",
                )}
              >
                {t.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Table header cell; sortable when `onSort` is given (unsorted columns show the arrow faded). */
export function SortTh({
  label,
  active,
  dir = "asc",
  onSort,
  right,
  tip,
}: {
  label: string;
  active?: boolean;
  dir?: "asc" | "desc";
  onSort?: () => void;
  right?: boolean;
  tip?: string;
}) {
  const cls = cn(
    "sticky top-0 px-2.5 py-2.5 text-xs font-medium whitespace-nowrap text-ink-muted first:pl-6 last:pr-6",
    right ? "text-right" : "text-left",
  );
  if (!onSort) return <th className={cls}>{tip ? <Def tip={tip}>{label}</Def> : label}</th>;
  return (
    <th className={cls} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={onSort}
        title={tip}
        className={cn("group inline-flex items-center gap-1 whitespace-nowrap hover:text-ink-body", active && "font-semibold text-ink")}
      >
        {label}
        <span aria-hidden className={cn("text-2xs", active ? "text-forecast-commit" : "opacity-45 group-hover:opacity-80")}>
          {active && dir === "desc" ? "↓" : "↑"}
        </span>
      </button>
    </th>
  );
}

/** Table cell padding / row height of the redesign's fixed two-line rows. */
export const TD = "h-[60px] border-b border-line px-2.5 py-[9px] align-middle first:pl-6 last:pr-6";
export const ROW = "cursor-pointer last:[&>td]:border-b-0 hover:[&>td]:bg-brand-wash/70";

/** The redesign's pager: "Showing a–b of n", previous, page numbers (windowed), next. */
export function Pager({
  skip,
  limit,
  total,
  onPage,
}: {
  skip: number;
  limit: number;
  total: number;
  onPage: (skip: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const cur = Math.floor(skip / limit) + 1;
  const nums = Array.from({ length: pages }, (_, i) => i + 1).filter((p) => p === 1 || p === pages || Math.abs(p - cur) <= 1);
  const btn = "min-w-10 h-10 rounded-md border border-field-border bg-surface text-xs disabled:cursor-default disabled:opacity-40";
  return (
    <div className="flex items-center gap-2 border-t border-line px-6 pt-3.5 text-xs text-ink-muted">
      <span>
        Showing {total ? skip + 1 : 0}–{Math.min(skip + limit, total)} of {total}
      </span>
      <span className="flex-1" />
      <button type="button" className={btn} disabled={cur === 1} onClick={() => onPage(skip - limit)} aria-label="Previous page">
        ‹
      </button>
      {nums.map((p, i) => (
        <span key={p} className="contents">
          {i > 0 && p - nums[i - 1] > 1 ? <span aria-hidden>…</span> : null}
          <button
            type="button"
            aria-label={`Page ${p}`}
            aria-current={p === cur ? "page" : undefined}
            onClick={() => onPage((p - 1) * limit)}
            className={cn(btn, p === cur && "border-brand bg-brand text-white")}
          >
            {p}
          </button>
        </span>
      ))}
      <button type="button" className={btn} disabled={cur === pages} onClick={() => onPage(skip + limit)} aria-label="Next page">
        ›
      </button>
    </div>
  );
}

/** A small label / value pair (ring card minis). */
export function Mini({ k, v, tone }: { k: React.ReactNode; v: React.ReactNode; tone?: "neg" | "pos" }) {
  return (
    <div>
      <div className="text-xs leading-[18px] whitespace-nowrap text-ink-muted">{k}</div>
      <div
        className={cn(
          "mt-0.5 text-lg font-medium whitespace-nowrap tabular-nums",
          tone === "neg" ? "text-danger" : tone === "pos" ? "text-success-strong" : "text-ink",
        )}
      >
        {v}
      </div>
    </div>
  );
}

export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const signed = (v: number | null, fmt: (n: number) => string) =>
  v == null ? "N/A" : `${v < 0 ? "−" : "+"}${fmt(Math.abs(v))}`;
