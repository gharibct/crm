"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, ChevronDown, Lock, Plus, Trash2 } from "lucide-react";

import { AccountCombo } from "@/components/forms/account-combo";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { StageArrowBar, stageArrowsFor } from "@/components/shared/stage-arrow-bar";
import { MainStatusBadge } from "@/components/shared/stage-badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useAccount } from "@/lib/api/accounts";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import {
  MAIN_STATUSES,
  lookupsOf,
  quarterOf,
  requiredFields,
  stageById,
  stagesOf,
  todayIso,
  type ConfigBundle,
  type MainStatus,
} from "@/lib/api/config";
import { useCreateInitiative, useInitiatives, useUpdateInitiative, type Initiative } from "@/lib/api/initiatives";
import { useUsersByIds } from "@/lib/api/users";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { nextStageAfter, stepLabelsFor } from "@/lib/next-steps";
import {
  activeClassifications,
  byCode,
  classificationValueName,
  selectableValues,
  type SalesStructure,
} from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";
import { initialDraft, isOverriding, requirements, toPayload, validateDraft, type Draft, type InitiativePreset } from "./initiative-form-model";
import { EditReviewRail, NewSummaryRail } from "./initiative-form-rail";
import { buildPatch, changedFields, displayValue, type DisplayContext } from "./initiative-form-tracking";

// The full-page Sales Initiative form (decision 2026-11-03, redesign): New
// (/initiatives/new) and Edit (/initiatives/[id]/edit) share it.
// - New: status cards, account defaults (vertical, server-side), duplicate warning,
//   suggested name, required-fields checklist; Create in the sticky action bar.
// - Edit: read-only stage with a Change stage link, locked fields with the reason,
//   changed-field markers with old values, "What you changed", "Ready for <next
//   stage>", an owner-change reason, and an unsaved-changes bar. The API enforces the
//   same locks (services/initiatives.check_edit_locks).

const SELLER_ROLES = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;
const STATUS_HELP: Record<MainStatus, string> = {
  Prospect: "A target account or contact. No confirmed interest yet.",
  Lead: "The client has shown interest. Qualifying need and budget.",
  Opportunity: "A specific requirement we are pursuing with a solution.",
};
// Fields editable while the account is Inactive (LOCKED_EDITABLE_FIELDS in the API).
const INACTIVE_EDITABLE = new Set(["description", "qualification_remarks", "contributors"]);

/** Per-field edit state: changed marker + old value, and why a field is locked. */
export type Tracker = {
  changed: (key: string) => boolean;
  was: (key: string) => string;
  lock: (key: string) => string | null;
};
const NO_TRACKING: Tracker = { changed: () => false, was: () => "", lock: () => null };

