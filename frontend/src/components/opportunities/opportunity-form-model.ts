import { requiredFields, stageById, type ConfigBundle, type MainStatus } from "@/lib/api/config";
import { fillForm } from "@/components/agents/draft-prefill";
import type { Contributor, LineItem, LineItemInput, Opportunity, OpportunityPayload } from "@/lib/api/opportunities";
import type { Classification } from "@/lib/api/sales-structure";
import { lineDraftFrom, lineDraftFromInput, lineDraftProblem, lineDraftUsd, lineDraftValue, toLineInput, type LineDraft } from "./line-items-editor";

// Shared by the New Opportunity page and the Edit drawer: the draft, the
// required-field rules and the payload. The rules mirror the API (decision
// 2026-11-03: existing rules only, no new ones) and the API stays the authority:
// - always: name, Approved account, owner, every mandatory header classification;
// - Opportunity: what is sold: at least one complete line, worth more than 0 in all (decision 2026-11-27: SBU and
//   offering / product are per line; the value is the sum of the lines; 422 QUALIFICATION_REQUIRED), and from L2 a
//   specific requirement (BANT Need). At L3 the Need is not asked for (decision 2026-11-29, `isEarlyStage`);
// - from the sub-stage an Administrator configured: expected close date, business category;
// - a probability different from the sub-stage default needs a justification.

// `from`: where the New page was opened, so its back link and Cancel return there ("account" = that account's
// record, "accounts" = the Accounts list); a fixed set rather than a path, so the URL can't redirect elsewhere.
// A follow-on always returns to the original opportunity; `follow_on_code` is only its label.
export type OpportunityPreset = {
  account_id?: string;
  account_name?: string;
  follow_on_of_id?: string;
  follow_on_code?: string;
  name?: string;
  from?: "account" | "accounts";
};

/** Back link (href + label) for the New opportunity page. */
export function newOpportunityBack(preset: OpportunityPreset | undefined): { href: string; label: string } {
  if (preset?.follow_on_of_id) return { href: `/opportunities/${preset.follow_on_of_id}`, label: preset.follow_on_code || "Original opportunity" };
  if (preset?.from === "account" && preset.account_id) return { href: `/accounts/${preset.account_id}`, label: preset.account_name || "Account" };
  if (preset?.from === "accounts") return { href: "/accounts", label: "Accounts" };
  return { href: "/opportunities", label: "Sales opportunities" };
}

export type Draft = Record<
  | "name" | "main_status" | "sub_stage_id" | "currency" | "probability" | "probability_justification"
  | "expected_close_date" | "next_step" | "next_follow_up_date" | "description" | "bant_budget" | "bant_authority"
  | "bant_need" | "bant_timeline" | "qualification_remarks" | "lead_type_id" | "lead_source_id" | "business_category_id"
  | "geography_id" | "region_id" | "closure_remarks",
  string
> & {
  account_id: string | null;
  owner_id: string | null;
  classifications: Record<string, string>;
  contributors: Contributor[];
  // What is being sold: entered on New, and on Edit (decision 2026-12-01: no separate Line items tab).
  lines: LineDraft[];
};

