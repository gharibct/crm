"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { ChoiceChips } from "@/components/forms/choice-chips";
import { ClassificationValueCombo } from "@/components/forms/classification-value-combo";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { FlowSelect } from "@/components/sales/flow-select";
import { StagePicker } from "@/components/sales/stage-picker";
import { ApiError } from "@/lib/api/client";
import { defaultFlowId, flowName, flowOf, requiredFields, stageById, stagesOf, todayIso, useConfig } from "@/lib/api/config";
import { DISPOSITIONS, useConvertLead, useDisqualifyLead, useLeadTransition, type Disposition, type Lead } from "@/lib/api/leads";
import { LINE_ITEM_TYPES, type LineItemType } from "@/lib/api/opportunities";
import { byCode, useSalesStructure } from "@/lib/api/sales-structure";
import { usePageBanner } from "@/stores/page-banner";
import { useCan } from "@/stores/session";
import { REPORTING_CURRENCY, atRate, formatRate } from "@/lib/money";

export type LeadAction = "transition" | "convert" | "disqualify";

/** Every lifecycle change of a lead, each in its own dialog (decision 2026-11-27). */
export function LeadDialog({ lead, action, onClose }: { lead: Lead; action: LeadAction | null; onClose: () => void }) {
  return (
    <Dialog open={!!action} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={action === "transition" ? "sm:max-w-5xl" : "sm:max-w-xl"}>
        {action === "transition" ? <StageForm lead={lead} onClose={onClose} /> : null}
        {action === "convert" ? <ConvertForm lead={lead} onClose={onClose} /> : null}
        {action === "disqualify" ? <DisqualifyForm lead={lead} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Footer({ onClose, pending, label }: { onClose: () => void; pending: boolean; label: string }) {
  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
        Cancel
      </Button>
      <Button type="submit" disabled={pending}>
        {pending ? <ButtonSpinner /> : null}
        {label}
      </Button>
    </DialogFooter>
  );
}

const message = (err: Error, fallback: string) => (err instanceof ApiError ? err.message : fallback);

function StageForm({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const mutation = useLeadTransition();
  const [stageId, setStageId] = React.useState("");
  // Its stage flow; picking another switches flow with the move (decision 2026-12-11).
  const currentFlow = flowOf(cfg, "Lead", lead.flow_id);
  const [flowId, setFlowId] = React.useState<string | null>(currentFlow);
  const switching = !!flowId && flowId !== currentFlow;
  const [effective, setEffective] = React.useState(todayIso());
  const [remarks, setRemarks] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const target = stageById(cfg, stageId);
    if (!target) return setError("Choose the stage to move to.");
    mutation.mutate(
      { id: lead.id, sub_stage_id: target.id, ...(switching ? { flow_id: flowId } : {}), effective_date: effective, remarks: remarks.trim() || null },
      {
        onSuccess: () => {
          banner.showSuccess(`${lead.code} moved to ${target.name}.`);
          onClose();
        },
        onError: (err) => setError(message(err, "The stage could not be changed.")),
      },
    );
  };
  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <DialogHeader>
        <DialogTitle>Change stage · {lead.code}</DialogTitle>
        <DialogDescription>Now {lead.sub_stage_name}. Stages may be skipped or moved back; every change is recorded.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
        <div className="col-span-2 empty:hidden">
          <FlowSelect
            cfg={cfg}
            status="Lead"
            id="ls-flow"
            value={flowId}
            keep={currentFlow}
            hint={switching ? `Switches from ${flowName(cfg, currentFlow)}: pick a stage of the new flow.` : "Pick another flow to switch to it."}
            onChange={(f) => {
              setFlowId(f);
              setStageId("");
            }}
          />
        </div>
        <div className="col-span-2">
          <StagePicker
            name="ls-stage"
            stages={stagesOf(cfg, "Lead", { flowId })}
            currentId={switching ? "" : lead.sub_stage_id}
            value={stageId}
            onChange={setStageId}
          />
        </div>
        <Field label="Effective date" htmlFor="ls-date" hint="May be back-dated, not in the future.">
          <Input id="ls-date" type="date" className="h-11" max={todayIso()} value={effective} onChange={(e) => setEffective(e.target.value)} />
        </Field>
        <Field label="Remarks" htmlFor="ls-remarks" className="col-span-2">
          <Textarea id="ls-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
      {error ? <p className="text-sm font-medium text-danger">{error}</p> : null}
      <Footer onClose={onClose} pending={mutation.isPending} label="Save stage change" />
    </form>
  );
}

/** Convert: a new Opportunity pre-filled from the lead; the lead becomes Converted and read-only. The API checks the
 *  opportunity qualification rule (Need + value) and the chosen stage's mandatory fields. */
function ConvertForm({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const cfg = useConfig().data;
  const canOverride = useCan("opportunity.override_probability");
  const router = useRouter();
  const banner = usePageBanner();
  const mutation = useConvertLead();
  // The default opportunity flow, changeable (decision 2026-12-11).
  const [flowId, setFlowId] = React.useState<string | null>(defaultFlowId(cfg, "Opportunity"));
  const stages = stagesOf(cfg, "Opportunity", { openOnly: true, flowId });
  const [stageId, setStageId] = React.useState(stages[0]?.id ?? "");
  const [name, setName] = React.useState(lead.name);
  const structure = useSalesStructure().data;
  const sbuCls = byCode(structure, "SBU");
  // The first opportunity line (a lead has no line items): its SBU defaults to the lead's, its value to the lead's.
  const [sbuId, setSbuId] = React.useState(sbuCls ? lead.classifications[sbuCls.id] ?? "" : "");
  const [itemType, setItemType] = React.useState<LineItemType>("Services");
  const [soldId, setSoldId] = React.useState<string | null>(null);
  const [value, setValue] = React.useState(String(lead.provisional_value ?? ""));
  // The opportunity keeps the lead's rate; its USD is the lead's while the value is the lead's own.
  const [usdTyped, setUsdTyped] = React.useState<string | null>(null);
  const foreign = lead.currency !== REPORTING_CURRENCY;
  const usdDefault = value === "" ? "" : String(Number(value) === lead.indicative_value ? lead.indicative_value_usd : atRate(Number(value), lead.exchange_rate));
  const [closeDate, setCloseDate] = React.useState("");
  const [probability, setProbability] = React.useState("");
  const [justification, setJustification] = React.useState("");
  const [remarks, setRemarks] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const target = stageById(cfg, stageId);
  const required = stageId ? requiredFields(cfg, stageId, flowId) : new Set<string>();
  const needMissing = !(lead.bant_need ?? "").trim();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return setError("Select the opportunity stage.");
    if (!name.trim()) return setError("Give the opportunity a name.");
    if (!soldId) return setError(itemType === "Services" ? "Select the Service Offering being sold." : "Select the Product being sold.");
    if (required.has("expected_close_date") && !closeDate) return setError(`An expected close date is mandatory at ${target.name}.`);
    const prob = probability === "" ? null : Number(probability);
    if (prob !== null && prob !== target.probability && !justification.trim()) return setError("Justify the probability override.");
    mutation.mutate(
      {
        id: lead.id,
        sub_stage_id: target.id,
        flow_id: flowId,
        name: name.trim(),
        first_line: {
          sbu_value_id: sbuId || null,
          item_type: itemType,
          offering_value_id: itemType === "Services" ? soldId : null,
          product_value_id: itemType === "Product" ? soldId : null,
          line_value: value === "" ? null : Number(value),
          ...(foreign && usdTyped?.trim() ? { line_value_usd: Number(usdTyped) } : {}),
        },
        expected_close_date: closeDate,
        probability: prob,
        probability_justification: justification.trim() || null,
        remarks: remarks.trim() || null,
      },
      {
        onSuccess: (converted) => {
          banner.showSuccess(`${lead.code} converted to ${converted.converted_opportunity_code}.`);
          onClose();
          if (converted.converted_opportunity_id) router.push(`/opportunities/${converted.converted_opportunity_id}`);
        },
        onError: (err) => setError(message(err, "The lead could not be converted.")),
      },
    );
  };

  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <DialogHeader>
        <DialogTitle>Convert {lead.code} to an opportunity</DialogTitle>
        <DialogDescription>
          The new opportunity takes the account, owner, team, classifications, contacts and BANT from this lead, and starts with one line for
          what is being sold (add more lines on the opportunity). The lead becomes Converted and read-only.
        </DialogDescription>
      </DialogHeader>
      {needMissing ? (
        <p className="rounded-card border border-warning-border bg-warning-wash px-3 py-2 text-sm text-warning">
          An opportunity needs a specific business requirement: record the Need (BANT) on the lead first.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-4 [&>*]:min-w-0">
        <Field label="Opportunity name" htmlFor="cv-name" required className="col-span-2">
          <Input id="cv-name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="col-span-2 empty:hidden">
          <FlowSelect
            cfg={cfg}
            status="Opportunity"
            id="cv-flow"
            label="Opportunity stage flow"
            value={flowId}
            onChange={(f) => {
              setFlowId(f);
              setStageId(stagesOf(cfg, "Opportunity", { openOnly: true, flowId: f })[0]?.id ?? "");
            }}
          />
        </div>
        <Field label="Opportunity stage" htmlFor="cv-stage" required>
          <NativeSelect id="cv-stage" value={stageId} onChange={(e) => setStageId(e.target.value)}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.probability}%{s.funnel_code ? ` · ${s.funnel_code}` : ""})
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Expected close date" htmlFor="cv-close" required={required.has("expected_close_date")}>
          <Input id="cv-close" type="date" className="h-11" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
        </Field>
        <div className="col-span-2 rounded-tile border border-line bg-surface/60 p-3">
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-ink">What is being sold</span>
            <ChoiceChips
              ariaLabel="Line type"
              options={LINE_ITEM_TYPES.map((t) => ({ value: t, label: t }))}
              value={itemType}
              onChange={(t) => {
                if (t && t !== itemType) {
                  setItemType(t);
                  setSoldId(null);
                }
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={itemType === "Services" ? "Service Offering" : "Product"} htmlFor="cv-sold" required className="col-span-2">
              <ClassificationValueCombo id="cv-sold" code={itemType === "Services" ? "OFFERING" : "PRODUCT"} value={soldId} onChange={setSoldId} />
            </Field>
            <Field label="SBU" htmlFor="cv-sbu" required hint="Defaults to the lead's SBU.">
              <NativeSelect id="cv-sbu" value={sbuId} onChange={(e) => setSbuId(e.target.value)}>
                <option value="">Select…</option>
                {(sbuCls?.values ?? []).filter((v) => v.is_active || v.id === sbuId).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={`Value (${lead.currency})`} htmlFor="cv-value" required hint="The opportunity's estimated value until more lines are added.">
              <Input
                id="cv-value"
                type="number"
                min={0}
                className="h-11"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setUsdTyped(null);
                }}
              />
            </Field>
            {foreign ? (
              <Field label={`Value (${REPORTING_CURRENCY})`} htmlFor="cv-usd" hint={`At ${formatRate(lead.currency, lead.exchange_rate)}; you can change it.`}>
                <Input id="cv-usd" type="number" min={0} className="h-11" value={usdTyped ?? usdDefault} onChange={(e) => setUsdTyped(e.target.value)} />
              </Field>
            ) : null}
          </div>
        </div>
        {target ? (
          <Field label="Probability (%)" htmlFor="cv-prob" hint={`Default ${target.probability}%`}>
            <Input id="cv-prob" type="number" min={0} max={100} className="h-11" disabled={!canOverride} placeholder={String(target.probability)} value={probability} onChange={(e) => setProbability(e.target.value)} />
          </Field>
        ) : null}
        {probability !== "" && target && Number(probability) !== target.probability ? (
          <Field label="Override justification" htmlFor="cv-just" required className="col-span-2">
            <Input id="cv-just" className="h-11" value={justification} onChange={(e) => setJustification(e.target.value)} />
          </Field>
        ) : null}
        <Field label="Remarks" htmlFor="cv-remarks" className="col-span-2" hint="Recorded on the opportunity's first stage history row.">
          <Textarea id="cv-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
      {error ? <p className="text-sm font-medium text-danger">{error}</p> : null}
      <Footer onClose={onClose} pending={mutation.isPending} label="Convert to opportunity" />
    </form>
  );
}

function DisqualifyForm({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const banner = usePageBanner();
  const mutation = useDisqualifyLead();
  const [disposition, setDisposition] = React.useState<Disposition>("Unqualified");
  const [remarks, setRemarks] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!remarks.trim()) return setError("Say why the lead is disqualified.");
    mutation.mutate(
      { id: lead.id, disposition, remarks: remarks.trim() },
      {
        onSuccess: () => {
          banner.showSuccess(`${lead.code} disqualified (${disposition}).`);
          onClose();
        },
        onError: (err) => setError(message(err, "The lead could not be disqualified.")),
      },
    );
  };
  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <DialogHeader>
        <DialogTitle>Disqualify {lead.code}</DialogTitle>
        <DialogDescription>The lead keeps its history and becomes read-only. This can&apos;t be undone.</DialogDescription>
      </DialogHeader>
      <Field label="Outcome" htmlFor="dq-outcome">
        <NativeSelect id="dq-outcome" value={disposition} onChange={(e) => setDisposition(e.target.value as Disposition)}>
          {DISPOSITIONS.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Remarks" htmlFor="dq-remarks" required>
        <Textarea id="dq-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
      {error ? <p className="text-sm font-medium text-danger">{error}</p> : null}
      <Footer onClose={onClose} pending={mutation.isPending} label="Disqualify" />
    </form>
  );
}