export function InitiativePageForm({
  cfg,
  structure,
  si = null,
  preset,
}: {
  cfg: ConfigBundle;
  structure: SalesStructure;
  si?: Initiative | null;
  preset?: InitiativePreset;
}) {
  const editing = !!si;
  const router = useRouter();
  const user = useSession((s) => s.user);
  const role = useRole();
  const banner = usePageBanner();
  const create = useCreateInitiative();
  const update = useUpdateInitiative();

  const firstOpen = (status: MainStatus) => stagesOf(cfg, status, { openOnly: true })[0];
  const original = React.useMemo(() => {
    const s = firstOpen("Prospect");
    return initialDraft(si, preset, user?.id, s?.id ?? "", s?.probability ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the saved record is the baseline for this visit
  }, [si?.id, si?.updated_at]);
  const [d, setD] = React.useState<Draft>(original);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const [nameTouched, setNameTouched] = React.useState(editing || !!preset?.name);
  const [showMore, setShowMore] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [ownerReason, setOwnerReason] = React.useState("");
  const [discarding, setDiscarding] = React.useState(false);

  const classes = activeClassifications(structure);
  const offeringCls = byCode(structure, "OFFERING");
  const verticalCls = byCode(structure, "VERTICAL");
  const stage = stageById(cfg, d.sub_stage_id);
  const atStage = requiredFields(cfg, d.sub_stage_id);
  const canOverride = !!role && cfg.settings.probability_override_roles.includes(role);
  const canAssign = !!role && ASSIGNING_ROLES.includes(role);
  const overriding = isOverriding(cfg, d);
  const hasLineItems = (si?.line_item_count ?? 0) > 0;

  const account = useAccount(d.account_id ?? "");
  const acct = d.account_id ? account.data : undefined;
  const offeringId = offeringCls ? d.classifications[offeringCls.id] ?? "" : "";
  const offeringName = offeringId ? classificationValueName(structure, offeringId) : "";
  const suggested = acct && offeringName ? `${acct.short_name || acct.name} – ${offeringName}` : "";
  const name = nameTouched ? d.name : suggested || d.name;
  const draft: Draft = { ...d, name };
  const rules = { cfg, classes, hasLineItems };

  // --- Edit tracking ----------------------------------------------------------------
  const users = useUsersByIds([original.owner_id, d.owner_id]);
  const display: DisplayContext = {
    cfg,
    structure,
    userName: (id) => (id === si?.owner_id ? si.owner_name : users.data?.find((u) => u.id === id)?.full_name ?? "the new owner"),
    accountName: (id) => (id === si?.account_id ? si.account_name : acct?.name ?? "another account"),
  };
  const changes = editing ? changedFields(original, draft, classes) : [];
  const changedSet = new Set(changes.map((c) => c.key));
  const ownerChanged = changedSet.has("owner_id");
  const lock = (key: string): string | null => {
    if (!si) return null;
    if (si.account_status === "Inactive" && !INACTIVE_EDITABLE.has(key))
      return "The account is Inactive: only description, qualification remarks and contributors can change.";
    if (key === "account_id" && si.main_status === "Opportunity") return "Locked for opportunities · use Split / duplicate to move it.";
    if ((key === "provisional_value" || key === "currency") && hasLineItems) return `Calculated from ${si.line_item_count} line item${si.line_item_count === 1 ? "" : "s"}.`;
    if (key === "owner_id" && !canAssign) return "Only a Sales Manager, Sales Head or Administrator can reassign it.";
    if (key === "probability" && !canOverride) return "Your role can't override the sub-stage default.";
    return null;
  };
  const track: Tracker = editing
    ? { changed: (k) => changedSet.has(k), was: (k) => displayValue(original, k, display), lock }
    : { ...NO_TRACKING, lock: (k) => (k === "probability" && !canOverride ? "Your role can't override the sub-stage default." : k === "owner_id" && !canAssign ? "Only managers assign initiatives to others." : null) };

  // Leaving with unsaved edits asks first (the browser's own prompt).
  const dirty = editing ? changes.length > 0 : false;
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // --- Rules ------------------------------------------------------------------------
  const reqs = requirements(draft, rules);
  const fieldErrors = validateDraft(draft, rules);
  const blockers = [
    ...reqs.filter((r) => !r.met).map((r) => r.label),
    ...(editing && ownerChanged && !ownerReason.trim() ? ["Reason for changing the owner"] : []),
  ];
  const primaryReason = editing
    ? !changes.length
      ? "No changes to save."
      : blockers.length
        ? `Fix first: ${blockers.join(", ")}.`
        : null
    : blockers.length
      ? `Complete ${blockers.length === 1 ? "1 required item" : `${blockers.length} required items`} first: ${blockers.join(", ")}.`
      : null;

  const setStatus = (status: MainStatus) => {
    const s = firstOpen(status);
    set({ main_status: status, sub_stage_id: s?.id ?? "", probability: String(s?.probability ?? 0), probability_justification: "" });
  };
  const setStage = (id: string) => set({ sub_stage_id: id, probability: String(stageById(cfg, id)?.probability ?? 0), probability_justification: "" });
  const setClassification = (clsId: string, valueId: string) => {
    const next = { ...d.classifications, [clsId]: valueId };
    // A changed parent value can invalidate dependent choices (Offering -> Practice).
    for (const dep of classes.filter((x) => x.depends_on_id === clsId)) {
      if (next[dep.id] && !selectableValues(dep, next).some((v) => v.id === next[dep.id])) next[dep.id] = "";
    }
    set({ classifications: next });
  };
  const goTo = (key: string) => {
    if (key === "business_category_id" || (key.startsWith("cls:") && key !== `cls:${offeringCls?.id}`)) setShowMore(true);
    window.setTimeout(() => document.getElementById(fieldId(key))?.focus(), 50);
  };

  const apiError = (err: Error, fallback: string) => {
    // The API is the authority: show what it still finds missing beside the fields.
    if (err instanceof ApiError && err.code === "QUALIFICATION_REQUIRED") {
      const detail = err.detail as { missing?: string[] } | undefined;
      const map: Record<string, string> = { estimated_value: "provisional_value" };
      setErrors((x) => ({ ...x, ...Object.fromEntries((detail?.missing ?? []).map((m) => [map[m] ?? m, "Required."])) }));
    }
    banner.showError(err instanceof ApiError ? err.message : fallback);
  };

  const submit = (addLines = false) => {
    setErrors(fieldErrors);
    if (primaryReason || Object.keys(fieldErrors).length) {
      banner.showError(primaryReason ?? "Please fix the highlighted fields.");
      return;
    }
    if (si) {
      update.mutate(
        { id: si.id, ...buildPatch(draft, changes, cfg, classes, ownerReason) },
        {
          onSuccess: (saved) => {
            banner.showSuccess(`${saved.code} saved: ${changes.length} change${changes.length === 1 ? "" : "s"}.`, { persistThroughNavigation: true });
            router.push(`/initiatives/${saved.id}`);
          },
          onError: (err) => apiError(err, "Could not save the changes."),
        }
      );
      return;
    }
    create.mutate(
      { ...toPayload(draft, cfg, classes), follow_on_of_id: preset?.follow_on_of_id ?? null },
      {
        onSuccess: (saved) => {
          banner.showSuccess(`${saved.code} created.`, { persistThroughNavigation: true });
          router.push(`/initiatives/${saved.id}${addLines ? "?tab=lines" : ""}`);
        },
        onError: (err) => apiError(err, "Could not create the Sales Initiative."),
      }
    );
  };
  const pending = create.isPending || update.isPending;

  const crumbs = si
    ? [{ label: "Sales Initiatives", href: "/initiatives" }, { label: si.code, href: `/initiatives/${si.id}` }, { label: "Edit" }]
    : [{ label: "Sales Initiatives", href: "/initiatives" }, { label: "New" }];

  return (
    <PageShell
      crumbs={crumbs}
      title={si ? `Edit ${draft.name.trim() || si.name}` : "New sales initiative"}
      subtitle={
        si
          ? [si.account_name, si.owner_name, si.sales_team_name].filter(Boolean).join(" · ")
          : "One record from first interest to closure. Start with what you know; you can add the rest as it progresses."
      }
    >
      <form
        aria-label={si ? "Edit sales initiative" : "New sales initiative"}
        onSubmit={(e) => {
          e.preventDefault();
          if (!primaryReason) submit();
        }}
      >
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            {/* 1 Status (New) / Stage, read-only (Edit) */}
            {si ? (
              <StageReadOnly cfg={cfg} si={si} dirty={dirty} />
            ) : (
              <FormSection n={1} title="Where is it today?">
                <fieldset>
                  <legend className="sr-only">Main status</legend>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-2.5">
                    {MAIN_STATUSES.map((s) => {
                      const on = d.main_status === s;
                      return (
                        <label
                          key={s}
                          className={cn(
                            "flex cursor-pointer flex-col gap-1 rounded-[10px] px-3.5 py-3 has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                            on ? "border-2 border-brand bg-brand-wash" : "border border-field-border bg-surface hover:border-field-hover-border"
                          )}
                        >
                          <span className="flex items-center gap-2 font-bold text-ink">
                            <input type="radio" name="main-status" className="size-3.5 accent-brand" checked={on} onChange={() => setStatus(s)} />
                            {s}
                          </span>
                          <span className="text-xs text-ink-muted">{STATUS_HELP[s]}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="mb-1.5 text-[13px] font-semibold text-ink">Sub-stage</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {stagesOf(cfg, d.main_status as MainStatus, { openOnly: true }).map((s) => {
                      const on = d.sub_stage_id === s.id;
                      return (
                        <label
                          key={s.id}
                          className={cn(
                            "inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[13px] has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                            on ? "border-brand bg-brand font-semibold text-white" : "border-field-border bg-surface font-medium text-ink-body"
                          )}
                        >
                          <input type="radio" name="sub-stage" className="sr-only" checked={on} onChange={() => setStage(s.id)} />
                          {s.name}
                          {s.funnel_code ? ` · ${s.funnel_code}` : ""}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </FormSection>
            )}

            {/* 2 Account & ownership */}
            <FormSection n={2} title="Account & ownership">
              <div className="grid gap-4 sm:grid-cols-2">
                <Tracked track={track} k="account_id" label="Account" required error={errors.account_id} hint="Only Approved accounts can be selected.">
                  {track.lock("account_id") ? (
                    <LockedValue>{si?.account_name}</LockedValue>
                  ) : (
                    <AccountCombo
                      id={fieldId("account_id")}
                      value={d.account_id}
                      onChange={(id) => set({ account_id: id })}
                      disabled={!!preset?.follow_on_of_id}
                      initialLabel={si?.account_name ?? preset?.account_name}
                    />
                  )}
                </Tracked>
                <Tracked
                  track={track}
                  k="owner_id"
                  label="Sales owner"
                  required
                  error={errors.owner_id}
                  hint={canAssign ? "Selling is never restricted by team, geography or classification." : undefined}
                >
                  <ResourcePicker
                    id={fieldId("owner_id")}
                    value={d.owner_id}
                    onChange={(id) => set({ owner_id: id, sales_team_id: "" })}
                    roleCodes={SELLER_ROLES}
                    disabled={!!track.lock("owner_id")}
                    initialLabel={d.owner_id === si?.owner_id ? si?.owner_name : d.owner_id === user?.id ? user?.full_name : undefined}
                  />
                </Tracked>
              </div>
              {editing && ownerChanged ? (
                <div className="rounded-[10px] border border-warning-border bg-warning-wash px-3.5 py-3">
                  <Field
                    label="Reason for changing the owner"
                    htmlFor={fieldId("owner_change_reason")}
                    required
                    hint="Booking credit moves to the new owner and their team. The previous owner is notified."
                  >
                    <Input id={fieldId("owner_change_reason")} className="h-11" maxLength={500} value={ownerReason} placeholder="e.g. Account moved to a new territory" onChange={(e) => setOwnerReason(e.target.value)} />
                  </Field>
                </div>
              ) : null}

              {!editing && d.account_id ? <AccountCard accountId={d.account_id} vertical={!!verticalCls} /> : null}
              {!editing && d.account_id ? <DuplicateWarning accountId={d.account_id} offeringClsId={offeringCls?.id} offeringId={offeringId} offeringName={offeringName} /> : null}

              <div className="grid gap-4 sm:grid-cols-2">
                {offeringCls ? (
                  <Tracked
                    track={track}
                    k={`cls:${offeringCls.id}`}
                    label="What are we selling?"
                    required={offeringCls.is_mandatory}
                    error={errors[`cls:${offeringCls.id}`]}
                    hint="Used for the name and the Offering classification."
                  >
                    <NativeSelect id={fieldId(`cls:${offeringCls.id}`)} value={offeringId} disabled={!!track.lock(`cls:${offeringCls.id}`)} onChange={(e) => setClassification(offeringCls.id, e.target.value)}>
                      <option value="">Choose an offering…</option>
                      {selectableValues(offeringCls, d.classifications, original.classifications[offeringCls.id]).map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Tracked>
                ) : null}
                <Tracked
                  track={track}
                  k="name"
                  label="Initiative name"
                  required
                  error={errors.name}
                  hint={editing ? "Format: Account – Offering." : nameTouched ? "Format: Account – Offering." : "Filled in from the account and offering. You can edit it."}
                >
                  <Input
                    id={fieldId("name")}
                    className="h-11"
                    value={name}
                    maxLength={200}
                    disabled={!!track.lock("name")}
                    placeholder={acct ? `${acct.short_name || acct.name} – [offering]` : "Account – Offering"}
                    onChange={(e) => {
                      setNameTouched(true);
                      set({ name: e.target.value });
                    }}
                  />
                </Tracked>
              </div>
              {!editing && nameTouched && suggested && name !== suggested ? (
                <div className="-mt-1.5 flex items-center gap-2 text-[13px]">
                  <span className="text-ink-muted">Suggested:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setNameTouched(false);
                      set({ name: "" });
                    }}
                    className="h-7.5 rounded-full border border-chip-border bg-chip-bg px-2.5 font-semibold text-chip-fg hover:bg-chip-hover-bg"
                  >
                    {suggested}
                  </button>
                </div>
              ) : null}
            </FormSection>

            {/* 3 Value & forecast */}
            <FormSection n={3} title="Value & forecast" note={hasLineItems ? undefined : "A provisional value is fine until line items are added."}>
              <div className="grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
                <Tracked track={track} k="provisional_value" label="Estimated value" required={d.main_status === "Opportunity" && !hasLineItems} error={errors.provisional_value} hint={usdHint(cfg, d)}>
                  {si && hasLineItems ? (
                    <div>
                      <LockedValue>
                        <span className="flex-1">{formatMoney(si.estimated_value, si.currency, false)}</span>
                        {si.currency !== REPORTING_CURRENCY ? <span className="text-xs text-ink-muted">{formatMoney(si.estimated_value_usd)}</span> : null}
                      </LockedValue>
                      <Link href={`/initiatives/${si.id}?tab=lines`} className="mt-1 inline-block text-xs font-semibold text-link hover:underline">
                        Edit line items
                      </Link>
                    </div>
                  ) : (
                    <div className="flex">
                      <label htmlFor="ni-currency" className="sr-only">Currency</label>
                      <NativeSelect id="ni-currency" wrapperClassName="w-24 flex-none" className="rounded-r-none" value={d.currency} disabled={!!track.lock("currency")} onChange={(e) => set({ currency: e.target.value })}>
                        {cfg.currencies.filter((c) => c.is_active || c.code === d.currency).map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.code}
                          </option>
                        ))}
                      </NativeSelect>
                      <Input id={fieldId("provisional_value")} type="number" min={0} className="h-11 rounded-l-none" placeholder="0" value={d.provisional_value} disabled={!!track.lock("provisional_value")} onChange={(e) => set({ provisional_value: e.target.value })} />
                    </div>
                  )}
                </Tracked>
                <Tracked track={track} k="expected_close_date" label="Expected close date" required={atStage.has("expected_close_date")} error={errors.expected_close_date} hint={closeHint(cfg, d)}>
                  <Input id={fieldId("expected_close_date")} type="date" className="h-11" value={d.expected_close_date} disabled={!!track.lock("expected_close_date")} onChange={(e) => set({ expected_close_date: e.target.value })} />
                </Tracked>
                <Tracked
                  track={track}
                  k="probability"
                  label="Probability (%)"
                  error={errors.probability}
                  hint={overriding ? `Changed from the ${stage?.probability ?? 0}% default for ${stage?.name}.` : `Default for ${stage?.name ?? "the sub-stage"}.`}
                >
                  <div className="flex items-center gap-2">
                    <Input id={fieldId("probability")} type="number" min={0} max={100} className="h-11 w-24" value={d.probability} disabled={!!track.lock("probability")} onChange={(e) => set({ probability: e.target.value })} />
                    <span className="text-ink-muted">%</span>
                    {overriding && !track.lock("probability") ? (
                      <button type="button" className="text-xs font-semibold text-link hover:underline" onClick={() => set({ probability: String(stage?.probability ?? 0), probability_justification: "" })}>
                        {editing ? "Use default" : "Reset"}
                      </button>
                    ) : null}
                  </div>
                </Tracked>
              </div>
              {overriding ? (
                <Tracked track={track} k="probability_justification" label="Reason for the probability change" required error={errors.probability_justification}>
                  <Input id={fieldId("probability_justification")} className="h-11" value={d.probability_justification} disabled={!!track.lock("probability")} onChange={(e) => set({ probability_justification: e.target.value })} />
                </Tracked>
              ) : null}
            </FormSection>

            {/* 4 Next step */}
            <FormSection n={4} title="Next step" highlight>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(180px,1fr)]">
                <Tracked track={track} k="next_step" label="What happens next?">
                  <Input id={fieldId("next_step")} className="h-11" value={d.next_step} maxLength={500} disabled={!!track.lock("next_step")} placeholder={stepLabelsFor(stage)[0] ? `e.g. ${stepLabelsFor(stage)[0]}` : undefined} onChange={(e) => set({ next_step: e.target.value })} />
                </Tracked>
                <Tracked track={track} k="next_follow_up_date" label="Follow-up date">
                  <Input id={fieldId("next_follow_up_date")} type="date" className="h-11" value={d.next_follow_up_date} disabled={!!track.lock("next_follow_up_date")} onChange={(e) => set({ next_follow_up_date: e.target.value })} />
                </Tracked>
              </div>
              {stepLabelsFor(stage).length && !track.lock("next_step") ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-brand-dark">
                  <span>Quick picks for {stage?.name}:</span>
                  {stepLabelsFor(stage).map((label) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={d.next_step === label}
                      onClick={() => set({ next_step: label })}
                      className={cn(
                        "h-7 rounded-full border px-2.5 text-xs",
                        d.next_step === label ? "border-brand bg-brand text-white" : "border-brand-border bg-surface text-brand-dark hover:bg-brand-soft"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
            </FormSection>

            {/* 5 Qualification */}
            <FormSection n={5} title="Qualification (BANT)" note="Unknown is fine. Fill it in as you learn more.">
              <Tracked
                track={track}
                k="bant_need"
                label="Need / business requirement"
                required={d.main_status === "Opportunity"}
                error={errors.bant_need}
                hint={d.main_status === "Opportunity" ? "Needed for an Opportunity." : "Optional for now."}
              >
                <Textarea id={fieldId("bant_need")} value={d.bant_need} disabled={!!track.lock("bant_need")} placeholder="What problem does the client want solved?" onChange={(e) => set({ bant_need: e.target.value })} />
              </Tracked>
              <div className="grid gap-4 sm:grid-cols-3">
                {(["bant_budget", "bant_authority", "bant_timeline"] as const).map((k) => (
                  <Tracked key={k} track={track} k={k} label={{ bant_budget: "Budget", bant_authority: "Authority", bant_timeline: "Timeline" }[k]}>
                    <Input id={fieldId(k)} className="h-11" value={d[k]} disabled={!!track.lock(k)} placeholder={k === "bant_authority" ? "e.g. CIO" : undefined} onChange={(e) => set({ [k]: e.target.value } as Partial<Draft>)} />
                  </Tracked>
                ))}
              </div>
              <Tracked track={track} k="qualification_remarks" label="Qualification remarks">
                <Input id={fieldId("qualification_remarks")} className="h-11" value={d.qualification_remarks} onChange={(e) => set({ qualification_remarks: e.target.value })} />
              </Tracked>
            </FormSection>

            {/* 6 Classification, team & notes */}
            <section aria-labelledby="ni-s6" className="rounded-xl border border-line bg-surface">
              <button
                type="button"
                id="ni-s6"
                aria-expanded={showMore}
                aria-controls="ni-s6-body"
                onClick={() => setShowMore((o) => !o)}
                className="flex w-full items-center gap-2.5 px-5 py-4 text-left"
              >
                <StepNumber n={6} />
                <span className="flex-1">
                  <span className="block text-base font-bold text-ink">Classification, team & notes</span>
                  <span className="block text-xs text-ink-muted">
                    {editing
                      ? `${changes.filter((c) => MORE_SECTION_KEYS(c.key, offeringCls?.id)).length || "No"} change${changes.filter((c) => MORE_SECTION_KEYS(c.key, offeringCls?.id)).length === 1 ? "" : "s"} here · lead type and source, business category, team, geography, classifications, contributors, notes`
                      : `${verticalCls ? "Vertical defaults from the account · " : ""}team set automatically when the owner is in one team · lead type and source, business category, classifications, contributors, notes`}
                  </span>
                </span>
                <ChevronDown className={cn("size-5 text-ink-muted transition-transform", showMore && "rotate-180")} aria-hidden />
              </button>
              {showMore ? (
                <div id="ni-s6-body" className="flex flex-col gap-4 px-5 pb-5">
                  <MoreDetails cfg={cfg} structure={structure} d={d} original={original} set={set} errors={errors} atStage={atStage} offeringClsId={offeringCls?.id} setClassification={setClassification} track={track} />
                </div>
              ) : null}
            </section>
          </div>

          {si ? (
            <EditReviewRail
              cfg={cfg}
              si={si}
              original={original}
              draft={draft}
              changes={changes}
              display={display}
              ownerReason={ownerReason}
              nextStage={nextStageAfter(cfg, stageById(cfg, si.sub_stage_id))}
              rules={rules}
            />
          ) : (
            <NewSummaryRail cfg={cfg} d={draft} accountName={acct?.name ?? preset?.account_name ?? ""} reqs={reqs} onGoTo={goTo} />
          )}
        </div>

        <StickyActionBar
          secondary={
            si ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                <span className="inline-flex items-center gap-2 font-semibold text-ink">
                  <span aria-hidden className={cn("size-2.5 rounded-full", blockers.length && changes.length ? "bg-danger" : changes.length ? "bg-warning-strong" : "bg-field-border")} />
                  {changes.length ? `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}` : "No changes"}
                </span>
                <span className="text-xs text-ink-muted">
                  {changes.length && blockers.length ? blockers.join(" · ") : changes.length ? "Review them on the right before saving." : "The last saved version is shown."}
                </span>
              </span>
            ) : (
              <Button asChild variant="outline">
                <Link href="/initiatives">Cancel</Link>
              </Button>
            )
          }
        >
          {si ? (
            <>
              <Button asChild variant="ghost">
                <Link href={`/initiatives/${si.id}`}>Cancel</Link>
              </Button>
              <GatedButton type="button" variant="outline" reason={changes.length ? null : "No changes to discard."} disabled={pending} onClick={() => setDiscarding(true)}>
                Discard changes
              </GatedButton>
              <GatedButton type="submit" reason={primaryReason} disabled={pending}>
                {pending ? <ButtonSpinner /> : null}
                Save changes
              </GatedButton>
            </>
          ) : (
            <>
              <GatedButton type="button" variant="outline" reason={primaryReason} disabled={pending} onClick={() => submit(true)}>
                Create &amp; add line items
              </GatedButton>
              <GatedButton type="submit" reason={primaryReason} disabled={pending}>
                {pending ? <ButtonSpinner /> : null}
                Create initiative
              </GatedButton>
            </>
          )}
        </StickyActionBar>
      </form>

      <ConfirmationDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title="Discard changes?"
        message={`Your ${changes.length} unsaved change${changes.length === 1 ? "" : "s"} will be lost and the saved version shown again.`}
        confirmLabel="Discard"
        onConfirm={() => {
          setD(original);
          setOwnerReason("");
          setErrors({});
          setDiscarding(false);
        }}
      />
    </PageShell>
  );
}

const MORE_SECTION_KEYS = (key: string, offeringClsId?: string) =>
  ["lead_type_id", "lead_source_id", "business_category_id", "sales_team_id", "geography_id", "region_id", "contributors", "description"].includes(key) ||
  (key.startsWith("cls:") && key !== `cls:${offeringClsId}`);

export const fieldId = (key: string) => `ni-${key.replace(":", "-")}`;

function usdHint(cfg: ConfigBundle, d: Draft): string {
  const value = Number(d.provisional_value);
  if (d.currency === REPORTING_CURRENCY) return "Reported in USD.";
  const rate = cfg.currencies.find((c) => c.code === d.currency)?.rate_to_usd;
  if (!rate) return "No USD rate for this currency.";
  return value > 0 ? `≈ ${formatMoney(value * rate)} USD for reporting.` : `Reported in USD at ${rate} per ${d.currency}.`;
}

function closeHint(cfg: ConfigBundle, d: Draft): string {
  if (!d.expected_close_date) return d.main_status === "Opportunity" ? "Needed for the quarterly forecast." : "Optional until it becomes an opportunity.";
  const q = quarterOf(cfg, d.expected_close_date);
  const past = d.expected_close_date < todayIso() ? " · this date has passed" : "";
  return q ? `Forecast in ${q.label}${past}.` : `No financial year is set up for this date${past}.`;
}

/** Field with the edit markers: ● when changed plus the old value; the lock reason
 *  replaces the hint when the field can't be edited. */
function Tracked({
  track,
  k,
  label,
  required,
  error,
  hint,
  children,
}: {
  track: Tracker;
  k: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const changed = track.changed(k);
  const lock = track.lock(k);
  return (
    <div>
      <Field
        label={label}
        htmlFor={fieldId(k)}
        required={required && !lock}
        error={error}
        hint={changed ? undefined : lock ?? hint}
        badge={
          changed ? (
            <span className="text-sm text-warning-strong" title="Changed">
              ●<span className="sr-only"> changed</span>
            </span>
          ) : lock ? (
            <Lock className="size-3.5 text-ink-muted" aria-label="Locked" />
          ) : undefined
        }
      >
        {children}
      </Field>
      {changed ? <p className="mt-1 text-xs font-semibold text-warning">Was {track.was(k)}</p> : null}
    </div>
  );
}

function LockedValue({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-11 items-center gap-2 rounded-lg border border-field-disabled-border bg-field-disabled-bg px-3 text-sm text-ink-body tabular-nums">
      <Lock className="size-3.5 flex-none text-ink-muted" aria-hidden />
      {children}
    </div>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span aria-hidden className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-brand text-xs font-semibold text-white">
      {n}
    </span>
  );
}

function FormSection({ n, title, note, highlight, children }: { n: number; title: string; note?: string; highlight?: boolean; children: React.ReactNode }) {
  const id = `ni-s${n}`;
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-3.5 rounded-xl px-5 py-4.5", highlight ? "border-2 border-next-border bg-next-bg" : "border border-line bg-surface")}>
      <h2 id={id} className="flex flex-wrap items-center gap-2.5 text-base font-bold text-ink">
        <StepNumber n={n} />
        {title}
        {note ? <span className="text-xs font-normal text-ink-muted">· {note}</span> : null}
      </h2>
      {children}
    </section>
  );
}

/** Edit: the stage is shown, not edited; it changes only through Change stage (history). */
function StageReadOnly({ cfg, si, dirty }: { cfg: ConfigBundle; si: Initiative; dirty: boolean }) {
  const arrows = stageArrowsFor(cfg, stageById(cfg, si.sub_stage_id));
  const reason = dirty ? "Save or discard your changes first." : si.on_hold ? "Resume the initiative before changing its stage." : null;
  return (
    <section aria-labelledby="ni-s1" className="flex flex-col gap-3 rounded-xl border border-line bg-surface px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="ni-s1" className="flex items-center gap-2.5 text-base font-bold text-ink">
          <StepNumber n={1} />
          Stage
        </h2>
        {reason ? (
          <GatedButton type="button" variant="outline" reason={reason} className="border-brand text-brand">
            Change stage <ArrowRight className="size-3.5" />
          </GatedButton>
        ) : (
          <Button asChild variant="outline" className="border-brand font-semibold text-brand">
            <Link href={`/initiatives/${si.id}?action=change-stage`}>
              Change stage <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <MainStatusBadge status={si.main_status} className="rounded-md px-2.5 py-1 text-xs font-bold tracking-wide uppercase" />
        <div className="min-w-0 flex-[1_1_480px] overflow-x-auto">
          {arrows.length ? (
            <div style={{ minWidth: arrows.length * 90 }}>
              <StageArrowBar stages={arrows} currentId={si.sub_stage_id} />
            </div>
          ) : (
            <span className="text-sm text-ink-body">{si.sub_stage_name}</span>
          )}
        </div>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-ink-muted">
        <Lock className="size-3.5" aria-hidden />
        Stage changes are logged in Stage history, so they&apos;re made with Change stage rather than here.
      </p>
    </section>
  );
}

function AccountCard({ accountId, vertical }: { accountId: string; vertical: boolean }) {
  const account = useAccount(accountId);
  if (account.isLoading) return <p className="text-sm text-ink-muted">Loading the account…</p>;
  if (account.isError || !account.data) return <QueryErrorState error={account.error} onRetry={() => account.refetch()} />;
  const a = account.data;
  const initials = (a.short_name || a.name).split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const meta = [a.vertical_name, [a.geography_name, a.region_name].filter(Boolean).join(" › "), a.currency, a.lifecycle_status === "Customer" ? "existing customer" : a.lifecycle_status]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[10px] border border-line bg-surface-subtle px-3.5 py-3 text-[13px]">
      <span aria-hidden className="flex size-8.5 items-center justify-center rounded-lg bg-brand-soft font-bold text-brand-dark">
        {initials}
      </span>
      <span className="min-w-0 flex-[1_1_200px]">
        <b className="text-ink">{a.name}</b>
        <span className="block text-ink-muted">{meta}</span>
      </span>
      {vertical && a.vertical_name ? <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-dark">Vertical defaults to {a.vertical_name}</span> : null}
    </div>
  );
}

/** Non-blocking: the account's open initiatives the caller can see (server-side, scoped),
 *  warning harder when one is for the same offering. */
function DuplicateWarning({ accountId, offeringClsId, offeringId, offeringName }: { accountId: string; offeringClsId?: string; offeringId: string; offeringName: string }) {
  const open = useInitiatives({ account_id: accountId, state: "open" }, { skip: 0, limit: 50, sort: "-updated" });
  if (open.isLoading) return null;
  if (open.isError) return <QueryErrorState error={open.error} onRetry={() => open.refetch()} />;
  const items = open.data?.items ?? [];
  if (!items.length) return null;
  const same = offeringClsId && offeringId ? items.filter((i) => i.classifications[offeringClsId] === offeringId) : [];
  const total = open.data?.total ?? items.length;
  return (
    <div role="status" className={cn("rounded-[10px] border px-3.5 py-3 text-[13px] text-attention-fg", same.length ? "border-danger/40 bg-danger-wash" : "border-warning-border bg-warning-wash")}>
      <p className="flex items-start gap-2">
        <AlertTriangle className={cn("mt-0.5 size-4 flex-none", same.length ? "text-danger" : "text-warning-strong")} aria-hidden />
        <span>
          <b>
            {same.length
              ? `This account already has ${same.length === 1 ? "an open initiative" : `${same.length} open initiatives`} for ${offeringName}.`
              : `${items[0].account_name} has ${total} open initiative${total === 1 ? "" : "s"} you can see.`}
          </b>{" "}
          Check it isn’t already being tracked.
        </span>
      </p>
      <ul className="mt-1.5 list-disc pl-10">
        {(same.length ? same : items).slice(0, 5).map((i) => (
          <li key={i.id}>
            <Link href={`/initiatives/${i.id}`} target="_blank" rel="noopener" className="font-semibold underline-offset-2 hover:underline">
              {i.name}
            </Link>{" "}
            · {i.main_status} · {i.sub_stage_name} · {i.owner_name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function MoreDetails({
  cfg,
  structure,
  d,
  original,
  set,
  errors,
  atStage,
  offeringClsId,
  setClassification,
  track,
}: {
  cfg: ConfigBundle;
  structure: SalesStructure;
  d: Draft;
  original: Draft;
  set: (patch: Partial<Draft>) => void;
  errors: Record<string, string>;
  atStage: Set<string>;
  offeringClsId?: string;
  setClassification: (clsId: string, valueId: string) => void;
  track: Tracker;
}) {
  const classes = activeClassifications(structure).filter((c) => c.id !== offeringClsId);
  // Inactive values already on the record stay listed (kept on history, not newly selectable).
  const regions = structure.regions.filter((r) => r.geography_id === d.geography_id && (r.is_active || r.id === original.region_id));
  const lookup = (key: "lead_type_id" | "lead_source_id" | "business_category_id", category: "LEAD_TYPE" | "LEAD_SOURCE" | "BUSINESS_CATEGORY", label: string) => (
    <Tracked track={track} k={key} label={label} required={key === "business_category_id" && atStage.has(key)} error={errors[key]}>
      <NativeSelect id={fieldId(key)} value={d[key]} disabled={!!track.lock(key)} onChange={(e) => set({ [key]: e.target.value } as Partial<Draft>)}>
        <option value="">Not set</option>
        {lookupsOf(cfg, category, true)
          .filter((l) => l.is_active || l.id === original[key])
          .map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
      </NativeSelect>
    </Tracked>
  );
  const contributorsLocked = track.lock("contributors");
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {lookup("lead_type_id", "LEAD_TYPE", "Lead type")}
        {lookup("lead_source_id", "LEAD_SOURCE", "Lead source")}
        {lookup("business_category_id", "BUSINESS_CATEGORY", "Business category")}
        <Tracked track={track} k="sales_team_id" label="Accountable sales team" hint="Automatic when the owner is in one team; choose when in several.">
          <NativeSelect id={fieldId("sales_team_id")} value={d.sales_team_id} disabled={!!track.lock("sales_team_id")} onChange={(e) => set({ sales_team_id: e.target.value })}>
            <option value="">Automatic</option>
            {structure.teams.filter((t) => t.is_active || t.id === original.sales_team_id).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
        </Tracked>
        <Tracked track={track} k="geography_id" label="Geography">
          <NativeSelect id={fieldId("geography_id")} value={d.geography_id} disabled={!!track.lock("geography_id")} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
            <option value="">Not set</option>
            {structure.geographies.filter((g) => g.is_active || g.id === original.geography_id).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </NativeSelect>
        </Tracked>
        <Tracked track={track} k="region_id" label="Region">
          <NativeSelect id={fieldId("region_id")} value={d.region_id} disabled={!!track.lock("region_id") || !d.geography_id} onChange={(e) => set({ region_id: e.target.value })}>
            <option value="">{d.geography_id ? "Not set" : "Select a geography first"}</option>
            {regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
        </Tracked>
        {classes.map((c) => (
          <Tracked
            key={c.id}
            track={track}
            k={`cls:${c.id}`}
            label={c.name}
            required={c.is_mandatory}
            error={errors[`cls:${c.id}`]}
            hint={c.code === "VERTICAL" ? "Defaults to the account's vertical when left empty." : undefined}
          >
            <NativeSelect id={fieldId(`cls:${c.id}`)} value={d.classifications[c.id] ?? ""} disabled={!!track.lock(`cls:${c.id}`)} onChange={(e) => setClassification(c.id, e.target.value)}>
              <option value="">{c.is_mandatory ? "Select…" : "Not set"}</option>
              {selectableValues(c, d.classifications, original.classifications[c.id]).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </NativeSelect>
          </Tracked>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          Contributors <span className="text-xs font-normal text-ink-muted">· presales, delivery and others; no booking credit</span>
          {track.changed("contributors") ? (
            <span className="text-warning-strong" title="Changed">
              ●<span className="sr-only"> changed</span>
            </span>
          ) : null}
        </div>
        {track.changed("contributors") ? <p className="text-xs font-semibold text-warning">Was {track.was("contributors")}</p> : null}
        {d.contributors.map((c, i) => (
          <div key={i} className="flex items-start gap-2">
            <div className="flex-1">
              <ResourcePicker value={c.user_id || null} disabled={!!contributorsLocked} onChange={(id) => set({ contributors: d.contributors.map((x, j) => (j === i ? { ...x, user_id: id ?? "" } : x)) })} />
            </div>
            <NativeSelect
              aria-label="Contribution role"
              wrapperClassName="flex-1"
              value={c.role_id}
              disabled={!!contributorsLocked}
              onChange={(e) => set({ contributors: d.contributors.map((x, j) => (j === i ? { ...x, role_id: e.target.value } : x)) })}
            >
              <option value="">Role…</option>
              {lookupsOf(cfg, "CONTRIBUTOR_ROLE", true)
                .filter((r) => r.is_active || r.id === c.role_id)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
            </NativeSelect>
            <Button type="button" variant="ghost" className="h-11" aria-label="Remove contributor" disabled={!!contributorsLocked} onClick={() => set({ contributors: d.contributors.filter((_, j) => j !== i) })}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        ))}
        {errors.contributors ? <p className="text-xs font-medium text-danger">{errors.contributors}</p> : null}
        <GatedButton type="button" variant="outline" size="sm" className="self-start border-dashed" reason={contributorsLocked} onClick={() => set({ contributors: [...d.contributors, { user_id: "", role_id: "" }] })}>
          <Plus className="size-3.5" /> Add contributor
        </GatedButton>
      </div>

      <Tracked track={track} k="description" label="Description / remarks">
        <Textarea id={fieldId("description")} value={d.description} placeholder="Anything the team should know" onChange={(e) => set({ description: e.target.value })} />
      </Tracked>
    </>
  );
}
