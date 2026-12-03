"use client";

import * as React from "react";
import { Pencil } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Shown instead of an administration screen when the role lacks its permission (the API refuses it anyway). */
export function NotPermitted({ what }: { what: string }) {
  return (
    <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
      <p className="mx-auto max-w-[1400px] py-12 text-center text-ink-muted">Your role can&apos;t manage {what}.</p>
    </main>
  );
}

export function EditAction({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} aria-label={`Edit ${label}`}>
      <Pencil className="size-3.5" /> Edit
    </Button>
  );
}

/** Label / value rows inside a detail card. */
export function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y divide-line-soft text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="grid gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="font-medium text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Small pill for granted values and members. */
export function Chip({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span
      className={
        muted
          ? "inline-flex items-center rounded-full bg-surface-subtle px-2.5 py-1 text-xs text-ink-muted"
          : "inline-flex items-center rounded-full bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand"
      }
    >
      {children}
    </span>
  );
}
