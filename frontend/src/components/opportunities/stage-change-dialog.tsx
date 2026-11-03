"use client";

import * as React from "react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { StageBadge } from "@/components/shared/page-shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, stageById, todayIso, useConfig } from "@/lib/api/config";
import { useChangeStage, type Opportunity } from "@/lib/api/opportunities";
import { usePageBanner } from "@/stores/page-banner";

/** Every stage transition (board drop, detail actions) goes through here so the
 *  rules and history are applied the same way. The server re-validates. */
export function StageChangeDialog({
  opp,
  toStageId,
  onClose,
}: {
  opp: Opportunity | null;
  toStageId?: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!opp} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-w-xl">{opp ? <StageChangeForm opp={opp} toStageId={toStageId} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function StageChangeForm({ opp, toStageId, onClose }: { opp: Opportunity; toStageId?: string; onClose: () => void }) {
  const config = useConfig();
  const cfg = config.data;
  const change = useChangeStage();
  const banner = usePageBanner();
  const [stageId, setStageId] = React.useState(toStageId ?? "");
  const [effective, setEffective] = React.useState(todayIso());
  const [lossReason, setLossReason] = React.useState("");
  const [lossNotes, setLossNotes] = React.useState("");
  const [note, setNote] = React.useState("");
  const [closeDate, setCloseDate] = React.useState(opp.expected_close_date ?? "");
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const target = stageById(cfg, stageId);
  const requiredFrom = stageById(cfg, cfg?.settings.close_date_required_from_stage_id);
  const needsCloseDate =
    !!target && target.stage_type === "open" && !!requiredFrom && target.sort_order >= requiredFrom.sort_order && !opp.expected_close_date;

  const save = () => {
    const e: Record<string, string> = {};
    if (!target) e.stage = "Select the new stage.";
    if (!effective) e.effective = "Effective date is required.";
    else if (effective > todayIso()) e.effective = "Cannot be in the future.";
    if (target?.stage_type === "lost" && !lossReason) e.lossReason = "A loss reason is mandatory for Closed Lost.";
    if (needsCloseDate && !closeDate) e.closeDate = `Mandatory from ${requiredFrom?.name} onwards.`;
    setErrors(e);
    if (Object.keys(e).length || !target) return;
    change.mutate(
      {
        id: opp.id,
        stage_id: target.id,
        effective_date: effective,
        loss_reason_id: target.stage_type === "lost" ? lossReason : null,
        loss_notes: target.stage_type === "lost" ? lossNotes || null : null,
        note: note || null,
        expected_close_date: needsCloseDate ? closeDate : null,
      },
      {
        onSuccess: () => {
          banner.showSuccess(`${opp.code} moved to ${target.name}.`);
          onClose();
        },
        // Server-side rule failures (e.g. back-dated before the previous change) show inline too.
        onError: (err) => {
          const message = err instanceof ApiError ? err.message : "Could not change the stage.";
          setErrors({ form: message });
          banner.showError(message);
        },
      }
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Change stage – {opp.code}</DialogTitle>
        <DialogDescription className="flex items-center gap-2">
          {opp.name} · current <StageBadge name={opp.stage_name} color={opp.stage_color} />
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4 py-2">
        {errors.form ? <p className="rounded-md border border-red-200 bg-red-50 p-2.5 text-sm text-red-700">{errors.form}</p> : null}
        <div className="grid grid-cols-2 gap-4">
          <Field label="New stage" htmlFor="sc-stage" required error={errors.stage}>
            <NativeSelect id="sc-stage" value={stageId} onChange={(e) => setStageId(e.target.value)}>
              <option value="">Select stage…</option>
              {(cfg?.stages ?? [])
                .filter((s) => s.is_active && s.id !== opp.stage_id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.probability}%)
                  </option>
                ))}
            </NativeSelect>
          </Field>
          <Field label="Business-effective date" htmlFor="sc-date" required error={errors.effective} hint="Back-dating allowed, not before the previous change.">
            <Input id="sc-date" type="date" className="h-11" value={effective} max={todayIso()} onChange={(e) => setEffective(e.target.value)} />
          </Field>
        </div>
        {target && target.stage_type !== "lost" ? (
          <p className="text-xs text-slate-500">
            Win probability will reset to the stage default of <b>{target.probability}%</b>.
            {target.stage_type === "won" ? " The effective date becomes the booking date." : ""}
          </p>
        ) : null}
        {needsCloseDate ? (
          <Field label="Expected close date" htmlFor="sc-close" required error={errors.closeDate}>
            <Input id="sc-close" type="date" className="h-11" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
          </Field>
        ) : null}
        {target?.stage_type === "lost" ? (
          <>
            <Field label="Loss reason" htmlFor="sc-loss" required error={errors.lossReason}>
              <NativeSelect id="sc-loss" value={lossReason} onChange={(e) => setLossReason(e.target.value)}>
                <option value="">Select reason…</option>
                {lookupsOf(cfg, "LOSS_REASON").map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Loss details" htmlFor="sc-loss-notes">
              <Textarea id="sc-loss-notes" value={lossNotes} onChange={(e) => setLossNotes(e.target.value)} />
            </Field>
          </>
        ) : null}
        <Field label="Note" htmlFor="sc-note">
          <Textarea id="sc-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional comment recorded in stage history" />
        </Field>
        {target && target.stage_type !== "open" ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
            Closed opportunities cannot be reopened. Please confirm before saving.
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={change.isPending}>
          Cancel
        </Button>
        <Button variant={target?.stage_type === "lost" ? "destructive" : "default"} onClick={save} disabled={change.isPending}>
          {change.isPending ? <ButtonSpinner /> : null}
          {target?.stage_type === "won" ? "Mark as won" : target?.stage_type === "lost" ? "Mark as lost" : "Update stage"}
        </Button>
      </DialogFooter>
    </>
  );
}
