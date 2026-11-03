"use client";

import * as React from "react";
import { ArrowRight, Check } from "lucide-react";

import { cn } from "@/lib/utils";

// Highlighted "Next steps" card (redesign 2026-11): what to do at the current stage,
// as a short checklist, with one primary action. Presentational only: the caller
// supplies the steps and whether each is done (derived from the record's data, never
// stored here), so the per-stage wording can live in one place once it is approved.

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
  footer,
  action,
  title = "Next steps",
  className,
}: {
  steps: NextStep[];
  intro?: React.ReactNode;
  // When given, steps render as checkboxes the user can tick (e.g. a visit-only
  // checklist); otherwise `done` is shown read-only.
  onToggle?: (index: number, done: boolean) => void;
  // Extra rows under the list, e.g. "Next step on record" / "Next follow-up".
  footer?: React.ReactNode;
  // The one primary action (a <Button> or <Link>).
  action?: React.ReactNode;
  title?: string;
  className?: string;
}) {
  const headingId = React.useId();
  const doneCount = steps.filter((s) => s.done).length;
  // The counter covers only steps whose state is known (or user-tickable).
  const tracked = onToggle ? steps.length : steps.filter((s) => s.done !== undefined).length;

  return (
    <section
      aria-labelledby={headingId}
      className={cn("flex flex-col gap-2.5 rounded-xl border-2 border-next-border bg-next-bg px-4 py-3.5", className)}
    >
      <div className="flex items-center gap-2.5">
        <span className="flex size-7.5 flex-none items-center justify-center rounded-lg bg-brand text-white">
          <ArrowRight className="size-4" aria-hidden />
        </span>
        <h2 id={headingId} className="flex-1 text-base font-semibold text-ink">
          {title}
        </h2>
        {tracked > 0 ? (
          <span className="rounded-full border border-brand-border bg-surface px-2 py-px text-xs font-bold text-brand-dark tabular-nums">
            {doneCount}/{tracked}
          </span>
        ) : null}
      </div>

      {intro ? <div className="text-sm text-brand-dark">{intro}</div> : null}

      {steps.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {steps.map((s, i) => (
            <li key={`${i}-${s.label}`}>
              <StepRow step={s} index={i} onToggle={onToggle} />
            </li>
          ))}
        </ul>
      ) : null}

      {footer ? <div className="flex flex-col gap-1 border-t border-next-divider pt-2 text-sm">{footer}</div> : null}
      {action}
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
  const box = cn(
    "flex items-start gap-2.5 rounded-lg border bg-surface px-3 py-2",
    step.done ? "border-brand-border-soft opacity-75" : "border-brand-border"
  );
  const text = (
    <span className="min-w-0">
      <span className={cn("block text-sm font-semibold text-ink", step.done && "text-ink-muted line-through")}>
        {step.label}
      </span>
      {step.hint ? <span className="block text-xs text-ink-muted">{step.hint}</span> : null}
    </span>
  );

  if (onToggle) {
    return (
      <label className={cn(box, "cursor-pointer")}>
        <input
          type="checkbox"
          checked={!!step.done}
          onChange={(e) => onToggle(index, e.target.checked)}
          className="mt-0.5 size-4.5 flex-none accent-brand"
        />
        {text}
      </label>
    );
  }
  if (step.done === undefined) {
    return (
      <div className={box}>
        <span className="mt-2 size-1.5 flex-none rounded-full bg-brand" aria-hidden />
        {text}
      </div>
    );
  }
  return (
    <div className={box}>
      <span
        className={cn(
          "mt-0.5 flex size-4.5 flex-none items-center justify-center rounded border",
          step.done ? "border-brand bg-brand text-white" : "border-field-border bg-surface"
        )}
      >
        {step.done ? <Check className="size-3" aria-hidden /> : null}
      </span>
      <span className="sr-only">{step.done ? "Done: " : "To do: "}</span>
      {text}
    </div>
  );
}
