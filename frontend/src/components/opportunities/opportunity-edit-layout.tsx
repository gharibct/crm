"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Lock } from "lucide-react";

import { stageArrowsFor } from "@/components/shared/stage-arrow-bar";
import { stageById, type ConfigBundle, type SubStage } from "@/lib/api/config";
import type { Opportunity } from "@/lib/api/opportunities";
import { cn } from "@/lib/utils";
import { Facts } from "./opportunity-detail-view";
import type { Requirement } from "./opportunity-form-model";
import { StageSteps } from "./stage-steps";

// Edit page layout, made to look like the View page (user decision 2026-12-01): the same summary bar (stage steps
// display-only since Change stage writes Stage history, read-only facts), the tabs (others disabled until the
// changes are saved or cancelled), then the Overview cards in the New page's order with every field as an input,
// and the next-stage checklist in the rail. Locked fields are disabled inputs with the reason under them. The cards
// and field controls come from the shared form (opportunity-page-form).

// The record's tab bar, shown disabled while editing, same as the View page: no Sale Items tab, Tasks next to
// Revenue, Activities next to Tasks, no More menu (2026-12-03).
const TABS = ["Overview", "Revenue", "Tasks", "Activities", "Contacts", "Attachments", "Timeline"];

/** A locked field: label with a lock, a disabled input and why it can't change. */
export function LockedField({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
        {label}
        <Lock className="ml-auto size-3.5 text-ink-muted" aria-label="Locked" />
      </span>
      <div className="flex h-10 items-center gap-2 rounded-control border border-line bg-field-disabled-bg px-3 text-sm text-ink-muted">
        <Lock className="size-3.5 flex-none" aria-hidden />
        <span className="truncate">{value}</span>
      </div>
      {help ? <span className="text-xs text-ink-muted">{help}</span> : null}
    </div>
  );
}

/** The Edit page's rail: what the next stage needs (the next step inputs are in the Next step section). */
export function EditNextSteps({ nextStage, readiness }: { nextStage: SubStage | undefined; readiness: Requirement[] }) {
  const done = readiness.filter((r) => r.met).length;
  return (
    <section aria-label="Next stage" className="flex flex-col rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6">
      <h2 className="mb-3 text-lg font-semibold text-ink">Next stage</h2>
      {nextStage ? (
        <>
          <p className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-forecast-commit">
            To reach {nextStage.name.toLowerCase()}
            {readiness.length ? (
              <span
                className={cn(
                  "ml-auto inline-flex h-[22px] items-center rounded-sm px-2 text-xs font-medium tabular-nums",
                  done === readiness.length ? "bg-success-soft text-success" : "bg-warning-soft text-warning",
                )}
              >
                {done}/{readiness.length}
              </span>
            ) : null}
          </p>
          {readiness.length ? (
            <ul className="flex flex-col">
              {readiness.map((r) => (
                <li key={r.key} className="flex items-center gap-2.5 py-1.5 text-sm">
                  <i aria-hidden className={cn("grid size-5 flex-none place-items-center rounded-full", r.met ? "bg-success-soft text-success-strong" : "bg-glass text-ink-muted")}>
                    {r.met ? <Check className="size-3" strokeWidth={2.6} /> : null}
                  </i>
                  <span className={r.met ? "text-ink-body" : "text-ink-muted"}>
                    <span className="sr-only">{r.met ? "Done: " : "Missing: "}</span>
                    {r.label.replace(/ \(mandatory at .*\)$/, "")}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">Nothing extra is needed to move on.</p>
          )}
          <p className="mt-1.5 text-xs text-ink-muted">Checked when you use change stage.</p>
        </>
      ) : (
        <p className="text-sm text-ink-muted">This opportunity is at its last open stage.</p>
      )}
    </section>
  );
}

/** The summary bar, as on the record: stage steps (display-only) and the same read-only facts as the View page
 *  (the saved values; value, probability and expected close are edited in the Value & forecast card). */
function Summary({ cfg, si, dirty }: { cfg: ConfigBundle; si: Opportunity; dirty: boolean }) {
  const steps = stageArrowsFor(cfg, stageById(cfg, si.sub_stage_id), si.flow_id);
  const stageReason = dirty ? "Save or discard your changes first." : si.on_hold ? "Resume the opportunity before changing its stage." : null;
  return (
    <section aria-label="Summary" className="rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
      <div
        className="overflow-x-auto border-b border-line"
        title="Stage changes are logged in stage history, so they're made with change stage rather than here."
      >
          <div style={{ minWidth: Math.max(steps.length, 1) * 88 }}>
            <StageSteps stages={steps} currentId={si.sub_stage_id} />
          </div>
          <p className="flex flex-wrap items-center gap-1.5 px-6 pb-3 text-xs text-ink-muted">
            <Lock className="size-3.5" aria-hidden />
            Stage changes are logged in stage history, so they&apos;re made with change stage rather than here.
            {stageReason ? (
              <span className="text-ink-muted">({stageReason})</span>
            ) : (
              <Link href={`/opportunities/${si.id}?action=change-stage`} className="font-medium text-link hover:underline">
                Change stage
              </Link>
            )}
          </p>
        </div>
      <Facts si={si} />
    </section>
  );
}

export function EditLayout({
  cfg,
  si,
  dirty,
  sections,
  rail,
}: {
  cfg: ConfigBundle;
  si: Opportunity;
  dirty: boolean;
  sections: React.ReactNode; // the Overview cards, in the New page's order
  rail: React.ReactNode;
}) {
  return (
    <>
    <Summary cfg={cfg} si={si} dirty={dirty} />
    <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div role="tablist" aria-label="Record sections" className="flex gap-0.5 overflow-x-auto rounded-pill border border-surface bg-glass p-[3px] shadow-card">
            {TABS.map((t, i) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={i === 0}
                aria-disabled={i > 0}
                title={i > 0 ? "Save or cancel your changes to switch tabs." : undefined}
                className={cn(
                  "inline-flex h-8 min-w-0 flex-[1_1_0] items-center justify-center gap-1.5 rounded-pill px-1.5 text-sm whitespace-nowrap",
                  i === 0 ? "bg-brand font-medium text-white" : "cursor-not-allowed text-ink-muted opacity-55",
                )}
              >
                {t}
              </button>
            ))}
          </div>
          {sections}
        </div>

        <aside aria-label="Next stage" className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-[120px]">
          {rail}
        </aside>
    </div>
    </>
  );
}