export function initialDraft(
  si: Opportunity | null,
  preset: OpportunityPreset | undefined,
  userId: string | undefined,
  firstStage: string,
  firstProb: number,
  mainStatus: MainStatus = "Opportunity",
  savedLines: LineItem[] = []
): Draft {
  const s = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    name: si?.name ?? preset?.name ?? "",
    account_id: si?.account_id ?? preset?.account_id ?? null,
    owner_id: si?.owner_id ?? userId ?? null,
    main_status: mainStatus,
    sub_stage_id: si?.sub_stage_id ?? firstStage,
    currency: si?.currency ?? "USD",
    probability: s(si?.probability ?? firstProb),
    probability_justification: si?.probability_justification ?? "",
    expected_close_date: si?.expected_close_date ?? "",
    next_step: si?.next_step ?? "",
    next_follow_up_date: si?.next_follow_up_date ?? "",
    description: si?.description ?? "",
    bant_budget: si?.bant_budget ?? "",
    bant_authority: si?.bant_authority ?? "",
    bant_need: si?.bant_need ?? "",
    bant_timeline: si?.bant_timeline ?? "",
    qualification_remarks: si?.qualification_remarks ?? "",
    lead_type_id: si?.lead_type_id ?? "",
    lead_source_id: si?.lead_source_id ?? "",
    business_category_id: si?.business_category_id ?? "",
    geography_id: si?.geography_id ?? "",
    region_id: si?.region_id ?? "",
    closure_remarks: si?.closure_remarks ?? "",
    classifications: { ...(si?.classifications ?? {}) },
    contributors: (si?.contributors ?? []).map((c) => ({ user_id: c.user_id, role_id: c.role_id })),
    // New: starts empty (Add Opportunity Line opens the popup). Edit: the saved lines, saved again with the form.
    lines: savedLines.map(lineDraftFrom),
  };
}

/** New, from an assistant draft: its values, its lines, and the probability of its stage. */
export function draftFromCapture(d: Draft, values: Record<string, unknown> | undefined, cfg: ConfigBundle): Draft {
  if (!values) return d;
  const out = fillForm(d, values);
  if (values.probability === undefined || values.probability === null) out.probability = String(stageById(cfg, out.sub_stage_id)?.probability ?? d.probability);
  const lines = (values.line_items as Partial<LineItemInput>[] | undefined) ?? [];
  // A line with nothing sold and no value yet is not worth a row.
  out.lines = lines.filter((l) => l.sbu_value_id || l.offering_value_id || l.product_value_id || l.line_value).map(lineDraftFromInput);
  return out;
}

/** L3 (early identification, decision 2026-11-29): only the essentials are asked for. The Need is not required,
 *  the qualification (BANT) card is hidden unless something is recorded, and the probability stays the stage
 *  default. The API applies the same rule (services/opportunities.check_stage_requirements). */
export function isEarlyStage(cfg: ConfigBundle | undefined, stageId: string): boolean {
  return stageById(cfg, stageId)?.funnel_code === "L3";
}

/** Whether anything is recorded in the qualification (BANT) fields, so the card stays visible at L3. */
export const hasBant = (d: Draft) => [d.bant_budget, d.bant_authority, d.bant_need, d.bant_timeline, d.qualification_remarks].some((v) => v.trim());

export type RuleContext = {
  cfg: ConfigBundle | undefined;
  classes: Classification[];
  // Edit with the saved lines untouched: they are not re-checked (imported lines may lack a description); once
  // changed, they are checked like a new draft's.
  hasLineItems?: boolean;
};

export type Requirement = { key: string; label: string; met: boolean; message: string };

export function isOverriding(cfg: ConfigBundle | undefined, d: Draft): boolean {
  const stage = stageById(cfg, d.sub_stage_id);
  return !!stage && d.probability !== "" && Number(d.probability) !== stage.probability;
}

