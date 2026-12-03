"use client";

import { Check, Trophy, XCircle } from "lucide-react";

import type { SubStage } from "@/lib/api/config";
import { cn } from "@/lib/utils";

// Stage picker for the Change stage dialogs (user request 2026-11-27; designed by dev to match the record's stage
// bar, `StageSteps`, logged in docs/UI_REDESIGN.md). Every open stage is a tile in journey order: passed stages show a
// tick, the current one is marked "Now" (not selectable), the chosen one is highlighted and the bar under the tiles
// runs from the current stage to the chosen one. Closing stages (Closed Won / Lost) sit apart, in their own row, so
// a final move is a deliberate choice. Native radio inputs keep it keyboard- and screen-reader-friendly.

export function StagePicker({
  stages,
  closing = [],
  currentId,
  value,
  onChange,
  showProbability = false,
  name = "stage",
  label = "Move to",
}: {
  /** Open stages, in journey order. */
  stages: SubStage[];
  /** Won / lost stages (opportunities only). */
  closing?: SubStage[];
  /** "" on a New form: there is no current stage yet. */
  currentId: string;
  value: string;
  onChange: (id: string) => void;
  showProbability?: boolean;
  name?: string;
  /** Heading over the open stages ("Move to" in Change stage, "Stage" on a New form). */
  label?: string;
}) {
  const n = stages.length;
  const cur = stages.findIndex((s) => s.id === currentId);
  const sel = stages.findIndex((s) => s.id === value);
  // The bar: from the current stage's centre to the chosen one's (either direction); nothing until one is chosen.
  const from = cur >= 0 ? ((cur + 0.5) / n) * 100 : 0;
  const to = sel >= 0 ? ((sel + 0.5) / n) * 100 : from;
  const back = sel >= 0 && cur >= 0 && sel < cur;

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink">{label}</legend>
        {/* pt-2: the "Now" badge pokes above its tile, and overflow-x-auto clips vertically too. */}
        <div className="overflow-x-auto pt-2 pb-1">
          <div style={{ minWidth: n * 96 }}>
            <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
              {stages.map((s, i) => {
                const now = s.id === currentId;
                const chosen = s.id === value;
                const passed = cur >= 0 && i < cur;
                return (
                  <label
                    key={s.id}
                    title={s.description ?? s.name}
                    className={cn(
                      "relative flex min-w-0 flex-col items-center gap-1.5 rounded-tile border px-1.5 pt-3 pb-2.5 text-center transition-colors",
                      "has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                      now
                        ? "cursor-default border-dashed border-table-header-border bg-surface-subtle"
                        : chosen
                          ? "cursor-pointer border-brand bg-brand-wash shadow-select"
                          : "cursor-pointer border-line bg-surface hover:border-brand-border hover:bg-brand-wash",
                    )}
                  >
                    <input
                      type="radio"
                      name={name}
                      className="sr-only"
                      value={s.id}
                      checked={chosen}
                      disabled={now}
                      onChange={() => onChange(s.id)}
                    />
                    {now ? (
                      <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-pill bg-ink px-1.5 text-2xs leading-4 font-semibold text-white">
                        Now
                      </span>
                    ) : null}
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-7 place-items-center rounded-full border-[1.5px] text-xs font-semibold tabular-nums",
                        chosen
                          ? "border-brand bg-brand text-white"
                          : now
                            ? "border-brand bg-surface text-brand"
                            : passed
                              ? "border-transparent bg-info-soft text-forecast-commit"
                              : "border-table-header-border bg-surface text-ink-muted",
                      )}
                    >
                      {chosen || passed ? <Check className="size-3.5" strokeWidth={2.6} /> : i + 1}
                    </span>
                    <span className={cn("text-xs leading-[1.3]", chosen || now ? "font-semibold text-ink" : passed ? "text-ink-body" : "text-ink-muted")}>
                      {s.name}
                    </span>
                    {showProbability ? (
                      <span className="text-2xs text-ink-muted tabular-nums">
                        {s.probability}%{s.funnel_code ? ` · ${s.funnel_code}` : ""}
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
            <div className="relative mt-3 h-1 rounded-2xs bg-bar-track" aria-hidden>
              {sel >= 0 ? (
                <i
                  className={cn("absolute inset-y-0 rounded-2xs", back ? "bg-warning" : "bg-linear-to-r from-forecast-best to-forecast-commit")}
                  style={{ left: `${Math.min(from, to).toFixed(1)}%`, width: `${Math.abs(to - from).toFixed(1)}%` }}
                />
              ) : null}
            </div>
          </div>
        </div>
        {back ? <p className="mt-2 text-xs text-warning">Moving back to an earlier stage: it is marked as a backward move in the history.</p> : null}
      </fieldset>

      {closing.length ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">Or close it</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {closing.map((s) => {
              const chosen = s.id === value;
              const won = s.stage_type === "won";
              const Icon = won ? Trophy : XCircle;
              return (
                <label
                  key={s.id}
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-tile border px-3 py-2.5 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                    chosen
                      ? won
                        ? "border-success-strong bg-success-soft shadow-select"
                        : "border-danger bg-danger-soft shadow-select"
                      : "border-line bg-surface hover:border-table-header-border",
                  )}
                >
                  <input type="radio" name={name} className="sr-only" value={s.id} checked={chosen} onChange={() => onChange(s.id)} />
                  <Icon aria-hidden className={cn("size-5 flex-none", won ? "text-success-strong" : "text-danger")} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{s.name}</span>
                    <span className="block text-2xs text-ink-muted">{won ? "Final · creates a Draft order" : "Final · needs a loss reason"}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
