"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ChevronLeft, Lock } from "lucide-react";

import { draftContacts, fillForm, type DraftPrefill } from "@/components/agents/draft-prefill";
import { AccountCombo } from "@/components/forms/account-combo";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { FormDrawer } from "@/components/forms/form-drawer";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { OwnerEffectiveDate } from "@/components/forms/owner-effective-date";
import { GatedButton } from "@/components/forms/gated-button";
import { UserCombo } from "@/components/forms/user-combo";
import { useLeaveGuard } from "@/components/forms/leave-guard";
import { InlineSectionForm } from "@/components/forms/section-edit";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { FlowSelect } from "@/components/sales/flow-select";
import { StagePicker } from "@/components/sales/stage-picker";
import { FormSection, RecordBackBar, TitleStatus, revealField } from "./record-parts";
import { PageBanner } from "@/components/shell/page-banner";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useAccount } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import {
  defaultFlowId,
  lookupsOf,
  quarterOf,
  requiredFields,
  stageById,
  stagesOf,
  todayIso,
  type ConfigBundle,
  type MainStatus,
} from "@/lib/api/config";
import {
  useCreateOpportunity,
  useOpportunities,
  useUpdateOpportunity,
  type LineItem,
  type Opportunity,
  type RevenueAdjust,
} from "@/lib/api/opportunities";
import { useUsersByIds } from "@/lib/api/users";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney, formatRate } from "@/lib/money";
import { nextStageAfter, stepLabelsFor } from "@/lib/next-steps";
import { headerClassifications, selectableValues, type SalesStructure } from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useCan, useSession } from "@/stores/session";
import { draftFromCapture, draftTotal, draftUsdTotal, hasBant, initialDraft, isEarlyStage, isOverriding, newOpportunityBack, recalculated, requirements, toPayload, validateDraft, type Draft, type OpportunityPreset } from "./opportunity-form-model";
import { ContributorDraftList } from "./contributors-editor";
import { LineDraftList, lineDraftFrom, soldName } from "./line-items-editor";
import { EditChanges, NewSummaryRail, changeNote, readinessFor } from "./opportunity-form-rail";
import { EditLayout, EditNextSteps, LockedField } from "./opportunity-edit-layout";
import { buildPatch, changedFields, displayValue, rawValue, type DisplayContext, type OpportunityPatch } from "./opportunity-form-tracking";
import { ChangeReasonDialog } from "./change-reason-dialog";
import { LiveImpactSection, useLiveImpact } from "./revenue-impact";

// The full-page Opportunity form (decision 2026-11-03, redesign): New
// (/opportunities/new) and Edit (/opportunities/[id]/edit) share it.
// - New: status cards, account defaults (vertical, server-side), what is being sold (line items: SBU, Product /
//   Services, offering or product, value; decision 2026-11-27), duplicate warning, suggested name, required-fields
//   checklist; Create in the sticky action bar.
// - Edit: read-only stage with a Change stage link, locked fields with the reason,
//   changed-field markers with old values, "What you changed", "Ready for <next
//   stage>", an owner-change reason, and an unsaved-changes bar. The API enforces the
//   same locks (services/opportunities.check_edit_locks).

// Inline section editing on the record's Overview (user decision 2026-12-03): the same form, limited to one card's
// fields. Only those fields are compared, checked and sent; Save closes the card instead of leaving the page.
export type OpportunitySection = "account" | "lines" | "value" | "next" | "bant" | "classification" | "contributors";
const SECTION_KEYS: Record<OpportunitySection, (key: string) => boolean> = {
  account: (k) => k === "account_id" || k === "owner_id" || k === "name",
  lines: (k) => k === "line_items",
  value: (k) => k === "expected_close_date" || k === "probability" || k === "probability_justification",
  next: (k) => k === "next_step" || k === "next_follow_up_date",
  bant: (k) => k.startsWith("bant_") || k === "qualification_remarks",
  classification: (k) => k.startsWith("cls:") || ["geography_id", "region_id", "business_category_id", "description"].includes(k),
  contributors: (k) => k === "contributors",
};
export type SectionMode = { key: OpportunitySection; n: number; title: string; onDone: () => void };

// Fields editable while the account is Inactive (LOCKED_EDITABLE_FIELDS in the API).
const INACTIVE_EDITABLE = new Set(["description", "qualification_remarks", "contributors"]);

/** Per-field edit state: changed marker + old value, and why a field is locked. */
export type Tracker = {
  changed: (key: string) => boolean;
  was: (key: string) => string;
  lock: (key: string) => string | null;
};
const NO_TRACKING: Tracker = { changed: () => false, was: () => "", lock: () => null };