/** Everything the API requires for this draft, met or not (the New page's checklist). */
export function requirements(d: Draft, { cfg, classes, hasLineItems = false }: RuleContext): Requirement[] {
  const stage = stageById(cfg, d.sub_stage_id);
  const atStage = requiredFields(cfg, d.sub_stage_id);
  const opportunity = d.main_status === "Opportunity";
  const at = stage ? ` (mandatory at ${stage.name})` : "";
  const out: Requirement[] = [
    { key: "name", label: "Opportunity name", met: !!d.name.trim(), message: "Opportunity name is required." },
    { key: "account_id", label: "Approved account", met: !!d.account_id, message: "Select an Approved account." },
    { key: "owner_id", label: "Sales owner", met: !!d.owner_id, message: "Select the sales owner." },
    ...classes
      .filter((c) => c.is_mandatory)
      .map((c) => ({ key: `cls:${c.id}`, label: c.name, met: !!d.classifications[c.id], message: `${c.name} is required.` })),
  ];
  if (opportunity) {
    if (!isEarlyStage(cfg, d.sub_stage_id))
      out.push({ key: "bant_need", label: "Specific requirement (Need)", met: !!d.bant_need.trim(), message: "From L2 an Opportunity needs a specific business requirement." });
    out.push(
      {
        key: "line_items",
        label: "What is being sold (with a value)",
        met: hasLineItems || (d.lines.length > 0 && d.lines.every((l) => !lineDraftProblem(l)) && draftTotal(d) > 0),
        message: "Complete each line (SBU, offering or product, description, value); the total must be more than 0.",
      }
    );
  }
  if (atStage.has("expected_close_date"))
    out.push({ key: "expected_close_date", label: `Expected close date${at}`, met: !!d.expected_close_date, message: `Mandatory at ${stage?.name}.` });
  if (atStage.has("business_category_id"))
    out.push({ key: "business_category_id", label: `Business category${at}`, met: !!d.business_category_id, message: `Mandatory at ${stage?.name}.` });
  if (isOverriding(cfg, d))
    out.push({
      key: "probability_justification",
      label: "Reason for the probability change",
      met: !!d.probability_justification.trim(),
      message: "Required when overriding the default probability.",
    });
  return out;
}

/** The sum of a new draft's lines (its estimated value). */
export const draftTotal = (d: Draft) => d.lines.reduce((a, l) => a + lineDraftValue(l), 0);

/** The same in USD, line by line at the record's rate (or what was typed over it). */
export const draftUsdTotal = (d: Draft, rate: number) =>
  d.lines.reduce((a, l) => a + (d.currency === "USD" ? lineDraftValue(l) : lineDraftUsd(l, rate)), 0);

/** The lines with their USD figures to be calculated again: the currency, and so the rate, changed. */
export const recalculated = (lines: LineDraft[]): LineDraft[] => lines.map((l) => ({ ...l, line_value_usd: null }));

/** Field errors: unmet requirements plus format checks. Empty = valid. */
export function validateDraft(d: Draft, ctx: RuleContext): Record<string, string> {
  const e: Record<string, string> = {};
  for (const r of requirements(d, ctx)) if (!r.met) e[r.key] = r.message;
  const p = Number(d.probability);
  if (d.probability === "" || !(p >= 0 && p <= 100)) e.probability = "Must be between 0 and 100.";
  if (d.contributors.some((c) => !c.user_id || !c.role_id)) e.contributors = "Select a person and a role for every contributor.";
  return e;
}

export function toPayload(d: Draft, cfg: ConfigBundle | undefined, classes: Classification[]): OpportunityPayload {
  const nul = (v: string) => (v.trim() ? v.trim() : null);
  return {
    name: d.name.trim(),
    account_id: d.account_id!,
    sub_stage_id: d.sub_stage_id,
    owner_id: d.owner_id,
    geography_id: nul(d.geography_id),
    region_id: nul(d.region_id),
    lead_type_id: nul(d.lead_type_id),
    lead_source_id: nul(d.lead_source_id),
    business_category_id: nul(d.business_category_id),
    currency: d.currency,
    probability: Number(d.probability),
    probability_justification: isOverriding(cfg, d) ? d.probability_justification.trim() : null,
    expected_close_date: nul(d.expected_close_date),
    next_step: nul(d.next_step),
    next_follow_up_date: nul(d.next_follow_up_date),
    description: nul(d.description),
    bant_budget: nul(d.bant_budget),
    bant_authority: nul(d.bant_authority),
    bant_need: nul(d.bant_need),
    bant_timeline: nul(d.bant_timeline),
    qualification_remarks: nul(d.qualification_remarks),
    classifications: Object.fromEntries(classes.map((c) => [c.id, d.classifications[c.id] || null])),
    contributors: d.contributors,
    line_items: d.lines.map(toLineInput),
  };
}
