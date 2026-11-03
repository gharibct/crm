import { requiredFields, stageById, type ConfigBundle, type MainStatus } from "@/lib/api/config";
import type { Contributor, Initiative, InitiativePayload } from "@/lib/api/initiatives";
import type { Classification } from "@/lib/api/sales-structure";

// Shared by the New Sales Initiative page and the Edit drawer: the draft, the
// required-field rules and the payload. The rules mirror the API (decision
// 2026-11-03: existing rules only, no new ones) and the API stays the authority:
// - always: name, Approved account, owner, every mandatory classification (SBU);
// - Opportunity: a specific requirement (BANT Need) and an estimated value
//   (422 QUALIFICATION_REQUIRED);
// - from the sub-stage an Administrator configured: expected close date, business
//   category, line items (Decision A10);
// - a probability different from the sub-stage default needs a justification.

export type InitiativePreset = { account_id?: string; account_name?: string; follow_on_of_id?: string; name?: string };

export type Draft = Record<
  | "name" | "main_status" | "sub_stage_id" | "currency" | "provisional_value" | "probability" | "probability_justification"
  | "expected_close_date" | "next_step" | "next_follow_up_date" | "description" | "bant_budget" | "bant_authority"
  | "bant_need" | "bant_timeline" | "qualification_remarks" | "lead_type_id" | "lead_source_id" | "business_category_id"
  | "geography_id" | "region_id" | "sales_team_id" | "closure_remarks",
  string
> & { account_id: string | null; owner_id: string | null; classifications: Record<string, string>; contributors: Contributor[] };

export function initialDraft(
  si: Initiative | null,
  preset: InitiativePreset | undefined,
  userId: string | undefined,
  firstStage: string,
  firstProb: number,
  mainStatus: MainStatus = "Prospect"
): Draft {
  const s = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    name: si?.name ?? preset?.name ?? "",
    account_id: si?.account_id ?? preset?.account_id ?? null,
    owner_id: si?.owner_id ?? userId ?? null,
    main_status: si?.main_status ?? mainStatus,
    sub_stage_id: si?.sub_stage_id ?? firstStage,
    currency: si?.currency ?? "USD",
    provisional_value: s(si?.provisional_value),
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
    sales_team_id: si?.sales_team_id ?? "",
    closure_remarks: si?.closure_remarks ?? "",
    classifications: { ...(si?.classifications ?? {}) },
    contributors: (si?.contributors ?? []).map((c) => ({ user_id: c.user_id, role_id: c.role_id })),
  };
}

export type RuleContext = {
  cfg: ConfigBundle | undefined;
  classes: Classification[];
  // Existing records with line items: their value is the line total, never "missing".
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
    { key: "name", label: "Initiative name", met: !!d.name.trim(), message: "Sales Initiative name is required." },
    { key: "account_id", label: "Approved account", met: !!d.account_id, message: "Select an Approved account." },
    { key: "owner_id", label: "Sales owner", met: !!d.owner_id, message: "Select the sales owner." },
    ...classes
      .filter((c) => c.is_mandatory)
      .map((c) => ({ key: `cls:${c.id}`, label: c.name, met: !!d.classifications[c.id], message: `${c.name} is required.` })),
  ];
  if (opportunity) {
    out.push(
      { key: "bant_need", label: "Specific requirement (Need)", met: !!d.bant_need.trim(), message: "An Opportunity needs a specific business requirement." },
      {
        key: "provisional_value",
        label: "Estimated value",
        met: hasLineItems || Number(d.provisional_value) > 0,
        message: "An Opportunity needs a preliminary estimated value.",
      }
    );
  }
  if (atStage.has("expected_close_date"))
    out.push({ key: "expected_close_date", label: `Expected close date${at}`, met: !!d.expected_close_date, message: `Mandatory at ${stage?.name}.` });
  if (atStage.has("business_category_id"))
    out.push({ key: "business_category_id", label: `Business category${at}`, met: !!d.business_category_id, message: `Mandatory at ${stage?.name}.` });
  if (atStage.has("line_items"))
    out.push({
      key: "line_items",
      label: `Line items${at}`,
      met: hasLineItems,
      message: `Line items are mandatory at ${stage?.name}: create it at an earlier sub-stage, add the line items, then change the stage.`,
    });
  if (isOverriding(cfg, d))
    out.push({
      key: "probability_justification",
      label: "Reason for the probability change",
      met: !!d.probability_justification.trim(),
      message: "Required when overriding the default probability.",
    });
  return out;
}

/** Field errors: unmet requirements plus format checks. Empty = valid. */
export function validateDraft(d: Draft, ctx: RuleContext): Record<string, string> {
  const e: Record<string, string> = {};
  for (const r of requirements(d, ctx)) if (!r.met) e[r.key] = r.message;
  const p = Number(d.probability);
  if (d.probability === "" || !(p >= 0 && p <= 100)) e.probability = "Must be between 0 and 100.";
  if (d.contributors.some((c) => !c.user_id || !c.role_id)) e.contributors = "Select a person and a role for every contributor.";
  return e;
}

export function toPayload(d: Draft, cfg: ConfigBundle | undefined, classes: Classification[]): InitiativePayload {
  const nul = (v: string) => (v.trim() ? v.trim() : null);
  return {
    name: d.name.trim(),
    account_id: d.account_id!,
    main_status: d.main_status as MainStatus,
    sub_stage_id: d.sub_stage_id,
    owner_id: d.owner_id,
    sales_team_id: nul(d.sales_team_id),
    geography_id: nul(d.geography_id),
    region_id: nul(d.region_id),
    lead_type_id: nul(d.lead_type_id),
    lead_source_id: nul(d.lead_source_id),
    business_category_id: nul(d.business_category_id),
    currency: d.currency,
    provisional_value: d.provisional_value ? Number(d.provisional_value) : null,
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
  };
}
