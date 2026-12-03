"use client";

import * as React from "react";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

// "Next steps" rail card (UX blue-glass redesign `.ns`): the tinted card with the record's next step and
// follow-up first, then what the current stage needs as a round-check list with an n/m pill, then the actions.
// Presentational only: the caller supplies the steps and whether each is done (derived from the record's data,
// never stored here), so the per-stage wording lives in one place (lib/next-steps.ts).

export type NextStep = {
  label: string;
  hint?: string;
  // true / false when the record's data shows it; undefined = guidance only (no tick).
  done?: boolean;
};

export function NextStepsCard({
  steps,
  intro,
  onToggle,
  record,
  footer,
  action,
  title = "Next steps",
  note,
  className,
}: {
  steps: NextStep[];
  // Heading over the checklist, e.g. "To reach Proposal submission".
  intro?: React.ReactNode;
  // When given, steps render as checkboxes the user can tick; otherwise `done` is shown read-only.
  onToggle?: (index: number, done: boolean) => void;
  // Rows above the checklist: "Next step on record" / "Next follow-up".
  record?: React.ReactNode;
  /** @deprecated use `record`; kept for callers that still pass it. */
  footer?: React.ReactNode;
  // The actions, full width (a secondary and the primary).
  action?: React.ReactNode;
  title?: string;
  // Small print under the checklist.
  note?: React.ReactNode;
  className?: string;
}) {
  const headingId = React.useId();
  const doneCount = steps.filter((s) => s.done).length;
  // The counter covers only steps whose state is known (or user-tickable).
  const tracked = onToggle ? steps.length : steps.filter((s) => s.done !== undefined).length;
  const top = record ?? footer;

  return (
    <section
      aria-labelledby={headingId}
      className={cn("flex flex-col rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6", className)}
    >
      <h2 id={headingId} className="mb-1.5 text-lg font-semibold text-ink">
        {title}
      </h2>
      {/* The divider only separates the record rows from a checklist under them. */}
      {top ? (
        <div className={cn("flex flex-col gap-4 pt-1", intro || steps.length ? "mb-3.5 border-b border-line pb-3" : "mb-1")}>{top}</div>
      ) : null}

      {intro ? (
        <p className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-forecast-commit">
          {intro}
          {tracked > 0 ? (
            <span
              className={cn(
                "ml-auto inline-flex h-[22px] items-center rounded-sm px-2 text-xs font-medium tabular-nums",
                doneCount === tracked ? "bg-success-soft text-success" : "bg-warning-soft text-warning",
              )}
            >
              {doneCount}/{tracked}
            </span>
          ) : null}
        </p>
      ) : null}

      {steps.length > 0 ? (
        <ul className="flex flex-col">
          {steps.map((s, i) => (
            <li key={`${i}-${s.label}`}>
              <StepRow step={s} index={i} onToggle={onToggle} />
            </li>
          ))}
        </ul>
      ) : null}
      {note ? <p className="mt-1.5 mb-1 text-xs text-ink-muted">{note}</p> : null}
      {action ? <div className="mt-2 flex flex-col gap-2">{action}</div> : null}
    </section>
  );
}

function StepRow({
  step,
  index,
  onToggle,
}: {
  step: NextStep;
  index: number;
  onToggle?: (index: number, done: boolean) => void;
}) {
  const icon = (
    <i
      aria-hidden
      className={cn(
        "grid size-5 flex-none place-items-center rounded-full",
        step.done ? "bg-success-soft text-success-strong" : "bg-glass text-ink-muted",
      )}
    >
      {step.done ? <Check className="size-3" strokeWidth={2.6} /> : step.done === undefined ? <span className="size-1.5 rounded-full bg-forecast-commit" /> : null}
    </i>
  );
  const text = (
    <span className="min-w-0">
      <span className={cn("block text-sm", step.done === false ? "text-ink-muted" : "text-ink-body")}>{step.label}</span>
      {step.hint ? <span className="block text-xs text-ink-muted">{step.hint}</span> : null}
    </span>
  );
  if (onToggle) {
    return (
      <label className="flex cursor-pointer items-center gap-2.5 py-1.5">
        <input
          type="checkbox"
          checked={!!step.done}
          onChange={(e) => onToggle(index, e.target.checked)}
          className="size-4 flex-none accent-forecast-commit"
        />
        {text}
      </label>
    );
  }
  return (
    <div className="flex items-center gap-2.5 py-1.5">
      {icon}
      <span className="sr-only">{step.done ? "Done: " : step.done === false ? "To do: " : ""}</span>
      {text}
    </div>
  );
}

/** A read-only field box on the tinted card (label over a soft glass value box). */
export function RecordField({ label, children, muted }: { label: string; children: React.ReactNode; muted?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">{label}</span>
      <div
        className={cn(
          "flex min-h-10 items-center rounded-control border border-surface bg-glass-soft px-3 py-[9px] text-sm font-semibold [overflow-wrap:anywhere]",
          muted ? "text-warning" : "text-ink",
        )}
      >
        {children}
      </div>
    </div>
  );
}
