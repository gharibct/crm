"use client";

import * as React from "react";

import { PageBanner } from "@/components/shell/page-banner";
import { cn } from "@/lib/utils";
import { useSession } from "@/stores/session";

const noSubscribe = () => () => {};
function partOfDay() {
  const h = new Date().getHours();
  return h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
}

/** Redesign page header: page-name pill, "Updated", the title (or a greeting with the user's first name),
 *  the period line, and on the right the page's big KPI numbers or its actions. Without `eyebrow` there is no pill
 *  and "Updated" ends the period line (UX Home, 2026-11-30: the pill is gone, "Updated" ends the subtitle). */
export function DashboardHeader({
  eyebrow,
  title,
  greet = false,
  meta,
  updatedAt,
  updating = false,
  kpisLabel,
  actions,
  children,
}: {
  eyebrow?: string;
  title?: string;
  greet?: boolean;
  meta: string;
  updatedAt?: number;
  /** The figures are being refreshed: the stamp says so until they arrive (a click must never look ignored). */
  updating?: boolean;
  kpisLabel?: string;
  /** Buttons on the right (list pages: Export, New); shown instead of KPIs. */
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const name = useSession((s) => s.user?.full_name ?? "");
  // Time of day exists on the client only (null on the server), so server and client markup can't disagree.
  const part = React.useSyncExternalStore(noSubscribe, partOfDay, () => null);
  const updated = updatedAt ? new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
  const heading = greet && part ? `Good ${part}${name ? `, ${name.split(" ")[0]}` : ""}` : (title ?? eyebrow ?? "");
  const stamp = updated ? (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-ink-muted">
      <i aria-hidden className={cn("size-1.5 rounded-full bg-success-strong", updating && "animate-pulse")} />
      {updating ? "Updating…" : `Updated ${updated}`}
    </span>
  ) : null;

  return (
    // Side by side only from 2xl: the KPI block is nowrap/flex-none (~600px+) and the sidebar eats part of the
    // viewport, so at xl the title column shrank to ~350px and the greeting wrapped onto three lines.
    <header className="mb-5 flex flex-col gap-6 pt-4 2xl:flex-row 2xl:items-end 2xl:pt-6">
      <div className="min-w-0 flex-1">
        {eyebrow ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex h-[26px] items-center rounded-pill border border-surface bg-glass-soft px-3 text-xs font-medium text-forecast-commit">
              {eyebrow}
            </span>
            {stamp}
          </div>
        ) : null}
        <h1 className="mt-3.5 mb-2 text-4xl leading-[1.1] font-normal tracking-[-.03em] text-ink">{heading}</h1>
        {meta || (!eyebrow && stamp) ? (
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-ink-muted">
            {meta}
            {eyebrow ? null : stamp}
          </p>
        ) : null}
        <PageBanner />
      </div>
      {children ? (
        <div aria-label={kpisLabel} className="grid grid-cols-2 gap-x-6 gap-y-5 sm:flex sm:flex-none sm:gap-6">
          {children}
        </div>
      ) : null}
      {actions ? <div className="flex flex-none flex-wrap items-center gap-2 2xl:self-end">{actions}</div> : null}
    </header>
  );
}

/** One header KPI: big light number with an ice badge, label and a caption. Clickable when it opens the
 *  drill-down panel (a subset of the records); `minWidth` keeps the row from shifting between filters. */
export function HeaderKpi({
  label,
  value,
  badge,
  sub,
  alert,
  hotBadge,
  onClick,
  on,
  minWidth,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  badge?: React.ReactNode;
  sub: React.ReactNode;
  alert?: boolean;
  hotBadge?: boolean;
  onClick?: () => void;
  on?: boolean;
  minWidth?: string;
}) {
  const body = (
    <>
      <div
        className={cn(
          "flex items-baseline gap-1.5 text-4xl leading-none font-normal tracking-[-.035em] whitespace-nowrap tabular-nums",
          alert ? "text-danger" : "text-ink",
        )}
      >
        {value}
        {badge ? (
          <span
            className={cn(
              "mt-1 inline-flex h-5 items-center self-start rounded-pill px-[7px] text-2xs font-semibold tracking-normal",
              hotBadge ? "bg-danger-soft text-danger" : "bg-ice text-forecast-commit",
            )}
          >
            {badge}
          </span>
        ) : null}
      </div>
      <div className="mt-2 text-sm font-medium whitespace-nowrap text-ink-body">{label}</div>
      <div className="mt-0.5 text-xs whitespace-nowrap text-ink-muted [&_b]:font-medium [&_b]:text-ink-body">{sub}</div>
    </>
  );
  if (!onClick) return <div className={cn("min-w-0", minWidth)}>{body}</div>;
  return (
    <button
      type="button"
      aria-pressed={Boolean(on)}
      onClick={onClick}
      className={cn(
        "-mx-3 -my-2 flex min-w-0 flex-col items-start rounded-card px-3 py-2 text-left transition-colors hover:bg-glass-soft",
        minWidth,
        on && "bg-surface shadow-select",
      )}
    >
      {body}
    </button>
  );
}