export function OpportunityPageForm({
  cfg,
  structure,
  si = null,
  savedLines = [],
  preset,
  section,
  prefill,
}: {
  cfg: ConfigBundle;
  structure: SalesStructure;
  si?: Opportunity | null;
  savedLines?: LineItem[]; // Edit: the record's lines, edited and saved with the form
  preset?: OpportunityPreset;
  section?: SectionMode; // inline: only this Overview card's fields
  prefill?: DraftPrefill; // New: from an assistant draft. Edit: a weekly review suggestion
}) {
  const editing = !!si;
  const router = useRouter();
  const user = useSession((s) => s.user);
  const banner = usePageBanner();
  const create = useCreateOpportunity();
  const update = useUpdateOpportunity();

  // A saved record's lines are saved from their own drawer at once (user decision 2026-12-17), so the form follows
  // the saved lines rather than editing them: when they change, the draft takes them (adjusting state on a prop
  // change, without an effect).
  const savedKey = JSON.stringify(savedLines);
  const firstOpen = (status: MainStatus) => stagesOf(cfg, status, { openOnly: true, flowId: null })[0];
  const original = React.useMemo(() => {
    const s = firstOpen("Opportunity");
    return initialDraft(si, preset, user?.id, s?.id ?? "", s?.probability ?? 0, "Opportunity", savedLines);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the saved record (and its lines) is the baseline
  }, [si?.id, si?.updated_at, savedKey]);
  const [d, setD] = React.useState<Draft>(() => (si ? fillForm(original, prefill?.values) : draftFromCapture(original, prefill?.values, cfg)));
  // New only: the stage flow, the default one unless picked (decision 2026-12-11); an edit keeps the record's.
  const [flowId, setFlowId] = React.useState<string | null>(() => si?.flow_id ?? (prefill?.values.flow_id as string | undefined) ?? defaultFlowId(cfg, "Opportunity"));
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const [linesSeen, setLinesSeen] = React.useState(savedKey);
  if (si && linesSeen !== savedKey) {
    setLinesSeen(savedKey);
    setD((x) => ({ ...x, lines: savedLines.map(lineDraftFrom) }));
  }
  const [nameTouched, setNameTouched] = React.useState(editing || !!preset?.name || !!prefill?.values.name);
  const [rawErrors, setErrors] = React.useState<Record<string, string>>({});
  const [ownerReason, setOwnerReason] = React.useState("");
  const [ownerFrom, setOwnerFrom] = React.useState("");
  const [discarding, setDiscarding] = React.useState(false);

  // SBU, Service Offering and Product are chosen per line (decision 2026-11-27): only header classifications here.
  const classes = headerClassifications(structure);
  const stage = stageById(cfg, d.sub_stage_id);
  const atStage = requiredFields(cfg, d.sub_stage_id, flowId);
  const canOverride = useCan("opportunity.override_probability");
  const canAssign = useCan("opportunity.reassign");
  const overriding = isOverriding(cfg, d);
  // Edit: saved lines left as they are aren't re-checked (imported lines may lack a description); changed ones are.
  const hasLineItems = editing && rawValue(original, "line_items") === rawValue(d, "line_items");
  // L3 (decision 2026-11-29): the Need isn't required, the BANT card shows only when something is recorded and the
  // probability stays the stage default (an override already made stays editable so it can be reset).
  const early = isEarlyStage(cfg, d.sub_stage_id);
  const [openBant, setOpenBant] = React.useState(false);
  const showBant = !early || hasBant(d) || openBant;
  const EARLY_PROBABILITY = "At L3 the probability is the stage default; override it from L2.";

  const account = useAccount(d.account_id ?? "");
  const acct = d.account_id ? account.data : undefined;
  const offeringName = soldName(structure, d.lines[0]);
  const suggested = acct && offeringName ? `${acct.short_name || acct.name} – ${offeringName}` : "";
  const name = nameTouched ? d.name : suggested || d.name;
  // New: the currency follows the account's until one is picked. A saved record keeps its currency and rate.
  const [currencyPicked, setCurrencyPicked] = React.useState(editing || !!prefill?.values.currency);
  const currency = currencyPicked ? d.currency : acct?.currency || d.currency;
  const rate = si ? si.exchange_rate : currency === REPORTING_CURRENCY ? 1 : (cfg.currencies.find((c) => c.code === currency)?.rate_to_usd ?? 1);
  const draft: Draft = { ...d, name, currency };
  const rules = { cfg, classes, hasLineItems };

  // --- Edit tracking ----------------------------------------------------------------
  const users = useUsersByIds([original.owner_id, d.owner_id]);
  const display: DisplayContext = {
    cfg,
    structure,
    userName: (id) => (id === si?.owner_id ? si.owner_name : users.data?.find((u) => u.id === id)?.full_name ?? "the new owner"),
    accountName: (id) => (id === si?.account_id ? si.account_name : acct?.name ?? "another account"),
  };
  const inScope = (key: string) => !section || SECTION_KEYS[section.key](key);
  const changes = editing ? changedFields(original, draft, classes).filter((c) => inScope(c.key)) : [];
  const changedSet = new Set(changes.map((c) => c.key));
  const ownerChanged = changedSet.has("owner_id");
  const lock = (key: string): string | null => {
    if (!si) return null;
    if (si.account_status === "Inactive" && !INACTIVE_EDITABLE.has(key))
      return "The account is Inactive: only description, qualification remarks and contributors can change.";
    if (key === "account_id") return "Locked for opportunities · use Split / duplicate to move it.";
    if (key === "owner_id" && !canAssign) return "Your role can't reassign opportunities.";
    if (key === "probability" && !canOverride) return "Your role can't override the sub-stage default.";
    if (key === "probability" && early && !overriding) return EARLY_PROBABILITY;
    return null;
  };
  const track: Tracker = editing
    ? { changed: (k) => changedSet.has(k), was: (k) => displayValue(original, k, display), lock }
    : {
        ...NO_TRACKING,
        lock: (k) =>
          k === "probability" && !canOverride
            ? "Your role can't override the sub-stage default."
            : k === "probability" && early && !overriding
              ? EARLY_PROBABILITY
              : k === "owner_id" && !canAssign
                ? "Only managers assign opportunities to others."
                : null,
      };

  // Anything entered or changed since the page opened counts as unsaved (the leave guard asks first).
  const dirty = React.useMemo(() => JSON.stringify(d) !== JSON.stringify(original), [d, original]);

  // --- Rules ------------------------------------------------------------------------
  // Inline, only the card's own rules apply: a gap elsewhere on an older record never blocks this save (the API
  // stays the authority).
  const reqs = requirements(draft, rules).filter((r) => inScope(r.key));
  const fieldErrors = Object.fromEntries(Object.entries(validateDraft(draft, rules)).filter(([k]) => inScope(k)));
  const blockers = [
    ...reqs.filter((r) => !r.met).map((r) => r.label),
    ...(editing && ownerChanged && !ownerReason.trim() ? ["Reason for changing the owner"] : []),
  ];
  // Redesign: missing required fields never disable Save / Create. Pressing it shows a warning, marks each
  // missing field and scrolls to the first. Only "nothing to save" gates the button.
  const primaryReason = editing && !changes.length ? "No changes to save." : null;
  // What Save would send, and the revenue a new close date moves (shown live, decision 2026-12-17). Lines are saved
  // from their drawer, so only the close date reaches here (`line_items` would, from older callers).
  const patch = si ? buildPatch(draft, changes, cfg, classes, ownerReason, ownerFrom) : null;
  const impactRequest =
    patch && ((patch.expected_close_date && "expected_close_date" in patch) || "line_items" in patch)
      ? { expected_close_date: patch.expected_close_date, line_items: patch.line_items }
      : null;
  const live = useLiveImpact(si?.id ?? "", impactRequest);
  // A field's mark clears as soon as it is filled.
  const errors = Object.fromEntries(Object.entries(rawErrors).filter(([k]) => reqs.find((q) => q.key === k)?.met !== true));

  const setStage = (id: string) => set({ sub_stage_id: id, probability: String(stageById(cfg, id)?.probability ?? 0), probability_justification: "" });
  const setClassification = (clsId: string, valueId: string) => {
    const next = { ...d.classifications, [clsId]: valueId };
    // A changed parent value can invalidate dependent choices (when a classification depends on another).
    for (const dep of classes.filter((x) => x.depends_on_id === clsId)) {
      if (next[dep.id] && !selectableValues(dep, next).some((v) => v.id === next[dep.id])) next[dep.id] = "";
    }
    set({ classifications: next });
  };
  const goTo = (key: string) => {
    window.setTimeout(() => {
      const el = document.getElementById(fieldId(key));
      revealField(el); // the field may sit in a collapsed section
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
    }, 50);
  };

  const apiError = (err: Error, fallback: string) => {
    // The API is the authority: show what it still finds missing beside the fields.
    if (err instanceof ApiError && err.code === "QUALIFICATION_REQUIRED") {
      const detail = err.detail as { missing?: string[] } | undefined;
      const map: Record<string, string> = { estimated_value: "line_items" };
      setErrors((x) => ({ ...x, ...Object.fromEntries((detail?.missing ?? []).map((m) => [map[m] ?? m, "Required."])) }));
    }
    banner.showError(err instanceof ApiError ? err.message : fallback);
  };

  const save = (id: string, patch: OpportunityPatch, revenue?: { rows: RevenueAdjust[]; stamp: string }) =>
    update.mutate(
      { id, ...patch, ...(revenue ? { revenue_rows: revenue.rows, revenue_stamp: revenue.stamp } : {}) },
      {
        onSuccess: (saved) => {
          prefill?.onSaved(saved.id);
          const message = `${saved.code} saved: ${changes.length} change${changes.length === 1 ? "" : "s"}.`;
          if (section) {
            banner.showSuccess(message);
            section.onDone();
            return;
          }
          banner.showSuccess(message, { persistThroughNavigation: true });
          router.push(`/opportunities/${saved.id}`);
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "REVENUE_CHANGED") {
            // Someone changed the revenue meanwhile: show the proposal again from what is saved now.
            banner.showWarning(err.message);
            live.refetch();
            return;
          }
          apiError(err, "Could not save the changes.");
        },
      }
    );
  const [confirming, setConfirming] = React.useState<{ revenue?: { rows: RevenueAdjust[]; stamp: string }; from: string | null; to: string } | null>(null);
  const reasonDialog =
    confirming && si && patch ? (
      <ChangeReasonDialog
        changes={[{ label: "Expected close date", from: confirming.from ? formatDayMonYear(confirming.from) : "Not set", to: formatDayMonYear(confirming.to) }]}
        onCancel={() => setConfirming(null)}
        onConfirm={(reason) => {
          setConfirming(null);
          save(si.id, { ...patch, change_reason: reason }, confirming.revenue);
        }}
      />
    ) : null;
  const submit = () => {
    const unmet = reqs.filter((q) => !q.met);
    const ownerReasonMissing = editing && ownerChanged && !ownerReason.trim();
    if (unmet.length || ownerReasonMissing || Object.keys(fieldErrors).length) {
      setErrors({ ...fieldErrors, ...Object.fromEntries(unmet.map((q) => [q.key, q.message])) });
      banner.showWarning("Please complete all required fields.");
      const firstKey = unmet[0]?.key ?? Object.keys(fieldErrors)[0];
      if (firstKey) goTo(firstKey);
      return;
    }
    if (si && patch) {
      // A new close date may move the revenue people entered: it is shown live below and saved with it (decisions
      // 2026-12-17).
      const revenue = live.confirm();
      if (revenue === false) return;
      // A new expected close date is confirmed in a popup that records why (decision 2026-12-18).
      if (patch.expected_close_date && patch.expected_close_date !== si.expected_close_date) {
        setConfirming({ revenue: revenue ?? undefined, from: si.expected_close_date, to: patch.expected_close_date });
        return;
      }
      save(si.id, patch, revenue ?? undefined);
      return;
    }
    create.mutate(
      { ...toPayload(draft, cfg, classes), flow_id: flowId, follow_on_of_id: preset?.follow_on_of_id ?? null, ...draftContacts(prefill) },
      {
        onSuccess: (saved) => {
          prefill?.onSaved(saved.id);
          banner.showSuccess(`${saved.code} created.`, { persistThroughNavigation: true });
          router.push(`/opportunities/${saved.id}`);
        },
        onError: (err) => apiError(err, "Could not create the Opportunity."),
      }
    );
  };
  const pending = create.isPending || update.isPending;
  const leaveGuard = useLeaveGuard(dirty && !pending, editing ? () => submit() : undefined);

  // --- Field pieces: the same controls are laid out as numbered sections (New) or in the record's
  // places (Edit, UX redesign opportunity.html&mode=edit). ---------------------------------------
  const fAccount = (
    <Tracked track={track} k="account_id" label="Account" required error={errors.account_id} hint="Only Approved accounts can be selected.">
      {track.lock("account_id") ? (
        <LockedValue>{si?.account_name}</LockedValue>
      ) : (
        <AccountCombo
          id={fieldId("account_id")}
          value={d.account_id}
          onChange={(id) => set({ account_id: id, ...(currencyPicked ? {} : { lines: recalculated(d.lines) }) })}
          disabled={!!preset?.follow_on_of_id}
          initialLabel={si?.account_name ?? preset?.account_name}
        />
      )}
    </Tracked>
  );
  const fOwner = (
    <Tracked
      track={track}
      k="owner_id"
      label="Sales owner"
      required
      error={errors.owner_id}
      hint={canAssign ? "Selling is never restricted by reporting line, geography or classification." : undefined}
    >
      <UserCombo
        id={fieldId("owner_id")}
        value={d.owner_id}
        onChange={(id) => set({ owner_id: id })}
        permission="opportunity.create"
        disabled={!!track.lock("owner_id")}
        initialLabel={d.owner_id === si?.owner_id ? si?.owner_name : d.owner_id === user?.id ? user?.full_name : undefined}
      />
    </Tracked>
  );
  const fOwnerReason =
    editing && ownerChanged ? (
      <div className="rounded-control border border-warning-border bg-warning-wash px-3.5 py-3">
        <Field
          label="Reason for changing the owner"
          htmlFor={fieldId("owner_change_reason")}
          required
          hint="Booking credit moves to the new owner and their team. The previous owner is notified."
        >
          <Input id={fieldId("owner_change_reason")} className="h-10" maxLength={500} value={ownerReason} placeholder="e.g. Account moved to a new territory" onChange={(e) => setOwnerReason(e.target.value)} />
        </Field>
        {si ? (
          <OwnerEffectiveDate entityType="opportunity" entityId={si.id} id="f-owner_effective_date" className="mt-3" value={ownerFrom} onChange={setOwnerFrom} />
        ) : null}
      </div>
    ) : null;
  const fName = (
    <Tracked
      track={track}
      k="name"
      label="Opportunity name"
      required
      error={errors.name}
      hint={editing || nameTouched ? "Format: Account – what is sold." : "Filled in from the account and the first line. You can edit it."}
    >
      <Input
        id={fieldId("name")}
        className="h-10"
        value={name}
        maxLength={200}
        disabled={!!track.lock("name")}
        placeholder={acct ? `${acct.short_name || acct.name} – [what is sold]` : "Account – what is sold"}
        onChange={(e) => {
          setNameTouched(true);
          set({ name: e.target.value });
        }}
      />
    </Tracked>
  );
  const foreign = currency !== REPORTING_CURRENCY;
  const fCurrency = (
    <>
      {si ? (
        <LockedField label="Currency" value={si.currency} help="Fixed once the opportunity is created." />
      ) : (
        <Field label="Currency" htmlFor="ni-currency" hint="Defaults to the account's currency.">
          <NativeSelect
            id="ni-currency"
            value={currency}
            onChange={(e) => {
              setCurrencyPicked(true);
              set({ currency: e.target.value, lines: recalculated(d.lines) });
            }}
          >
            {cfg.currencies.filter((c) => c.is_active || c.code === currency).map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      {foreign ? (
        <LockedField label="Exchange rate to USD" value={formatRate(currency, rate)} help="Set by the Administrator; the record keeps the rate it was created with." />
      ) : null}
    </>
  );
  // A migrated header may differ from its lines: it stands until the lines are changed.
  const linesChanged = !si || rawValue(original, "line_items") !== rawValue(d, "line_items");
  const total = si && !linesChanged ? si.estimated_value : draftTotal(d);
  const totalUsd = si && !linesChanged ? si.estimated_value_usd : draftUsdTotal(draft, rate);
  const fValue = (
    <>
      <Tracked track={track} k="estimated_value" label={foreign ? `Estimated value (${currency})` : "Estimated value"}>
        <LockedValue>
          <span className="flex-1">{formatMoney(total, currency, false)}</span>
          <span className="text-xs text-ink-muted">{linesChanged ? "sum of the lines" : "as saved"}</span>
        </LockedValue>
      </Tracked>
      {foreign ? (
        <Tracked track={track} k="estimated_value_usd" label={`Estimated value (${REPORTING_CURRENCY})`} hint="Change it on the lines.">
          <LockedValue>
            <span className="flex-1">{formatMoney(totalUsd, REPORTING_CURRENCY, false)}</span>
            <span className="text-xs text-ink-muted">{linesChanged ? "sum of the lines" : "as saved"}</span>
          </LockedValue>
        </Tracked>
      ) : null}
    </>
  );
  const fSelling = (
    <div id={fieldId("line_items")} tabIndex={-1} className="outline-none">
      {track.changed("line_items") ? <p className="mb-2 text-xs font-semibold text-warning">Was {track.was("line_items")}</p> : null}
      <LineDraftList
        rows={d.lines}
        onChange={(lines) => set({ lines })}
        currency={currency}
        rate={rate}
        invalid={!!errors.line_items}
        saved={savedLines}
        lockReason={track.lock("line_items")}
        record={si ?? undefined}
      />
      {errors.line_items ? <p className="mt-2 text-xs font-medium text-danger">{errors.line_items}</p> : null}
    </div>
  );
  const fClose = (
    <Tracked track={track} k="expected_close_date" label={editing ? "Expected close" : "Expected close date"} required={atStage.has("expected_close_date")} error={errors.expected_close_date} hint={closeHint(cfg, d)}>
      <Input id={fieldId("expected_close_date")} type="date" className="h-10" value={d.expected_close_date} disabled={!!track.lock("expected_close_date")} onChange={(e) => set({ expected_close_date: e.target.value })} />
    </Tracked>
  );
  const fProb = (
    <Tracked
      track={track}
      k="probability"
      label="Probability"
      error={errors.probability}
      hint={overriding ? `Default for ${stage?.name ?? "the sub-stage"} is ${stage?.probability ?? 0}%.` : `Default for ${stage?.name ?? "the sub-stage"}.`}
    >
      <div className="flex items-center gap-2">
        <div className="relative w-full">
          <Input id={fieldId("probability")} type="number" min={0} max={100} className="h-10 pr-8" value={d.probability} disabled={!!track.lock("probability")} onChange={(e) => set({ probability: e.target.value })} />
          <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-ink-muted">
            %
          </span>
        </div>
        {overriding && !track.lock("probability") ? (
          <button type="button" className="flex-none text-xs font-medium text-link hover:underline" onClick={() => set({ probability: String(stage?.probability ?? 0), probability_justification: "" })}>
            {editing ? "Use default" : "Reset"}
          </button>
        ) : null}
      </div>
    </Tracked>
  );
  const fProbReason = overriding ? (
    <Tracked track={track} k="probability_justification" label="Reason for the probability change" required error={errors.probability_justification}>
      <Input id={fieldId("probability_justification")} className="h-10" value={d.probability_justification} disabled={!!track.lock("probability")} onChange={(e) => set({ probability_justification: e.target.value })} />
    </Tracked>
  ) : null;
  const fNext = (
    <Tracked track={track} k="next_step" label={editing ? "Next step on record" : "What happens next?"}>
      <Input id={fieldId("next_step")} className="h-10" value={d.next_step} maxLength={500} disabled={!!track.lock("next_step")} placeholder={stepLabelsFor(stage)[0] ? `e.g. ${stepLabelsFor(stage)[0]}` : "What happens next?"} onChange={(e) => set({ next_step: e.target.value })} />
    </Tracked>
  );
  const fFollow = (
    <Tracked track={track} k="next_follow_up_date" label={editing ? "Next follow-up" : "Follow-up date"}>
      <Input id={fieldId("next_follow_up_date")} type="date" className="h-10" value={d.next_follow_up_date} disabled={!!track.lock("next_follow_up_date")} onChange={(e) => set({ next_follow_up_date: e.target.value })} />
    </Tracked>
  );
  const fPicks =
    stepLabelsFor(stage).length && !track.lock("next_step") ? (
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
        <span>{editing ? "Suggestions:" : `Quick picks for ${stage?.name}:`}</span>
        {stepLabelsFor(stage).map((label) => (
          <button
            key={label}
            type="button"
            aria-pressed={d.next_step === label}
            onClick={() => set({ next_step: label })}
            className={cn(
              "h-7 rounded-pill border px-2.5 text-xs",
              d.next_step === label ? "border-brand bg-brand text-white" : "border-field-border bg-surface text-ink-body hover:border-forecast-commit hover:text-forecast-commit",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    ) : null;
  const fNeed = (
    <Tracked
      track={track}
      k="bant_need"
      label="Need / business requirement"
      required={!early}
      error={errors.bant_need}
      hint={early ? "Optional at L3; needed from L2." : "Needed for an opportunity from L2."}
    >
      <Textarea id={fieldId("bant_need")} value={d.bant_need} disabled={!!track.lock("bant_need")} placeholder="What problem does the client want solved?" onChange={(e) => set({ bant_need: e.target.value })} />
    </Tracked>
  );
  const fBant = (k: "bant_budget" | "bant_authority" | "bant_timeline") => (
    <Tracked key={k} track={track} k={k} label={{ bant_budget: "Budget", bant_authority: "Authority", bant_timeline: "Timeline" }[k]}>
      <Input
        id={fieldId(k)}
        className="h-10"
        value={d[k]}
        disabled={!!track.lock(k)}
        placeholder={{ bant_budget: "e.g. Indicative range", bant_authority: "e.g. CIO", bant_timeline: "e.g. This FY" }[k]}
        onChange={(e) => set({ [k]: e.target.value } as Partial<Draft>)}
      />
    </Tracked>
  );
  const fRemarks = (
    <Tracked track={track} k="qualification_remarks" label="Qualification remarks">
      <Textarea id={fieldId("qualification_remarks")} value={d.qualification_remarks} placeholder="Anything about the qualification" onChange={(e) => set({ qualification_remarks: e.target.value })} />
    </Tracked>
  );
  const more = (parts: MorePart[]) => (
    <MoreDetails cfg={cfg} structure={structure} d={d} original={original} set={set} errors={errors} atStage={atStage} setClassification={setClassification} track={track} parts={parts} />
  );
  const nextStage = si ? nextStageAfter(cfg, stageById(cfg, si.sub_stage_id)) : undefined;

  // Sections from Qualification on, the same on New ("ni", after the five before them) and Edit ("ed", after its
  // four). Every section is numbered and collapsible, open by default except Contributors and Lead Information
  // (user decision 2026-12-02).
  const tailSections = (prefix: "ni" | "ed") => {
    const first = prefix === "ni" ? 6 : 5;
    const n = showBant ? first + 1 : first;
    return (
      <>
        {showBant ? (
          <FormSection n={first} idPrefix={prefix} collapsible title="Qualification (BANT)" note={early ? "Optional at L3. Unknown is fine: fill it in as you learn more." : "Unknown is fine. Fill it in as you learn more."}>
            {fNeed}
            <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
              {fBant("bant_budget")}
              {fBant("bant_authority")}
              {fBant("bant_timeline")}
            </div>
            {fRemarks}
          </FormSection>
        ) : (
          <p className="px-1 text-xs text-ink-muted">
            At L3 only the essentials are needed. Qualification (BANT) opens from L2, or{" "}
            <button type="button" className="font-medium text-link hover:underline" onClick={() => setOpenBant(true)}>
              record it now
            </button>
            .
          </p>
        )}

        <FormSection n={n} idPrefix={prefix} collapsible title="Business Classification">
          {more(["team", "category", "classes", "description"])}
        </FormSection>

        <FormSection n={n + 1} idPrefix={prefix} collapsible defaultOpen={false} title="Contributors" note="Presales, delivery and others who work on the deal; no booking credit.">
          <div id={fieldId("contributors")} tabIndex={-1} className="outline-none">
            {track.changed("contributors") ? <p className="mb-2 text-xs font-semibold text-warning">Was {track.was("contributors")}</p> : null}
            <ContributorDraftList cfg={cfg} rows={d.contributors} onChange={(contributors) => set({ contributors })} invalid={!!errors.contributors} />
            {errors.contributors ? <p className="mt-2 text-xs font-medium text-danger">{errors.contributors}</p> : null}
          </div>
        </FormSection>

        <FormSection
          n={n + 2}
          idPrefix={prefix}
          collapsible
          defaultOpen={false}
          title="Lead Information"
          note={
            <>
              Lead type and lead source
              {track.changed("lead_type_id") || track.changed("lead_source_id") ? <span className="text-warning-strong"> · changed</span> : null}
            </>
          }
        >
          {more(["lead"])}
        </FormSection>
      </>
    );
  };

  if (si && section) {
    const grid = (children: React.ReactNode) => <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">{children}</div>;
    const body: Record<OpportunitySection, React.ReactNode> = {
      account: (
        <>
          {grid(<>{fAccount}{fOwner}</>)}
          {fOwnerReason}
          {fName}
        </>
      ),
      lines: fSelling,
      value: (
        <>
          {grid(<>{fValue}{fClose}{fProb}</>)}
          {fProbReason}
        </>
      ),
      next: (
        <>
          {grid(<>{fNext}{fFollow}</>)}
          {fPicks}
        </>
      ),
      bant: (
        <>
          {fNeed}
          {grid(<>{fBant("bant_budget")}{fBant("bant_authority")}{fBant("bant_timeline")}</>)}
          {fRemarks}
        </>
      ),
      classification: more(["team", "category", "classes", "description"]),
      contributors: (
        <div id={fieldId("contributors")} tabIndex={-1} className="outline-none">
          <ContributorDraftList cfg={cfg} rows={d.contributors} onChange={(contributors) => set({ contributors })} invalid={!!errors.contributors} />
          {errors.contributors ? <p className="mt-2 text-xs font-medium text-danger">{errors.contributors}</p> : null}
        </div>
      ),
    };
    if (section.key === "value") {
      // Value & forecast opens in a right drawer: the fields, then the revenue a new close date moves, saved by one
      // Save (user decision 2026-12-17: no confirmation popup).
      return (
        <>
          <FormDrawer
            title={`Edit ${section.title}`}
            description="A new expected close date moves the projected revenue; review it below before saving."
            onClose={section.onDone}
            onSubmit={() => (primaryReason ? banner.showWarning(primaryReason) : submit())}
            pending={pending}
            wide
          >
            <div className="flex min-w-0 flex-col gap-4">
              <FormSection n={1} idPrefix="vf" title={section.title}>
                {body.value}
              </FormSection>
              <LiveImpactSection live={live} currency={si.currency} n={2} idPrefix="vf" />
            </div>
          </FormDrawer>
          {leaveGuard.dialog}
{reasonDialog}
        </>
      );
    }
    return (
      <>
        <InlineSectionForm
          n={section.n}
          title={section.title}
          label={`Edit ${section.title}`}
          onSubmit={submit}
          onCancel={section.onDone}
          pending={pending}
          saveReason={primaryReason}
        >
          {body[section.key]}
        </InlineSectionForm>
        {leaveGuard.dialog}
{reasonDialog}
      </>
    );
  }

  const back = newOpportunityBack(preset);
  const header = (
    <>
      {si ? (
        <RecordBackBar code={si.code} editing />
      ) : (
        <div className="sticky top-14 md:top-0 z-20 -mx-4 border-b border-glass-line bg-glass-bar px-4 py-2.5 backdrop-blur-[var(--blur-bar)] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <Link href={back.href} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-link">
            <ChevronLeft className="size-3.5" aria-hidden />
            {back.label}
          </Link>
        </div>
      )}
      <header className="mt-1 mb-5">
        <h1 className="mb-2 flex flex-wrap items-center gap-2.5 text-4xl leading-[1.15] font-normal tracking-[-.03em] text-ink">
          {si ? draft.name.trim() || si.name : "New opportunity"}
          {si ? (
            <span className="flex translate-y-[3px] gap-2 tracking-normal">
              <TitleStatus si={si} />
              <span className="inline-flex h-[22px] items-center rounded-sm bg-info-soft px-2 text-xs font-medium text-forecast-commit">Editing</span>
            </span>
          ) : null}
        </h1>
        {si ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ink-muted">
            <span className="font-medium text-link">{si.account_name}</span>
            <span>
              {si.owner_name}
              {si.manager_name ? ` · ${si.manager_name}` : ""}
            </span>
            {si.geography_name ? <span>{[si.geography_name, si.region_name].filter(Boolean).join(" › ")}</span> : null}
          </div>
        ) : (
          <p className="text-sm text-ink-muted">One record from first interest to closure. Start with what you know; you can add the rest as it progresses.</p>
        )}
        <PageBanner />
      </header>
    </>
  );

  const editBar = si ? (
    <StickyActionBar
      secondary={
        <EditChanges
          changes={changes}
          original={original}
          draft={draft}
          display={display}
          blockers={blockers}
          note={(key) => changeNote(cfg, key, original, draft, ownerReason)}
        />
      }
    >
      <Button asChild variant="ghost">
        <Link href={`/opportunities/${si.id}`}>Cancel</Link>
      </Button>
      <GatedButton type="button" variant="outline" reason={changes.length ? null : "No changes to discard."} disabled={pending} onClick={() => setDiscarding(true)}>
        Discard changes
      </GatedButton>
      <GatedButton type="submit" reason={primaryReason} disabled={pending}>
        {pending ? <ButtonSpinner /> : null}
        Save changes
      </GatedButton>
    </StickyActionBar>
  ) : (
    <StickyActionBar
      secondary={
        <Button asChild variant="ghost">
          <Link href={back.href}>Cancel</Link>
        </Button>
      }
    >
      <GatedButton type="submit" reason={primaryReason} disabled={pending}>
        {pending ? <ButtonSpinner /> : null}
        Create opportunity
      </GatedButton>
    </StickyActionBar>
  );

  return (
    <main className="min-w-0 flex-1 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        {header}
        <form
          aria-label={si ? "Edit opportunity" : "New opportunity"}
          onSubmit={(e) => {
            e.preventDefault();
            if (!primaryReason) submit();
          }}
        >
          {si ? (
            <EditLayout
              cfg={cfg}
              si={si}
              dirty={dirty}
              rail={<EditNextSteps nextStage={nextStage} readiness={readinessFor(nextStage, draft, rules)} />}
              sections={
                <>
                  <FormSection n={1} idPrefix="ed" collapsible title="Account & ownership">
                    <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
                      {fAccount}
                      {fOwner}
                      {fCurrency}
                    </div>
                    {fOwnerReason}
                    {fName}
                  </FormSection>

                  <FormSection n={2} idPrefix="ed" collapsible title="Opportunity Lines - What we are selling?" note="One line per product or service, each with its SBU and value. A line is saved from its drawer at once, with the revenue it moves.">
                    {fSelling}
                  </FormSection>

                  <FormSection n={3} idPrefix="ed" collapsible title="Value & forecast">
                    <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
                      {fValue}
                      {si.stage_type !== "open" ? (
                        <>
                          <LockedField label="Closed" value={si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"} help="Set when the opportunity was closed." />
                          <LockedField label="Probability" value={`${si.probability}%`} help="Fixed once closed." />
                        </>
                      ) : (
                        <>
                          {fClose}
                          {fProb}
                        </>
                      )}
                    </div>
                    {fProbReason}
                  </FormSection>

                  <LiveImpactSection live={live} currency={si.currency} idPrefix="ed" />

                  <FormSection n={4} idPrefix="ed" collapsible title="Next step">
                    <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
                      {fNext}
                      {fFollow}
                    </div>
                    {fPicks}
                  </FormSection>

                  {tailSections("ed")}
                </>
              }
            />
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="flex min-w-0 flex-col gap-4">
                <FormSection n={1} collapsible title="Where is it today?">
                  <div className="mb-4 max-w-sm empty:hidden">
                    <FlowSelect
                      cfg={cfg}
                      status="Opportunity"
                      id="flow"
                      value={flowId}
                      hint="The stages this opportunity moves through; it can be switched later."
                      onChange={(f) => {
                        setFlowId(f);
                        const first = stagesOf(cfg, "Opportunity", { openOnly: true, flowId: f })[0];
                        if (first) setStage(first.id);
                      }}
                    />
                  </div>
                  <StagePicker
                    name="sub-stage"
                    label="Stage"
                    stages={stagesOf(cfg, "Opportunity", { openOnly: true, flowId })}
                    currentId=""
                    value={d.sub_stage_id}
                    onChange={setStage}
                    showProbability
                  />
                </FormSection>

                <FormSection n={2} collapsible title="Account & ownership">
                  <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
                    {fAccount}
                    {fOwner}
                    {fCurrency}
                  </div>
                  {d.account_id ? <DuplicateWarning accountId={d.account_id} offeringName={offeringName} /> : null}
                  {fName}
                  {nameTouched && suggested && name !== suggested ? (
                    <div className="-mt-1.5 flex items-center gap-2 text-sm">
                      <span className="text-ink-muted">Suggested:</span>
                      <button
                        type="button"
                        onClick={() => {
                          setNameTouched(false);
                          set({ name: "" });
                        }}
                        className="h-7 rounded-pill border border-field-border bg-surface px-2.5 text-xs text-ink-body hover:border-forecast-commit hover:text-forecast-commit"
                      >
                        {suggested}
                      </button>
                    </div>
                  ) : null}
                </FormSection>

                <FormSection n={3} collapsible title="Opportunity Lines - What we are selling?" note="One line per product or service, each with its SBU and value. Revenue is added on the record after creating it.">
                  {fSelling}
                </FormSection>

                <FormSection n={4} collapsible title="Value & forecast" note="The value is the sum of the opportunity lines above.">
                  <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
                    {fValue}
                    {fClose}
                    {fProb}
                  </div>
                  {fProbReason}
                </FormSection>

                <FormSection n={5} collapsible title="Next step">
                  <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
                    {fNext}
                    {fFollow}
                  </div>
                  {fPicks}
                </FormSection>

                {tailSections("ni")}
              </div>
              <NewSummaryRail cfg={cfg} d={draft} accountName={acct?.name ?? preset?.account_name ?? ""} reqs={reqs} onGoTo={goTo} />
            </div>
          )}

          {editBar}
        </form>

        {leaveGuard.dialog}
{reasonDialog}
        <ConfirmationDialog
          open={discarding}
          onOpenChange={setDiscarding}
          title="Discard changes?"
          message={`Your ${changes.length} unsaved change${changes.length === 1 ? "" : "s"} will be lost and the saved version shown again.`}
          confirmLabel="Discard"
          onConfirm={() => {
            setD(original);
            setOwnerReason("");
            setOwnerFrom("");
            setErrors({});
            setDiscarding(false);
          }}
        />
      </div>
    </main>
  );
}

export const fieldId = (key: string) => `ni-${key.replace(":", "-")}`;

function closeHint(cfg: ConfigBundle, d: Draft): string {
  if (!d.expected_close_date) return "Required: it dates the system revenue row the forecast counts.";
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
            // Redesign `.chg`: a small cyan dot beside the label.
            <span className="inline-block size-[7px] rounded-full bg-forecast-best" title="Changed">
              <span className="sr-only">Changed</span>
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

/** Non-blocking: the account's open opportunities the caller can see (server-side, scoped),
 *  warning harder when one already sells what the first line sells. */
function DuplicateWarning({ accountId, offeringName }: { accountId: string; offeringName: string }) {
  const open = useOpportunities({ account_id: accountId, state: "open" }, { skip: 0, limit: 50, sort: "-updated" });
  if (open.isLoading) return null;
  if (open.isError) return <QueryErrorState error={open.error} onRetry={() => open.refetch()} />;
  const items = open.data?.items ?? [];
  if (!items.length) return null;
  const same = offeringName ? items.filter((i) => i.sells.includes(offeringName)) : [];
  const total = open.data?.total ?? items.length;
  return (
    <div role="status" className={cn("rounded-[10px] border px-3.5 py-3 text-sm text-attention-fg", same.length ? "border-danger/40 bg-danger-wash" : "border-warning-border bg-warning-wash")}>
      <p className="flex items-start gap-2">
        <AlertTriangle className={cn("mt-0.5 size-4 flex-none", same.length ? "text-danger" : "text-warning-strong")} aria-hidden />
        <span>
          <b>
            {same.length
              ? `This account already has ${same.length === 1 ? "an open opportunity" : `${same.length} open opportunities`} for ${offeringName}.`
              : `${items[0].account_name} has ${total} open opportunity${total === 1 ? "" : "s"} you can see.`}
          </b>{" "}
          Check it isn’t already being tracked.
        </span>
      </p>
      <ul className="mt-1.5 list-disc pl-10">
        {(same.length ? same : items).slice(0, 5).map((i) => (
          <li key={i.id}>
            <Link href={`/opportunities/${i.id}`} target="_blank" rel="noopener" className="font-semibold underline-offset-2 hover:underline">
              {i.name}
            </Link>{" "}
            · {i.sub_stage_name} · {i.owner_name}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Field groups of the Business Classification ("team", "category", "classes", "description") and Lead Information
// ("lead") sections, on both New and Edit. Contributors have their own table (contributors-editor).
type MorePart = "lead" | "team" | "category" | "classes" | "description";

function MoreDetails({
  cfg,
  structure,
  d,
  original,
  set,
  errors,
  atStage,
  setClassification,
  track,
  parts,
}: {
  cfg: ConfigBundle;
  structure: SalesStructure;
  d: Draft;
  original: Draft;
  set: (patch: Partial<Draft>) => void;
  errors: Record<string, string>;
  atStage: Set<string>;
  setClassification: (clsId: string, valueId: string) => void;
  track: Tracker;
  parts: MorePart[];
}) {
  const has = (part: MorePart) => parts.includes(part);
  const classes = headerClassifications(structure);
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
  const grid = has("lead") || has("team") || has("category") || has("classes");
  return (
    <>
      {grid ? (
      <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">
        {has("lead") ? (
          <>
            {lookup("lead_type_id", "LEAD_TYPE", "Lead type")}
            {lookup("lead_source_id", "LEAD_SOURCE", "Lead source")}
          </>
        ) : null}
        {has("team") ? (
        <>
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
        </>
        ) : null}
        {has("category") ? lookup("business_category_id", "BUSINESS_CATEGORY", "Business category") : null}
        {has("classes") ? classes.map((c) => (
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
        )) : null}
      </div>
      ) : null}

      {has("description") ? (
      <Tracked track={track} k="description" label="Description / remarks">
        <Textarea id={fieldId("description")} value={d.description} placeholder="Anything the team should know" onChange={(e) => set({ description: e.target.value })} />
      </Tracked>
      ) : null}
    </>
  );
}
