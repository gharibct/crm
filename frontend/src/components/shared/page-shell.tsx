import * as React from "react";

import { PageBanner } from "@/components/shell/page-banner";
import { PageBreadcrumb, type BreadcrumbItem } from "@/components/shell/page-breadcrumb";
import { cn } from "@/lib/utils";

// The standard screen frame: <main>, breadcrumb, title row with actions, the
// page banner, then content. Every CRM screen uses it so spacing stays uniform.
export function PageShell({
  crumbs,
  title,
  subtitle,
  actions,
  children,
  wide = true,
}: {
  crumbs: BreadcrumbItem[];
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <main className="min-w-0 flex-1 bg-slate-50 p-6 lg:p-8">
      <div className={cn("mx-auto", wide ? "max-w-[1400px]" : "max-w-6xl")}>
        <PageBreadcrumb items={crumbs} />
        <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
            {subtitle ? <p className="mt-1 text-sm text-slate-500">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        <PageBanner />
        <div className="mt-6">{children}</div>
      </div>
    </main>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("rounded-xl border border-slate-200 bg-white shadow-sm", className)}>
      {title || actions ? (
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div>
            {title ? <h2 className="text-sm font-bold text-slate-900">{title}</h2> : null}
            {subtitle ? <p className="text-xs text-slate-500">{subtitle}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      <div className={cn("p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

export function KpiTile({
  label,
  value,
  sub,
  onClick,
  tone = "slate",
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  onClick?: () => void;
  tone?: "slate" | "blue" | "green" | "amber" | "red" | "violet";
}) {
  const accent = {
    slate: "border-l-slate-300",
    blue: "border-l-highlight",
    green: "border-l-emerald-500",
    amber: "border-l-amber-500",
    red: "border-l-red-500",
    violet: "border-l-violet-500",
  }[tone];
  const body = (
    <>
      <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</div>
      <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-slate-500">{sub}</div> : null}
    </>
  );
  const cls = cn("rounded-xl border border-l-4 border-slate-200 bg-white p-4 text-left shadow-sm", accent);
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "transition hover:border-slate-300 hover:shadow-md")}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function KpiRow({ children }: { children: React.ReactNode }) {
  return <div className="mb-6 grid grid-cols-2 gap-4 xl:grid-cols-4">{children}</div>;
}

export function StageBadge({ name, color }: { name: string; color: string }) {
  // Stage colors are configuration data (stages.color), hence the inline style.
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-slate-700">
      <span className="size-2 rounded-full" style={{ background: color }} />
      {name}
    </span>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  variant = "underline",
}: {
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  onChange: (id: T) => void;
  // "pill": the redesign 2026-11 tab bar (white strip, solid brand pill for the active tab).
  variant?: "underline" | "pill";
}) {
  if (variant === "pill") {
    return (
      <div role="tablist" aria-label="Record sections" className="flex gap-0.5 overflow-x-auto rounded-[10px] border border-line bg-surface p-1">
        {tabs.map((t) => {
          const on = active === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onChange(t.id)}
              className={cn(
                "flex h-9 items-center rounded-[7px] px-3.5 text-sm whitespace-nowrap",
                on ? "bg-brand font-semibold text-white" : "font-medium text-ink-body hover:bg-surface-subtle"
              )}
            >
              {t.label}
              {t.count !== undefined ? (
                <span className={cn("ml-1.5 rounded-full px-1.5 text-[11px] tabular-nums", on ? "bg-surface text-brand" : "bg-line-soft text-ink-body")}>
                  {t.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-semibold transition-colors",
            active === t.id
              ? "border-link text-brand"
              : "border-transparent text-slate-500 hover:text-slate-800"
          )}
        >
          {t.label}
          {t.count !== undefined ? (
            <span className="rounded-full bg-slate-100 px-1.5 text-[11px] text-slate-600 tabular-nums">{t.count}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** Label/value grid used on detail pages. */
export function InfoList({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs font-medium text-slate-500">{label}</dt>
          <dd className="mt-1 text-sm text-slate-800">{value || <span className="text-slate-400">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Segmented quick-filter chips with counts. */
export function QuickViews<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; count?: number }[];
  value: T | "";
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
            value === o.value
              ? "border-link bg-info-soft text-brand"
              : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
          )}
        >
          {o.label}
          {o.count !== undefined ? <span className="ml-1.5 text-slate-400 tabular-nums">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return <p className="py-12 text-center text-slate-500">{label}</p>;
}

/** Full-screen stand-in (loading / error) occupying the page's <main> slot. */
export function ScreenState({ children }: { children: React.ReactNode }) {
  return <main className="min-w-0 flex-1 bg-slate-50 p-6 lg:p-8">{children}</main>;
}
