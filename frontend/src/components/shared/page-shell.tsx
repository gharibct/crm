import * as React from "react";

import { PageBanner } from "@/components/shell/page-banner";
import { PageBreadcrumb, type BreadcrumbItem } from "@/components/shell/page-breadcrumb";
import { TabsMore } from "@/components/shared/tabs-more";
import { cn } from "@/lib/utils";

// The standard screen frame: <main>, breadcrumb, title row with actions, the
// page banner, then content. Every CRM screen uses it so spacing stays uniform. The title row matches the
// redesign's page header (shared/page-header.tsx: light 34px title, tight tracking, actions bottom-aligned) so
// dev-designed screens read the same as the UX-designed ones.
export function PageShell({
  crumbs,
  title,
  subtitle,
  actions,
  children,
  wide = true,
  backBar,
}: {
  crumbs: BreadcrumbItem[];
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
  // Record pages (3+ crumbs) keep their back link in a sticky glass bar; list pages show a page-name pill.
  backBar?: boolean;
}) {
  const sticky = backBar ?? crumbs.length >= 3;
  return (
    <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
      <div className={cn("mx-auto", wide ? "max-w-[1400px]" : "max-w-6xl")}>
        {sticky ? (
          <div className="sticky top-14 md:top-0 z-20 -mx-4 border-b border-glass-line bg-glass-bar px-4 py-2.5 backdrop-blur-[var(--blur-bar)] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
            <PageBreadcrumb items={crumbs} plain />
          </div>
        ) : (
          <div className="pt-4 xl:pt-6">
            <PageBreadcrumb items={crumbs} />
          </div>
        )}
        <div className="mt-3.5 flex flex-col gap-x-6 gap-y-3 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0 flex-1">
            <h1 className="mb-2 text-4xl leading-[1.1] font-normal tracking-[-.03em] text-ink">{title}</h1>
            {subtitle ? <p className="text-sm text-ink-muted">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex flex-none flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        <PageBanner />
        <div className="mt-5">{children}</div>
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
    <section className={cn("rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]", className)}>
      {title || actions ? (
        <div className="flex items-start justify-between gap-3 border-b border-line-soft px-5 py-3.5">
          <div>
            {title ? <h2 className="text-md font-semibold text-ink">{title}</h2> : null}
            {subtitle ? <p className="text-xs text-ink-muted">{subtitle}</p> : null}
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
      <div className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{label}</div>
      <div className="mt-1 text-2xl font-bold text-ink tabular-nums">{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-ink-muted">{sub}</div> : null}
    </>
  );
  const cls = cn("rounded-card border border-l-4 border-glass-line bg-glass-card p-4 text-left shadow-card backdrop-blur-[var(--blur-card)]", accent);
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "transition hover:border-line hover:shadow-md")}>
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
  // Same shape as the redesign's sub-stage pill (shared/stage-badges.tsx SubStageBadge), with the configured
  // stage colour as a dot. Stage colors are configuration data (stages.color), hence the inline style.
  return (
    <span className="inline-flex h-5 items-center gap-1.5 rounded-sm bg-surface px-[7px] text-2xs font-medium whitespace-nowrap text-ink ring-1 ring-line">
      <span className="size-1.5 flex-none rounded-full" style={{ background: color }} />
      {name}
    </span>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  variant = "underline",
  more,
}: {
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  onChange: (id: T) => void;
  // "pill": the redesign record tab bar (glass pill strip, equal-width tabs, midnight pill for the active one).
  variant?: "underline" | "pill";
  /** Pill bar only: less-used tabs behind a "More" menu at the end of the bar. */
  more?: { id: T; label: string; count?: number }[];
}) {
  if (variant === "pill") {
    return (
      <div
        role="tablist"
        aria-label="Record sections"
        className="flex gap-0.5 overflow-x-auto rounded-pill border border-surface bg-glass p-[3px] shadow-card"
      >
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
                "inline-flex h-8 min-w-0 flex-[1_1_0] items-center justify-center gap-[7px] rounded-pill px-1.5 text-sm whitespace-nowrap transition-colors",
                on ? "bg-brand font-medium text-white" : "text-ink-muted hover:bg-brand-wash hover:text-ink"
              )}
            >
              {t.label}
              {t.count !== undefined ? (
                <span
                  className={cn(
                    "inline-grid h-[18px] min-w-5 place-items-center rounded-control px-1.5 text-2xs font-medium tabular-nums",
                    on ? "bg-on-dark-soft text-white" : "bg-brand-wash text-ink-muted"
                  )}
                >
                  {t.count}
                </span>
              ) : null}
            </button>
          );
        })}
        {more?.length ? <TabsMore tabs={more} active={active} onChange={onChange} /> : null}
      </div>
    );
  }
  return (
    <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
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
              : "border-transparent text-ink-muted hover:text-ink"
          )}
        >
          {t.label}
          {t.count !== undefined ? (
            <span className="rounded-full bg-line-soft px-1.5 text-2xs text-ink-body tabular-nums">{t.count}</span>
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
          <dt className="text-xs font-medium text-ink-muted">{label}</dt>
          <dd className="mt-1 text-sm text-ink">{value || <span className="text-field-placeholder">—</span>}</dd>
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
              : "border-line bg-surface text-ink-body hover:border-line"
          )}
        >
          {o.label}
          {o.count !== undefined ? <span className="ml-1.5 text-field-placeholder tabular-nums">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return <p className="py-12 text-center text-ink-muted">{label}</p>;
}

/** Full-screen stand-in (loading / error) occupying the page's <main> slot. */
export function ScreenState({ children }: { children: React.ReactNode }) {
  return <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>;
}
