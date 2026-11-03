"use client";

import { Check } from "lucide-react";

import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { quarterOf, stageById, type ConfigBundle, type MainStatus, type SubStage } from "@/lib/api/config";
import type { Initiative } from "@/lib/api/initiatives";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { requirements, type Draft, type Requirement, type RuleContext } from "./initiative-form-model";
import { displayValue, type Change, type DisplayContext } from "./initiative-form-tracking";

// Right-hand column of the full-page initiative form: New = preview + required-fields
// checklist; Edit = "What you changed", "Ready for <next stage>" and "After saving".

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
  const value = Number(d.provisional_value) || 0;
  const rate = cfg.currencies.find((c) => c.code === d.currency)?.rate_to_usd ?? 0;
  const usd = value * rate;
  const prob = Number(d.probability) || 0;
  const quarter = d.expected_close_date ? quarterOf(cfg, d.expected_close_date)?.label : undefined;
  const done = reqs.filter((r) => r.met).length;
  const complete = done === reqs.length;

  return (
    <aside aria-label="Summary" className="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-4">
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface px-4.5 py-4">
        <div className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Preview</div>
        <div>
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            <MainStatusBadge status={d.main_status as MainStatus} />
            {stage ? <SubStageBadge name={stage.name} /> : null}
          </div>
          <div className="text-base leading-snug font-bold text-ink">{d.name.trim() || "Untitled initiative"}</div>
          <div className="text-[13px] text-ink-muted">{accountName || "No account yet"}</div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px] tabular-nums">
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

      <section aria-labelledby="ni-reqs" className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface px-4.5 py-4">
        <div className="flex items-baseline justify-between">
          <h2 id="ni-reqs" className="font-bold text-ink">
            Needed to create {d.main_status === "Opportunity" ? "an" : "a"} {d.main_status.toLowerCase()}
          </h2>
          <span className={cn("text-xs font-bold tabular-nums", complete ? "text-success" : "text-warning")}>
            {done}/{reqs.length}
          </span>
        </div>
        <ul className="flex flex-col gap-1.5 text-[13px]">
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
        <p className="text-xs text-ink-muted">Switch the status above to see what each stage needs. Attachments can be added after the initiative is created.</p>
      </section>
    </aside>
  );
}

// Requirements every record already meets on the Edit page (they're checked on save);
// "Ready for next stage" lists only what the next sub-stage adds.
const BASIC = new Set(["name", "account_id", "owner_id", "probability_justification"]);

