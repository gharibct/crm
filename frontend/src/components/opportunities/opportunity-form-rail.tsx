"use client";

import { Check, ChevronUp } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { quarterOf, stageById, type ConfigBundle, type MainStatus, type SubStage } from "@/lib/api/config";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { draftTotal, draftUsdTotal, requirements, type Draft, type Requirement, type RuleContext } from "./opportunity-form-model";
import { displayValue, type Change, type DisplayContext } from "./opportunity-form-tracking";

// Right-hand column of the New opportunity page (preview + required-fields checklist), and the Edit page's
// readiness check and "What you changed" list (shown from the save bar).

export function NewSummaryRail({
  cfg,
  d,
  accountName,
  reqs,
  onGoTo,
}: {
  cfg: ConfigBundle;
  d: Draft;
  accountName: string;
  reqs: Requirement[];
  onGoTo: (key: string) => void;
}) {
  const stage = stageById(cfg, d.sub_stage_id);
  const value = draftTotal(d);
  const rate = cfg.currencies.find((c) => c.code === d.currency)?.rate_to_usd ?? 0;
  const usd = draftUsdTotal(d, rate);
  const prob = Number(d.probability) || 0;
  const quarter = d.expected_close_date ? quarterOf(cfg, d.expected_close_date)?.label : undefined;
  const done = reqs.filter((r) => r.met).length;
  const complete = done === reqs.length;

  return (
    <aside aria-label="Summary" className="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-[120px]">
      <section className="flex flex-col gap-3 rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6">
        <div className="text-xs text-ink-muted">Preview</div>
        <div>
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            <MainStatusBadge status={d.main_status as MainStatus} />
            {stage ? <SubStageBadge name={stage.name} /> : null}
          </div>
          <div className={cn("text-xl font-semibold tracking-tight [overflow-wrap:anywhere]", d.name.trim() ? "text-ink" : "text-ink-muted")}>{d.name.trim() || "Untitled opportunity"}</div>
          <div className="text-sm text-ink-muted">{accountName || "No account yet"}</div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm tabular-nums">
          <dt className="text-ink-muted">Value</dt>
          <dd className="text-right font-semibold text-ink">
            {value > 0 ? `${formatMoney(value, d.currency, false)}${d.currency === REPORTING_CURRENCY || !rate ? "" : ` · ${formatMoney(usd)}`}` : "—"}
          </dd>
          <dt className="text-ink-muted">Weighted</dt>
          <dd className="text-right font-semibold text-brand">{value > 0 && rate ? `${formatMoney((usd * prob) / 100)} at ${prob}%` : "—"}</dd>
          <dt className="text-ink-muted">Forecast in</dt>
          <dd className="text-right font-semibold text-ink">{quarter ?? (d.expected_close_date ? "Outside the set-up years" : "No close date")}</dd>
        </dl>
      </section>

      <section aria-labelledby="ni-reqs" className="flex flex-col gap-2.5 rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
        <div className="flex items-baseline justify-between">
          <h2 id="ni-reqs" className="text-md font-semibold text-ink">
            Needed to create an opportunity
          </h2>
          <span className={cn("text-xs font-bold tabular-nums", complete ? "text-success" : "text-warning")}>
            {done}/{reqs.length}
          </span>
        </div>
        <ul className="flex flex-col gap-1.5 text-sm">
          {reqs.map((r) => (
            <li key={r.key}>
              <button type="button" onClick={() => onGoTo(r.key)} className="flex w-full items-center gap-2 text-left hover:underline">
                <span
                  aria-hidden
                  className={cn(
                    "flex size-4.5 flex-none items-center justify-center rounded-full",
                    r.met ? "bg-brand text-white" : "border-2 border-field-border"
                  )}
                >
                  {r.met ? <Check className="size-3" strokeWidth={3} /> : null}
                </span>
                <span className={r.met ? "text-ink-muted" : "font-semibold text-ink"}>
                  <span className="sr-only">{r.met ? "Done: " : "Missing: "}</span>
                  {r.label}
                </span>
              </button>
              {!r.met && r.key === "line_items" ? <p className="mt-0.5 pl-6.5 text-xs text-ink-muted">{r.message}</p> : null}
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-muted">Switch the status above to see what each stage needs. Attachments can be added after the opportunity is created.</p>
      </section>
    </aside>
  );
}

// Requirements every record already meets on the Edit page (they're checked on save);
// "Ready for next stage" lists only what the next sub-stage adds.
const BASIC = new Set(["name", "account_id", "owner_id", "probability_justification"]);

/** What the next sub-stage needs beyond the basics, checked against the draft (shown in the Edit page's Next
 *  steps card; the API checks the same when Change stage is used). */
export function readinessFor(nextStage: SubStage | undefined, draft: Draft, rules: RuleContext): Requirement[] {
  if (!nextStage) return [];
  return requirements(
    { ...draft, main_status: nextStage.main_status, sub_stage_id: nextStage.id, probability: String(nextStage.probability), probability_justification: "" },
    rules,
  ).filter((r) => !BASIC.has(r.key) && !r.key.startsWith("cls:"));
}

/** A one-line consequence of a change, shown under it in "What you changed". */
export function changeNote(cfg: ConfigBundle, key: string, original: Draft, draft: Draft, ownerReason: string): string | null {
  if (key === "owner_id") return ownerReason.trim() ? `Reason: ${ownerReason.trim()}` : "Reason required";
  if (key === "expected_close_date" && draft.expected_close_date) {
    const before = original.expected_close_date ? quarterOf(cfg, original.expected_close_date)?.label : undefined;
    const after = quarterOf(cfg, draft.expected_close_date)?.label;
    if (after && before !== after) return before ? `Moves the forecast from ${before} to ${after}` : `Forecast in ${after}`;
  }
  if (key === "probability") {
    const s = stageById(cfg, draft.sub_stage_id);
    return s ? `Sub-stage default is ${s.probability}%` : null;
  }
  if (key === "bant_need" && !draft.bant_need.trim() && draft.main_status === "Opportunity") return "Required for an opportunity";
  return null;
}

/** Left side of the Edit page's save bar (redesign `.ed-bar`): a dot, "N unsaved changes" that opens the list of
 *  what changed (old → new), and a short line of help or what still blocks saving. */
export function EditChanges({
  changes,
  original,
  draft,
  display,
  blockers,
  note,
}: {
  changes: Change[];
  original: Draft;
  draft: Draft;
  display: DisplayContext;
  blockers: string[];
  note: (key: string) => string | null;
}) {
  const n = changes.length;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
      <span aria-hidden className={cn("size-2 flex-none rounded-full", n ? "bg-forecast-best" : "bg-table-header-border")} />
      {n ? (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="inline-flex items-center gap-1 font-semibold text-ink">
              {n} unsaved change{n === 1 ? "" : "s"}
              <ChevronUp className="size-4" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" align="start" className="max-h-80 w-[360px] overflow-auto p-3.5">
            <h4 className="mb-2.5 text-sm font-semibold text-ink">What you changed</h4>
            <ul className="flex flex-col gap-2">
              {changes.map((c) => {
                const extra = note(c.key);
                return (
                  <li key={c.key} className="text-sm text-ink-muted">
                    <b className="block text-xs font-medium text-ink-muted">{c.label}</b>
                    <s className="text-ink-muted">{displayValue(original, c.key, display)}</s> <span aria-hidden>→</span>
                    <span className="sr-only"> changed to </span> <span className="text-ink">{displayValue(draft, c.key, display)}</span>
                    {extra ? <span className="block text-xs text-warning">{extra}</span> : null}
                  </li>
                );
              })}
            </ul>
          </PopoverContent>
        </Popover>
      ) : (
        <b className="font-semibold text-ink">No changes</b>
      )}
      <span className="text-ink-muted">
        {n && blockers.length ? blockers.join(" · ") : n ? "Changed fields are marked with a dot" : "The last saved version is shown."}
      </span>
    </span>
  );
}
