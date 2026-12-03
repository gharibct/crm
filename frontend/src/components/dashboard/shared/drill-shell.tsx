"use client";

import * as React from "react";
import Link from "next/link";
import { X } from "lucide-react";

import { opportunitiesHref } from "@/lib/api/opportunities";
import { cn } from "@/lib/utils";

/** The dashboards' drill-down side panel (redesign `.drill`): one rule for every chart mark and KPI. It never
 *  changes the page filters or scrolls the page, and the page behind it stays put (no overlay). Esc closes. */
export function DrillShell({
  open,
  onClose,
  kind,
  title,
  sub,
  extra,
  listHref,
  listCount,
  children,
}: {
  open: boolean;
  onClose: () => void;
  kind: string;
  title: string;
  sub: React.ReactNode;
  extra?: React.ReactNode;
  /** Opportunity list query showing the same records. */
  listHref: Record<string, string>;
  listCount: number;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (!open) return;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <aside
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal={false}
      aria-labelledby="drill-title"
      aria-hidden={!open}
      className={cn(
        "fixed inset-y-0 right-0 z-50 flex w-[min(480px,100vw)] flex-col rounded-l-panel border-l border-surface bg-surface shadow-panel outline-none",
        "transition-[transform,visibility] duration-300 ease-out",
        open ? "visible translate-x-0" : "invisible translate-x-full",
      )}
    >
      {open ? (
        <>
          <header className="flex items-start gap-3 border-b border-line px-6 pt-6 pb-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-ink-muted">{kind}</p>
              <h2 id="drill-title" className="mt-1 mb-1 text-xl font-medium tracking-tight text-ink">
                {title}
              </h2>
              <p className="text-xs text-ink-muted tabular-nums">{sub}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              className="rounded-md p-1.5 text-ink-muted hover:bg-brand-wash hover:text-ink"
            >
              <X className="size-4" />
            </button>
          </header>
          {extra}
          <div className="flex-1 overflow-y-auto">{children}</div>
          {/* UX DESIGN.md: buttons right-aligned, primary last. */}
          <footer className="flex justify-end gap-2 border-t border-line px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-pill px-3.5 text-sm font-medium text-ink-muted hover:bg-brand-wash hover:text-ink"
            >
              Close
            </button>
            <Link
              href={opportunitiesHref(listHref)}
              className="inline-flex h-10 items-center rounded-pill bg-brand px-3.5 text-sm font-medium text-white hover:bg-brand-hover"
            >
              Open {listCount} in Sales opportunities
            </Link>
          </footer>
        </>
      ) : null}
    </aside>
  );
}

/** Three figures under the panel header (quarter / team drills). */
export function DrillKpis({ items }: { items: [string, string][] }) {
  return (
    <div className="grid grid-cols-3 gap-3 border-b border-line px-6 py-3.5">
      {items.map(([k, v]) => (
        <div key={k}>
          <span className="block text-xs text-ink-muted">{k}</span>
          <b className="mt-0.5 block text-md font-medium text-ink tabular-nums">{v}</b>
        </div>
      ))}
    </div>
  );
}

/** One record row in the panel: name, two caption lines left; value and captions right. */
export function DrillRow({
  onOpen,
  title,
  left,
  right,
  value,
}: {
  onOpen: () => void;
  title: string;
  left: React.ReactNode;
  right: React.ReactNode;
  value: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full gap-4 border-b border-line px-6 py-3.5 text-left last:border-b-0 hover:bg-brand-wash [&_small]:mt-[3px] [&_small]:block [&_small]:text-xs"
    >
      <span className="min-w-0 flex-1 text-ink-muted">
        <b className="block text-sm font-medium text-ink">{title}</b>
        {left}
      </span>
      <span className="flex-none text-right text-ink-muted tabular-nums">
        <b className="block text-sm font-semibold text-ink">{value}</b>
        {right}
      </span>
    </button>
  );
}

export function DrillEmpty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-3 py-9 text-center text-sm text-ink-muted">
      <b className="mb-1 block font-medium text-ink-body">{title}</b>
      {children}
    </div>
  );
}