export function EditReviewRail({
  cfg,
  si,
  original,
  draft,
  changes,
  display,
  ownerReason,
  nextStage,
  rules,
}: {
  cfg: ConfigBundle;
  si: Initiative;
  original: Draft;
  draft: Draft;
  changes: Change[];
  display: DisplayContext;
  ownerReason: string;
  nextStage: SubStage | undefined;
  rules: RuleContext;
}) {
  const note = (key: string): string | null => {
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
  };

  const ready: Requirement[] = nextStage
    ? requirements(
        { ...draft, main_status: nextStage.main_status, sub_stage_id: nextStage.id, probability: String(nextStage.probability), probability_justification: "" },
        rules
      ).filter((r) => !BASIC.has(r.key) && !r.key.startsWith("cls:"))
    : [];
  const readyDone = ready.filter((r) => r.met).length;

  const value = rules.hasLineItems ? si.estimated_value : Number(draft.provisional_value) || 0;
  const rate = cfg.currencies.find((c) => c.code === draft.currency)?.rate_to_usd ?? 0;
  const usd = value * rate;
  const prob = Number(draft.probability) || 0;
  const quarter = draft.expected_close_date ? quarterOf(cfg, draft.expected_close_date)?.label : undefined;

  return (
    <aside aria-label="Review changes" className="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-4">
      <section aria-labelledby="ei-changes" className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface px-4.5 py-4">
        <div className="flex items-baseline justify-between">
          <h2 id="ei-changes" className="font-bold text-ink">What you changed</h2>
          <span className={cn("rounded-full px-2 py-px text-xs font-bold tabular-nums", changes.length ? "bg-warning-soft text-warning" : "bg-line-soft text-ink-muted")}>
            {changes.length ? `${changes.length} change${changes.length === 1 ? "" : "s"}` : "None"}
          </span>
        </div>
        {changes.length === 0 ? (
          <p className="text-xs text-ink-muted">
            Nothing yet. Changed fields are marked <span className="text-warning-strong">●</span> in the form.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {changes.map((c) => {
              const n = note(c.key);
              return (
                <li key={c.key} className="border-l-3 border-warning-border pl-2.5 text-[13px]">
                  <div className="font-semibold text-ink">{c.label}</div>
                  <div className="tabular-nums">
                    <span className="text-ink-muted line-through">{displayValue(original, c.key, display)}</span> <span aria-hidden>→</span>
                    <span className="sr-only"> changed to </span> <span className="font-semibold text-ink">{displayValue(draft, c.key, display)}</span>
                  </div>
                  {n ? <div className="text-xs text-warning">{n}</div> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="ei-ready" className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface px-4.5 py-4">
        {nextStage ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="ei-ready" className="font-bold text-ink">Ready for {nextStage.name}?</h2>
              {ready.length ? (
                <span className={cn("text-xs font-bold tabular-nums", readyDone === ready.length ? "text-success" : "text-warning")}>
                  {readyDone}/{ready.length}
                </span>
              ) : null}
            </div>
            {ready.length ? (
              <ul className="flex flex-col gap-1.5 text-[13px]">
                {ready.map((r) => (
                  <li key={r.key} className="flex items-center gap-2">
                    <span aria-hidden className={cn("flex size-4.5 flex-none items-center justify-center rounded-full", r.met ? "bg-brand text-white" : "border-2 border-field-border")}>
                      {r.met ? <Check className="size-3" strokeWidth={3} /> : null}
                    </span>
                    <span className={r.met ? "text-ink-muted" : "font-semibold text-ink"}>
                      <span className="sr-only">{r.met ? "Done: " : "Missing: "}</span>
                      {r.label.replace(/ \(mandatory at .*\)$/, "")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-ink-muted">Nothing extra is needed to move on.</p>
            )}
            <p className="text-xs text-ink-muted">
              {nextStage.funnel_code ? `The next stage is ${nextStage.funnel_code}. ` : ""}These are checked when you use Change stage.
            </p>
          </>
        ) : (
          <>
            <h2 id="ei-ready" className="font-bold text-ink">Next stage</h2>
            <p className="text-[13px] text-ink-muted">This initiative is at its last open stage.</p>
          </>
        )}
      </section>

      <section className="rounded-xl border border-line bg-surface px-4.5 py-3.5">
        <div className="mb-2 text-[11px] font-semibold tracking-wider text-ink-muted uppercase">After saving</div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px] tabular-nums">
          <dt className="text-ink-muted">Value</dt>
          <dd className="text-right font-semibold text-ink">
            {value > 0 ? `${formatMoney(value, draft.currency, false)}${draft.currency === REPORTING_CURRENCY || !rate ? "" : ` · ${formatMoney(usd)}`}` : "—"}
          </dd>
          <dt className="text-ink-muted">Weighted</dt>
          <dd className="text-right font-semibold text-brand">{value > 0 && rate ? `${formatMoney((usd * prob) / 100)} at ${prob}%` : "—"}</dd>
          <dt className="text-ink-muted">Forecast in</dt>
          <dd className="text-right font-semibold text-ink">{quarter ?? (draft.expected_close_date ? "Outside the set-up years" : "No close date")}</dd>
          <dt className="text-ink-muted">Owner</dt>
          <dd className="text-right text-ink">{draft.owner_id ? display.userName(draft.owner_id) : "—"}</dd>
        </dl>
      </section>
    </aside>
  );
}
