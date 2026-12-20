"use client";

import * as React from "react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { FlowSelect } from "@/components/sales/flow-select";
import { StagePicker } from "@/components/sales/stage-picker";
import { ClosedWonLines, dispositionPayload, emptyDispositions } from "@/components/opportunities/closed-won-lines";
import { ClosedWonPo, poContractErrors, type PoContractErrors } from "@/components/opportunities/closed-won-po";
import { ApiError } from "@/lib/api/client";
import { flowName, flowOf, lookupsOf, requiredFields, stageById, stagesOf, todayIso, useConfig } from "@/lib/api/config";
import {
  useHold,
  useLineItems,
  useResume,
  useRevenueImpact,
  useSplit,
  useTransition,
  type Opportunity,
  type RevenueAdjust,
  type RevenueImpact,
  type TransitionPayload,
} from "@/lib/api/opportunities";
import { RevenueImpactPanel, useImpactConfirm } from "@/components/opportunities/revenue-impact";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { useCan } from "@/stores/session";

export type LifecycleAction = "transition" | "hold" | "resume" | "split";

/** One entry point for every lifecycle change of an opportunity, each in its own dialog. */
export function LifecycleDialog({
  si,
  action,
  presetStage,
  onMoved,
  onClose,
  onSplit,
}: {
  si: Opportunity;
  action: LifecycleAction | null;
  presetStage?: string;
  onMoved?: (stageId: string) => void;
  onClose: () => void;
  onSplit?: (created: Opportunity) => void;
}) {
  return (
    <Dialog open={!!action} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={action === "transition" ? "sm:max-w-5xl" : "sm:max-w-xl"}>
        {action === "transition" ? <TransitionForm si={si} presetStage={presetStage} onMoved={onMoved} onClose={onClose} /> : null}
        {action === "hold" ? <HoldForm si={si} onClose={onClose} /> : null}
        {action === "resume" ? <ResumeForm si={si} onClose={onClose} /> : null}
        {action === "split" ? <SplitForm si={si} onClose={onClose} onSplit={onSplit} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function useSubmit() {
  const banner = usePageBanner();
  return (message: string, onClose: () => void, extra?: (result: Opportunity) => string) => ({
    onSuccess: (result?: unknown) => {
      banner.showSuccess(message + (extra && result ? extra(result as Opportunity) : ""));
      onClose();
    },
    onError: (err: Error) => banner.showError(err instanceof ApiError ? err.message : "The change could not be saved."),
  });
}

function Footer({ onClose, pending, label, incomplete = false }: { onClose: () => void; pending: boolean; label: string; incomplete?: boolean }) {
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
        Cancel
      </Button>
      <Button type="submit" disabled={pending || incomplete}>
        {pending ? <ButtonSpinner /> : null}
        {label}
      </Button>
    </DialogFooter>
  );
}

function TransitionForm({ si, presetStage, onMoved, onClose }: { si: Opportunity; presetStage?: string; onMoved?: (stageId: string) => void; onClose: () => void }) {
  const cfg = useConfig().data;
  const canOverride = useCan("opportunity.override_probability");
  const mutation = useTransition();
  const revenueImpact = useRevenueImpact();
  const callbacks = useSubmit();
  const banner = usePageBanner();
  // Step 2: the revenue the new expected close date moves, waiting for Apply (decision 2026-12-17).
  const [impact, setImpact] = React.useState<{ found: RevenueImpact; body: TransitionPayload } | null>(null);
  const preset = stageById(cfg, presetStage);
  const [stageId, setStageId] = React.useState(preset?.id ?? "");
  // Its stage flow; picking another switches flow with the move (decision 2026-12-11).
  const currentFlow = flowOf(cfg, "Opportunity", si.flow_id);
  const [flowId, setFlowId] = React.useState<string | null>(currentFlow);
  const switching = !!flowId && flowId !== currentFlow;
  const [effective, setEffective] = React.useState(todayIso());
  const [remarks, setRemarks] = React.useState("");
  const [closeDate, setCloseDate] = React.useState(si.expected_close_date ?? "");
  const [changeReason, setChangeReason] = React.useState("");
  const [lossReason, setLossReason] = React.useState("");
  const [closure, setClosure] = React.useState("");
  const [probability, setProbability] = React.useState("");
  const [justification, setJustification] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [dispositions, setDispositions] = React.useState(() => emptyDispositions(si));
  const [po, setPo] = React.useState({ number: "", attachmentId: "" });
  const [poErrors, setPoErrors] = React.useState<PoContractErrors>({});
  const lineItems = useLineItems(si.id).data;
  const activeLines = (lineItems ?? []).filter((l) => l.status !== "Dropped");

  const target = stageById(cfg, stageId);
  // Closed Won with several lines: say what happened to each (Won / Dropped / still in hunt).
  const settleLines = target?.stage_type === "won" && activeLines.length > 1;
  // Moving to an earlier stage is allowed (no justification needed); the history marks it. An opportunity never goes
  // back to a lead (decision 2026-11-27).
  const backward = !switching && !!target && target.sort_order < (stageById(cfg, si.sub_stage_id)?.sort_order ?? 0);
  const required = stageId ? requiredFields(cfg, stageId, flowId) : new Set<string>();
  const closing = target && target.stage_type !== "open";
  const all = stagesOf(cfg, "Opportunity", { flowId });
  const won = target?.stage_type === "won";
  // A new expected close date is recorded in the Timeline with its reason (decision 2026-12-18).
  const closeChanged = !closing && !!closeDate && closeDate !== si.expected_close_date;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return setError("Choose the stage to move to.");
    if (target.stage_type === "lost" && !lossReason) return setError("A Loss Reason is mandatory for Closed Lost.");
    if (won) {
      // PO / Contract Number and file are mandatory on Closed Won (decision 2026-12-03): mark each missing one.
      const missing = poContractErrors(po);
      setPoErrors(missing);
      if (missing.number || missing.attachment) {
        document.getElementById(missing.number ? "tr-po-number" : "tr-po-file")?.focus();
        return setError("PO / Contract Number and PO / Contract Attachment are mandatory for Closed Won.");
      }
    }
    if (required.has("expected_close_date") && !closing && !closeDate) return setError(`An expected close date is mandatory at ${target.name}.`);
    if (closeChanged && !changeReason.trim()) {
      document.getElementById("tr-close-reason")?.focus();
      return setError("Give the reason for changing the expected close date.");
    }
    const prob = probability === "" ? null : Number(probability);
    if (prob !== null && prob !== target.probability && !justification.trim()) return setError("Justify the probability override.");
    const settled = settleLines ? dispositionPayload(activeLines, dispositions) : null;
    if (settled && "error" in settled) return setError(settled.error);
    const body: TransitionPayload = {
      ...(settled ? { line_dispositions: settled.line_dispositions, carry_over: settled.carry_over } : {}),
      sub_stage_id: target.id,
      ...(switching ? { flow_id: flowId } : {}),
      effective_date: effective,
      remarks: remarks.trim() || null,
      expected_close_date: closeDate || null,
      loss_reason_id: lossReason || null,
      closure_remarks: closure.trim() || null,
      ...(won ? { po_number: po.number.trim(), po_attachment_id: po.attachmentId } : {}),
      probability: closing ? null : prob,
      probability_justification: justification.trim() || null,
      ...(closeChanged ? { change_reason: changeReason.trim() } : {}),
    };
    // A new expected close date moves the projected revenue: show it as a second step first (decision 2026-12-17).
    if (!closing && closeDate && closeDate !== si.expected_close_date) previewRevenue(body);
    else send(body);
  };

  const send = (body: TransitionPayload, revenue?: { rows: RevenueAdjust[]; stamp: string }) => {
    const target = stageById(cfg, body.sub_stage_id)!;
    const done = callbacks(
      target.stage_type === "won" ? `${si.code} Closed Won — a Draft customer order was created.` : `${si.code} moved to ${target.name}.`,
      () => {
        onMoved?.(target.id);
        onClose();
      },
      (created) => (created.carried_over ? ` Lines still in hunt moved to ${created.carried_over.code}.` : "")
    );
    mutation.mutate(
      { id: si.id, ...body, ...(revenue ? { revenue_rows: revenue.rows, revenue_stamp: revenue.stamp } : {}) },
      {
        onSuccess: done.onSuccess,
        onError: (err) => {
          if (err instanceof ApiError && err.code === "REVENUE_CHANGED") {
            banner.showWarning(err.message);
            previewRevenue(body); // someone changed the revenue meanwhile: show the proposal again
            return;
          }
          setImpact(null);
          done.onError(err);
        },
      }
    );
  };
  const previewRevenue = (body: TransitionPayload) =>
    revenueImpact.mutate(
      { id: si.id, expected_close_date: body.expected_close_date },
      {
        onSuccess: (found) => (found.rows.length ? setImpact({ found, body }) : send(body)),
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not check the revenue schedule."),
      }
    );

  if (impact) {
    return (
      <TransitionImpactStep
        key={impact.found.stamp}
        si={si}
        impact={impact.found}
        targetName={target?.name ?? ""}
        pending={mutation.isPending || revenueImpact.isPending}
        onBack={() => setImpact(null)}
        onApply={(rows) => send(impact.body, { rows, stamp: impact.found.stamp })}
      />
    );
  }

  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <DialogHeader>
        <DialogTitle>Change stage · {si.code}</DialogTitle>
        <DialogDescription>
          Now {si.sub_stage_name}. Stages may be skipped; every change is recorded in the history.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
        <div className="col-span-2 empty:hidden">
          <FlowSelect
            cfg={cfg}
            status="Opportunity"
            id="tr-flow"
            value={flowId}
            keep={currentFlow}
            hint={switching ? `Switches from ${flowName(cfg, currentFlow)}: pick a stage of the new flow.` : "Pick another flow to switch to it."}
            onChange={(f) => {
              setFlowId(f);
              setStageId("");
              setError(null);
            }}
          />
        </div>
        <div className="col-span-2">
          <StagePicker
            name="tr-stage"
            stages={all.filter((s) => s.stage_type === "open")}
            closing={switching ? [] : all.filter((s) => s.stage_type !== "open")}
            currentId={switching ? "" : si.sub_stage_id}
            value={stageId}
            onChange={(id) => {
              setStageId(id);
              setError(null);
            }}
            showProbability
          />
        </div>
        <div className="col-span-2 grid grid-cols-3 gap-4 [&>*]:min-w-0">
          <Field label={closing ? "Actual close date" : "Effective date"} htmlFor="tr-date" hint="May be back-dated, not in the future.">
            <Input id="tr-date" type="date" className="h-11" max={todayIso()} value={effective} onChange={(e) => setEffective(e.target.value)} />
          </Field>
          {!closing ? (
            <Field label="Expected close date" htmlFor="tr-close" required={required.has("expected_close_date")}>
              <Input id="tr-close" type="date" className="h-11" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
            </Field>
          ) : null}
          {!closing && target ? (
            <Field label="Probability (%)" htmlFor="tr-prob" hint={`Default ${target.probability}%`}>
              <Input id="tr-prob" type="number" min={0} max={100} className="h-11" disabled={!canOverride} placeholder={String(target.probability)} value={probability} onChange={(e) => setProbability(e.target.value)} />
            </Field>
          ) : null}
        </div>
        {probability !== "" && target && Number(probability) !== target.probability ? (
          <Field label="Override justification" htmlFor="tr-just" required>
            <Input id="tr-just" className="h-11" value={justification} onChange={(e) => setJustification(e.target.value)} />
          </Field>
        ) : null}
        {target?.stage_type === "lost" ? (
          <Field label="Loss Reason" htmlFor="tr-loss" required>
            <NativeSelect id="tr-loss" value={lossReason} onChange={(e) => setLossReason(e.target.value)}>
              <option value="">Select…</option>
              {lookupsOf(cfg, "LOSS_REASON").map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}
        {closeChanged ? (
          <Field label="Reason for the new expected close date" htmlFor="tr-close-reason" required className="col-span-2" hint="Recorded in the Timeline with today's date and your name.">
            <Textarea id="tr-close-reason" maxLength={500} value={changeReason} onChange={(e) => setChangeReason(e.target.value)} />
          </Field>
        ) : null}
        {won ? (
          <ClosedWonPo
            opportunityId={si.id}
            value={po}
            onChange={(next) => {
              setPo(next);
              setPoErrors({});
            }}
            errors={poErrors}
          />
        ) : null}
        {settleLines && lineItems ? <ClosedWonLines si={si} lines={activeLines} state={dispositions} onChange={setDispositions} /> : null}
        {closing ? (
          <Field label="Closure remarks" htmlFor="tr-closure" className="col-span-2">
            <Textarea id="tr-closure" value={closure} onChange={(e) => setClosure(e.target.value)} />
          </Field>
        ) : null}
        <Field label="Remarks" htmlFor="tr-remarks" hint={backward ? "Moving back to an earlier stage: say why." : undefined} className="col-span-2">
          <Textarea id="tr-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
      {closing ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          Closed Won and Closed Lost are final: the opportunity cannot be reopened.
          {target?.stage_type === "won"
            ? settleLines
              ? " A Draft customer order will be created for the Won lines."
              : ` Booking value ${formatMoney(si.estimated_value, si.currency)}${si.currency === REPORTING_CURRENCY ? "" : ` (${formatMoney(si.estimated_value_usd)})`}; a Draft customer order will be created.`
            : ""}
        </p>
      ) : null}
      {error ? <p className="text-sm font-medium text-red-600">{error}</p> : null}
      <Footer onClose={onClose} pending={mutation.isPending || revenueImpact.isPending} label="Save stage change" />
    </form>
  );
}

/** Step 2 of Change stage when the new expected close date moves revenue: Back keeps what was entered in step 1;
 *  Apply saves the stage change and the revenue together. */
function TransitionImpactStep({ si, impact, targetName, pending, onBack, onApply }: {
  si: Opportunity; impact: RevenueImpact; targetName: string; pending: boolean; onBack: () => void; onApply: (rows: RevenueAdjust[]) => void;
}) {
  const confirm = useImpactConfirm(impact);
  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const rows = confirm.apply();
        if (rows) onApply(rows);
      }}
    >
      <DialogHeader>
        <DialogTitle>Change stage · {si.code} · Revenue impact</DialogTitle>
        <DialogDescription>
          Moving to {targetName} with a new expected close date moves the revenue schedule. Apply saves both together.
        </DialogDescription>
      </DialogHeader>
      <div className="max-h-[60vh] overflow-y-auto">
        <RevenueImpactPanel impact={impact} edits={confirm.edits} onChange={confirm.setEdits} currency={si.currency} showErrors={confirm.showErrors} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack} disabled={pending}>
          Back
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          Apply
        </Button>
      </DialogFooter>
    </form>
  );
}

