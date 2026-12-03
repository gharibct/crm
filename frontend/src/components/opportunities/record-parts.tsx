import type * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft } from "lucide-react";

import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { PageBanner } from "@/components/shell/page-banner";
import { cn } from "@/lib/utils";
import type { Opportunity } from "@/lib/api/opportunities";

// Parts shared by the record pages (UX redesign, opportunity.html): the opportunity record and its Edit page, and the
// account and contact records, which follow the same skeleton (docs/UI_REDESIGN.md, Designed by dev).

/** Sticky glass back bar: "‹ Sales opportunities · SI-… (· Edit)"; other records pass their list. */
export function RecordBackBar({
  code,
  editing = false,
  href = "/opportunities",
  label = "Opportunities",
}: {
  code: string;
  editing?: boolean;
  href?: string;
  label?: string;
}) {
  return (
    <div className="sticky top-14 md:top-0 z-20 -mx-4 border-b border-glass-line bg-glass-bar px-4 py-2.5 backdrop-blur-[var(--blur-bar)] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      <Link href={href} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-link">
        <ChevronLeft className="size-3.5" aria-hidden />
        {label}
        <span aria-hidden>·</span>
        <b className="font-medium text-ink-body">{code}</b>
        {editing ? (
          <>
            <span aria-hidden>·</span>Edit
          </>
        ) : null}
      </Link>
    </div>
  );
}

/** Status pill in the record title (redesign `.st`, 22px): Opportunity while open, Closed won / lost after. */
export function TitleStatus({ si }: { si: Opportunity }) {
  const big = "h-[22px] px-2 text-xs tracking-normal";
  return si.stage_type === "open" ? (
    <MainStatusBadge status="Opportunity" className={big} />
  ) : (
    <SubStageBadge name={si.stage_type === "won" ? "Closed won" : "Closed lost"} stageType={si.stage_type} className={big} />
  );
}


/** Record header (redesign `.rec-head`): big title with its status pills, a meta line, the page banner, and the
 *  record's actions on the right. */
export function RecordHeader({
  title,
  pills,
  meta,
  actions,
}: {
  title: string;
  pills?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="mt-1 mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
      <div className="min-w-0 flex-1">
        <h1 className="mb-2 flex flex-wrap items-center gap-2.5 text-4xl leading-[1.15] font-normal tracking-[-.03em] text-ink">
          {title}
          {pills ? <span className="flex translate-y-[3px] flex-wrap gap-2 tracking-normal">{pills}</span> : null}
        </h1>
        {meta ? <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ink-muted">{meta}</div> : null}
        <PageBanner />
      </div>
      {actions ? <div className="flex flex-none flex-wrap gap-2 pt-1">{actions}</div> : null}
    </header>
  );
}

/** A 22px status pill for record titles. */
export function TitlePill({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={`inline-flex h-[22px] items-center rounded-badge px-2 text-xs font-medium whitespace-nowrap ${className}`}>{children}</span>;
}

/** Warning strip under a record header (lock, approval or nudge), with an optional action on the right. */
export function RecordNotice({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-tile border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning">
      <span className="min-w-0 flex-1 [&_b]:font-semibold">{children}</span>
      {action}
    </div>
  );
}

/** Step number disc on a new-record form section (redesign, opportunity New page). */
export function StepNumber({ n }: { n: number }) {
  return (
    <span aria-hidden className="inline-grid size-[26px] flex-none place-items-center rounded-full bg-info-soft text-xs font-semibold text-forecast-commit">
      {n}
    </span>
  );
}

/** A numbered card on a record form (opportunity New / Edit / View; the account form reuses it). Without `n` it is
 *  unnumbered. `collapsible` makes the heading a toggle (native details/summary, so it is keyboard-accessible and
 *  the fields stay mounted while closed); open unless `defaultOpen` is false (user decision 2026-12-02). */
export function FormSection({
  n,
  title,
  note,
  aside,
  highlight,
  idPrefix = "ni",
  collapsible = false,
  defaultOpen = true,
  children,
}: {
  n?: number;
  title: string;
  note?: React.ReactNode;
  /** Shown at the right of the heading (a count badge). */
  aside?: React.ReactNode;
  highlight?: boolean;
  idPrefix?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const id = `${idPrefix}-s${n ?? title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const card = cn(
    "rounded-card border shadow-card",
    highlight ? "border-surface bg-tint" : "border-glass-line bg-glass-card backdrop-blur-[var(--blur-card)]",
  );
  const heading = (
    <>
      {n !== undefined ? <StepNumber n={n} /> : null}
      <span className="block min-w-0 flex-1">
        <h2 id={id} className="mt-0.5 text-md font-semibold text-ink">
          {title}
        </h2>
        {note ? <span className="mt-1 block text-xs text-ink-muted">{note}</span> : null}
      </span>
      {aside ? <span className="flex-none">{aside}</span> : null}
    </>
  );
  if (!collapsible) {
    return (
      <section aria-labelledby={id} className={cn(card, "flex flex-col gap-[18px] p-5 sm:p-6")}>
        <div className="flex items-start gap-3">{heading}</div>
        {children}
      </section>
    );
  }
  return (
    <details open={defaultOpen} className={cn(card, "group/sec")}>
      <summary className="flex cursor-pointer list-none items-start gap-3 rounded-card p-5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:p-6 [&::-webkit-details-marker]:hidden">
        {heading}
        <ChevronDown aria-hidden className="mt-1 size-[18px] flex-none text-ink-muted transition-transform group-open/sec:rotate-180" />
      </summary>
      <section aria-labelledby={id} className="-mt-1.5 flex flex-col gap-[18px] px-5 pb-5 sm:px-6 sm:pb-6">
        {children}
      </section>
    </details>
  );
}

/** Opens the collapsed section around `el` (a field the user is sent to, e.g. a missing required field). */
export function revealField(el: HTMLElement | null) {
  for (let d = el?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
}
