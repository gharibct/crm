"use client";

import * as React from "react";
import Link from "next/link";
import { Check } from "lucide-react";

import type { Initiative } from "@/lib/api/initiatives";
import { classificationValueName, useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";

// Overview tab of the initiative detail page (redesign 2026-11): deal details,
// BANT, what we're selling, outcome and notes. Owner / team and the account live in
// the right column; value, probability and dates in the facts row above the tabs.

export function InitiativeOverview({ si, onShowLines }: { si: Initiative; onShowLines: () => void }) {
  return (
    <div className="flex flex-col gap-3.5">
      <DealDetails si={si} onShowLines={onShowLines} />
      <Qualification si={si} />
      <Selling si={si} />
      <OutcomeNotes si={si} />
    </div>
  );
}

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-xl border border-line bg-surface px-5 py-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const date = (iso: string | null) => (iso ? formatDayMonYear(iso) : null);
const Empty = () => <span className="text-ink-muted">—</span>;

function DealDetails({ si, onShowLines }: { si: Initiative; onShowLines: () => void }) {
  const close = [date(si.expected_close_date) ?? "Not set", si.actual_close_date ? date(si.actual_close_date) : null]
    .filter(Boolean)
    .join(" / ");
  const rows: [string, React.ReactNode][] = [
    [si.actual_close_date ? "Expected / actual close" : "Expected close", <span key="c" className="tabular-nums">{close}</span>],
    ["Lead type", si.lead_type],
    ["Lead source", si.lead_source],
    ["Business category", si.business_category],
    ...(si.probability_overridden ? ([["Probability override", si.probability_justification]] as [string, React.ReactNode][]) : []),
    ["Created", <span key="cr" className="tabular-nums">{`${formatDayMonYear(si.created_at)} · ${si.created_by_name}`}</span>],
    ["Last modified", <span key="lm" className="tabular-nums">{`${formatDayMonYear(si.updated_at)} · ${si.updated_by_name}`}</span>],
    [
      "Line items",
      si.line_item_count ? (
        <button key="li" type="button" onClick={onShowLines} className="font-semibold text-link hover:underline">
          {si.line_item_count} {si.line_item_count === 1 ? "item" : "items"} · view
        </button>
      ) : (
        "None (provisional value)"
      ),
    ],
    // The Orders tab was removed (decision 2026-11-03); won records link to their orders.
    ...(si.stage_type === "won"
      ? ([
          [
            "Customer orders",
            <Link key="o" href={`/orders?initiative_id=${si.id}`} className="font-semibold text-link hover:underline">
              View orders
            </Link>,
          ],
        ] as [string, React.ReactNode][])
      : []),
  ];
  return (
    <Section title="Deal details">
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-5 gap-y-3.5">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-ink-muted">{k}</dt>
            <dd className="mt-0.5 text-sm text-ink">{v || <Empty />}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Qualification({ si }: { si: Initiative }) {
  const items: [string, string | null][] = [
    ["Budget", si.bant_budget],
    ["Authority", si.bant_authority],
    ["Need", si.bant_need],
    ["Timeline", si.bant_timeline],
  ];
  const recorded = items.filter(([, v]) => v?.trim()).length;
  return (
    <Section
      title="Qualification (BANT)"
      aside={
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-semibold",
            recorded === 4 ? "bg-success-soft text-success" : "bg-warning-soft text-warning"
          )}
        >
          {recorded} of 4 recorded
        </span>
      }
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2.5">
        {items.map(([k, v]) => {
          const ok = !!v?.trim();
          return (
            <div key={k} className="flex gap-2.5 rounded-lg border border-line px-3 py-2.5">
              <span
                className={cn(
                  "flex size-5.5 flex-none items-center justify-center rounded-full",
                  ok ? "bg-success-soft text-success" : "border border-dashed border-warning-border bg-warning-wash"
                )}
              >
                {ok ? <Check className="size-3" strokeWidth={3} aria-hidden /> : null}
              </span>
              <span className="min-w-0">
                <span className="block text-xs text-ink-muted">{k}</span>
                <span className={cn("block text-sm", ok ? "font-semibold text-ink" : "font-medium text-warning")}>{ok ? v : "Not recorded"}</span>
              </span>
            </div>
          );
        })}
      </div>
      {si.qualification_remarks ? (
        <p className="mt-3 text-sm text-ink-body">
          <span className="text-xs text-ink-muted">Qualification remarks: </span>
          {si.qualification_remarks}
        </p>
      ) : null}
    </Section>
  );
}

function Selling({ si }: { si: Initiative }) {
  const structure = useSalesStructure().data;
  const classes = (structure?.classifications ?? []).filter((c) => c.is_active || si.classifications[c.id]);
  return (
    <Section title="What we're selling">
      {classes.length ? (
        <div className="flex flex-wrap gap-2">
          {classes.map((c) => (
            <span key={c.id} className="inline-flex flex-col rounded-lg border border-line bg-surface-subtle px-3 py-2">
              <span className="text-[11px] font-semibold tracking-wide text-ink-muted">{c.name}</span>
              <span className="text-sm font-semibold text-ink">
                {si.classifications[c.id] ? classificationValueName(structure, si.classifications[c.id]) : <Empty />}
              </span>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink-muted">{structure ? "No classifications are configured." : "Loading…"}</p>
      )}
    </Section>
  );
}

function OutcomeNotes({ si }: { si: Initiative }) {
  const closed = si.stage_type !== "open";
  const notes: [string, React.ReactNode][] = [
    ...(si.on_hold
      ? ([[
          "On hold",
          `${si.hold_reason}: ${si.hold_remarks ?? ""}${si.hold_resume_date ? ` (resume ${formatDayMonYear(si.hold_resume_date)})` : ""}`,
        ]] as [string, React.ReactNode][])
      : []),
    ...(si.disposition ? ([[`Discontinued (${si.disposition})`, si.disposition_remarks]] as [string, React.ReactNode][]) : []),
    ...(si.stage_type === "lost" ? ([["Loss reason", si.loss_reason]] as [string, React.ReactNode][]) : []),
    ...(closed
      ? ([["Closure remarks", si.closure_remarks || <span key="n" className="font-medium text-warning">Not recorded</span>]] as [string, React.ReactNode][])
      : []),
    ["Description", si.description],
  ];
  return (
    <Section title="Outcome & notes">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4">
        {notes.map(([k, v]) => (
          <div key={k}>
            <div className="text-xs text-ink-muted">{k}</div>
            <div className="mt-1 text-sm text-ink">{v || <Empty />}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}