function HoldForm({ si, onClose }: { si: Opportunity; onClose: () => void }) {
  const cfg = useConfig().data;
  const mutation = useHold();
  const callbacks = useSubmit();
  const [reason, setReason] = React.useState("");
  const [remarks, setRemarks] = React.useState("");
  const [resume, setResume] = React.useState("");
  const valid = reason && remarks.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) mutation.mutate({ id: si.id, reason_id: reason, remarks: remarks.trim(), resume_date: resume || null }, callbacks(`${si.code} put on hold.`, onClose));
      }}
      className="space-y-4"
    >
      <DialogHeader>
        <DialogTitle>Put {si.code} on hold</DialogTitle>
        <DialogDescription>On-hold opportunities are treated like a loss you can undo: they leave open counts, the pipeline, the forecast and the account status until resumed.</DialogDescription>
      </DialogHeader>
      <Field label="Hold reason" htmlFor="hold-reason" required>
        <NativeSelect id="hold-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">Select…</option>
          {lookupsOf(cfg, "HOLD_REASON").map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Expected resumption date" htmlFor="hold-resume">
        <Input id="hold-resume" type="date" className="h-11" value={resume} onChange={(e) => setResume(e.target.value)} />
      </Field>
      <Field label="Remarks" htmlFor="hold-remarks" required>
        <Textarea id="hold-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
      <Footer onClose={onClose} pending={mutation.isPending} incomplete={!valid} label="Put on hold" />
    </form>
  );
}

