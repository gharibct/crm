"use client";

import * as React from "react";
import { ArrowRight } from "lucide-react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { NextStepsCard, RecordField } from "@/components/shared/next-steps-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { openAttachment } from "@/lib/api/attachments";
import { ApiError } from "@/lib/api/client";
import { stageById, todayIso, useConfig } from "@/lib/api/config";
import { useOpportunityContacts, useUpdateOpportunity, type Opportunity } from "@/lib/api/opportunities";
import { useOrders } from "@/lib/api/orders";
import { formatDateTime, formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { nextStageAfter, nextStepsFor, stepLabelsFor } from "@/lib/next-steps";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import type { ActionReasons } from "./opportunity-actions";

// Right rail of the opportunity record (UX redesign `.rail`): Next step and Next stage (tinted) or Outcome once
// closed, then the Record card (created / modified with time; replaces Account & team, user request 2026-12-02). Next step = the record's next step and follow-up; Next stage = what the
// current stage needs to move on, with Move to Next Stage (split at user request 2026-12-02). Sticky under the back bar on wide screens. Next step and follow-up are edited right in the
// Next steps card, without opening the Edit page (user decision 2026-12-02).

export function OpportunitySidePanel({
  si,
  reasons,
  onMoveTo,
  onCreateOrder,
}: {
  si: Opportunity;
  reasons: ActionReasons;
  onMoveTo: (subStageId: string) => void;
  onCreateOrder: () => void;
}) {
  return (
    <aside aria-label="Summary" className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-[120px]">
      {si.stage_type === "open" ? (
        <>
          <NextStep si={si} reasons={reasons} />
          <NextStage si={si} reasons={reasons} onMoveTo={onMoveTo} />
        </>
      ) : (
        <Outcome si={si} reasons={reasons} onCreateOrder={onCreateOrder} />
      )}
      <RecordCard si={si} />
    </aside>
  );
}

/** The record's next step and follow-up, edited in place. */
function NextStep({ si, reasons }: { si: Opportunity; reasons: ActionReasons }) {
  const late = !!si.next_follow_up_date && si.next_follow_up_date < todayIso();
  const [editing, setEditing] = React.useState(false);

  return (
    <NextStepsCard
      title="Next step"
      steps={[]}
      record={
        editing ? (
          <NextStepEditor si={si} onDone={() => setEditing(false)} />
        ) : (
          <>
            <RecordField label="Next step on record" muted={!si.next_step}>
              {si.next_step || "None recorded"}
            </RecordField>
            <RecordField label="Next follow-up" muted={!si.next_follow_up_date}>
              {si.next_follow_up_date ? (
                <span className={cn("tabular-nums", late && "text-danger")}>
                  {formatDayMonYear(si.next_follow_up_date)}
                  {late ? " · overdue" : ""}
                </span>
              ) : (
                "Not set"
              )}
            </RecordField>
          </>
        )
      }
      action={
        editing ? null : (
          <GatedButton reason={reasons.edit} onClick={() => setEditing(true)} className="w-full">
            Set next step &amp; follow-up
          </GatedButton>
        )
      }
    />
  );
}

/** What the current stage needs before moving on, and the move itself. */
function NextStage({ si, reasons, onMoveTo }: { si: Opportunity; reasons: ActionReasons; onMoveTo: (subStageId: string) => void }) {
  const cfg = useConfig().data;
  const contacts = useOpportunityContacts(si.id);
  const orders = useOrders({ opportunity_id: si.id }, 0, 1, { enabled: false });
  const stage = stageById(cfg, si.sub_stage_id);
  const next = nextStageAfter(cfg, stage);
  const steps = nextStepsFor(stage, { si, contactCount: contacts.data?.length, orderCount: orders.data?.total });
  if (!next && !steps.length) return null;

  return (
    <NextStepsCard
      title="Next stage"
      steps={steps}
      intro={si.on_hold ? "On hold: resume it to move on" : next ? `To reach ${next.name.toLowerCase()}` : null}
      action={
        next ? (
          <GatedButton reason={reasons.changeStage} onClick={() => onMoveTo(next.id)} className="w-full">
            {next.stage_type === "won" ? "Mark as won" : "Move to Next Stage"} <ArrowRight className="size-4" />
          </GatedButton>
        ) : null
      }
    />
  );
}

/** Inline editor for the next step and follow-up date: saves just those two fields (PATCH), stays on the record. */
function NextStepEditor({ si, onDone }: { si: Opportunity; onDone: () => void }) {
  const mutation = useUpdateOpportunity();
  const banner = usePageBanner();
  // The stage's suggested next steps, as on the Overview's Next step card (user request 2026-12-03).
  const suggestions = stepLabelsFor(stageById(useConfig().data, si.sub_stage_id));
  const [step, setStep] = React.useState(si.next_step ?? "");
  const [followUp, setFollowUp] = React.useState(si.next_follow_up_date ?? "");

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    mutation.mutate(
      { id: si.id, next_step: step.trim() || null, next_follow_up_date: followUp || null },
      {
        onSuccess: () => {
          banner.showSuccess(`${si.code} next step saved.`);
          onDone();
        },
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "The next step could not be saved."),
      },
    );
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <Field label="Next step on record" htmlFor="ns-step">
        <Input id="ns-step" className="h-10" value={step} maxLength={500} placeholder="What happens next?" autoFocus onChange={(e) => setStep(e.target.value)} />
      </Field>
      {suggestions.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
          <span>Suggestions:</span>
          {suggestions.map((label) => (
            <button
              key={label}
              type="button"
              aria-pressed={step === label}
              onClick={() => setStep(label)}
              className={cn(
                "h-7 rounded-pill border px-2.5 text-xs",
                step === label ? "border-brand bg-brand text-white" : "border-field-border bg-surface text-ink-body hover:border-forecast-commit hover:text-forecast-commit",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <Field label="Next follow-up" htmlFor="ns-follow">
        <Input id="ns-follow" type="date" className="h-10" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? <ButtonSpinner /> : null}
          Save
        </Button>
      </div>
    </form>
  );
}

function Kv({ k, v, tone }: { k: string; v: React.ReactNode; tone?: "hot" | "none" }) {
  return (
    <div className="flex justify-between gap-3 py-2 text-sm text-ink-muted">
      <span>{k}</span>
      <b className={cn("text-right font-semibold", tone === "hot" ? "text-danger" : tone === "none" ? "font-medium text-warning" : "text-ink")}>{v}</b>
    </div>
  );
}

/** Closed or discontinued: what happened, and the customer order step once won. */
function Outcome({ si, reasons, onCreateOrder }: { si: Opportunity; reasons: ActionReasons; onCreateOrder: () => void }) {
  const won = si.stage_type === "won";
  const orders = useOrders({ opportunity_id: si.id }, 0, 1, { enabled: won });
  return (
    <section aria-label="Outcome" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <h3 className="mb-3 text-md font-semibold text-ink">Outcome</h3>
      {(
        <>
          <Kv k="Result" v={won ? "Closed won" : "Closed lost"} />
          <Kv k="Closed" v={si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"} />
          {won ? <Kv k="Booked" v={formatMoney(si.estimated_value_usd)} /> : <Kv k="Loss reason" v={si.loss_reason || "Not recorded"} tone={si.loss_reason ? undefined : "none"} />}
          {won ? <Kv k="PO / Contract No." v={si.po_number || "Not recorded"} tone={si.po_number ? undefined : "none"} /> : null}
          {won ? (
            <Kv
              k="PO / Contract file"
              tone={si.po_attachment_id ? undefined : "none"}
              v={
                si.po_attachment_id ? (
                  <button
                    type="button"
                    className="max-w-48 truncate text-brand hover:underline"
                    title={si.po_attachment_name}
                    onClick={() =>
                      void openAttachment({ id: si.po_attachment_id!, entity_type: "opportunity", entity_id: si.id, file_name: si.po_attachment_name })
                    }
                  >
                    {si.po_attachment_name || "Open file"}
                  </button>
                ) : (
                  "Not attached"
                )
              }
            />
          ) : null}
          {won ? <Kv k="Customer orders" v={orders.data ? orders.data.total : "…"} tone={orders.data?.total === 0 ? "none" : undefined} /> : null}
          {si.closure_remarks ? <p className="mt-1 text-sm text-ink-body">{si.closure_remarks}</p> : null}
          {won ? (
            <GatedButton reason={reasons.createOrder} onClick={onCreateOrder} className="mt-3 w-full">
              Create customer order <ArrowRight className="size-4" />
            </GatedButton>
          ) : null}
        </>
      )}
    </section>
  );
}

/** When the opportunity was created and last changed, and by whom (local date and time). */
function RecordCard({ si }: { si: Opportunity }) {
  return (
    <section aria-label="Record" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <h3 className="mb-3 text-md font-semibold text-ink">Record</h3>
      <Kv k="Created" v={<Stamp at={si.created_at} by={si.created_by_name} />} />
      <Kv k="Modified" v={<Stamp at={si.updated_at} by={si.updated_by_name} />} />
    </section>
  );
}

function Stamp({ at, by }: { at: string; by: string }) {
  return (
    <span className="block">
      <span className="block tabular-nums">{formatDateTime(at)}</span>
      {by ? <span className="block text-xs font-normal text-ink-muted">{by}</span> : null}
    </span>
  );
}