function ResumeForm({ si, onClose }: { si: Opportunity; onClose: () => void }) {
  const mutation = useResume();
  const callbacks = useSubmit();
  const [remarks, setRemarks] = React.useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (remarks.trim()) mutation.mutate({ id: si.id, remarks: remarks.trim() }, callbacks(`${si.code} resumed.`, onClose)); }} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Resume {si.code}</DialogTitle>
        <DialogDescription>On hold: {si.hold_reason}. {si.hold_remarks}</DialogDescription>
      </DialogHeader>
      <Field label="Remarks" htmlFor="resume-remarks" required>
        <Textarea id="resume-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
      <Footer onClose={onClose} pending={mutation.isPending} incomplete={!remarks.trim()} label="Resume" />
    </form>
  );
}

function SplitForm({ si, onClose, onSplit }: { si: Opportunity; onClose: () => void; onSplit?: (created: Opportunity) => void }) {
  const lines = useLineItems(si.id);
  const mutation = useSplit();
  const banner = usePageBanner();
  const [name, setName] = React.useState(`${si.name} (part 2)`);
  const [move, setMove] = React.useState<string[]>([]);
  const [remarks, setRemarks] = React.useState("");
  // Both opportunities need a line (what is sold): at least one moves, at least one stays.
  const lineCount = lines.data?.length ?? 0;
  const valid = name.trim() && remarks.trim() && move.length > 0 && move.length < lineCount;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        mutation.mutate(
          { id: si.id, name: name.trim(), move_line_item_ids: move, remarks: remarks.trim() },
          {
            onSuccess: (created) => {
              banner.showSuccess(`${created.code} split from ${si.code}.`);
              onClose();
              onSplit?.(created);
            },
            onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not split the opportunity."),
          }
        );
      }}
      className="space-y-4"
    >
      <DialogHeader>
        <DialogTitle>Split / duplicate {si.code}</DialogTitle>
        <DialogDescription>
          Creates an independent opportunity with the same account, stage, classifications, contacts and contributors. Both keep the history up to now; later changes are separate.
        </DialogDescription>
      </DialogHeader>
      <Field label="New opportunity name" htmlFor="split-name" required>
        <Input id="split-name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field
        label="Line items that move to the new opportunity"
        required
        hint={lineCount < 2 ? "Splitting needs at least two lines: add the part to split off as its own line first." : "Tick at least one; at least one must stay. Moved lines take their revenue rows and sale items along."}
      >
        <MultiSelectChecklist
          options={(lines.data ?? []).map((l) => ({
            value: l.id,
            label: `#${l.line_number} ${l.item_type === "Product" ? l.product : l.offering} · ${l.sbu} · ${formatMoney(l.line_value, si.currency)}`,
          }))}
          value={move}
          onChange={setMove}
          emptyLabel="This opportunity has no line items."
        />
      </Field>
      <Field label="Reason" htmlFor="split-remarks" required>
        <Textarea id="split-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
      <Footer onClose={onClose} pending={mutation.isPending} incomplete={!valid} label="Create split" />
    </form>
  );
}
