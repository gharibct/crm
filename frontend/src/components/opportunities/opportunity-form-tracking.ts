import { lookupLabel, type ConfigBundle } from "@/lib/api/config";
import type { OpportunityPayload } from "@/lib/api/opportunities";
import { classificationValueName, type Classification, type SalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { toLineInput } from "./line-items-editor";
import { draftTotal, toPayload, type Draft } from "./opportunity-form-model";

// Edit page change tracking: which fields differ from the saved record, how to show
// an old / new value, and the PATCH that sends only what changed (decision
// 2026-11-03, redesign: changed-field markers, "What you changed").

type Key = Exclude<keyof Draft, "classifications" | "contributors" | "lines" | "currency" | "main_status" | "sub_stage_id" | "closure_remarks">;

const FIELDS: [Key, string][] = [
  ["name", "Name"],
  ["account_id", "Account"],
  ["owner_id", "Sales owner"],
  ["expected_close_date", "Expected close"],
  ["probability", "Probability"],
  ["probability_justification", "Probability reason"],
  ["next_step", "Next step"],
  ["next_follow_up_date", "Follow-up date"],
  ["bant_need", "Need"],
  ["bant_budget", "Budget"],
  ["bant_authority", "Authority"],
  ["bant_timeline", "Timeline"],
  ["qualification_remarks", "Qualification remarks"],
  ["lead_type_id", "Lead type"],
  ["lead_source_id", "Lead source"],
  ["business_category_id", "Business category"],
  ["geography_id", "Geography"],
  ["region_id", "Region"],
  ["description", "Description"],
];

const contributorKey = (d: Draft) =>
  JSON.stringify([...d.contributors].map((c) => `${c.user_id}:${c.role_id}`).sort());

/** Comparable raw value of a tracked key ("cls:<id>" for a classification). */
export function rawValue(d: Draft, key: string): string {
  if (key.startsWith("cls:")) return d.classifications[key.slice(4)] ?? "";
  if (key === "contributors") return contributorKey(d);
  if (key === "line_items") return JSON.stringify(d.lines.map(toLineInput));
  if (key === "probability") return d.probability === "" ? "" : String(Number(d.probability));
  return ((d as Record<string, unknown>)[key] as string | null | undefined)?.toString().trim() ?? "";
}

export type Change = { key: string; label: string };

/** Changed fields: the opportunity lines, the fixed fields, each classification, contributors. */
export function changedFields(original: Draft, d: Draft, classes: Classification[]): Change[] {
  const keys: Change[] = [
    { key: "line_items", label: "Opportunity lines" },
    ...FIELDS.map(([key, label]) => ({ key, label })),
    ...classes.map((c) => ({ key: `cls:${c.id}`, label: c.name })),
    { key: "contributors", label: "Contributors" },
  ];
  return keys.filter((k) => rawValue(original, k.key) !== rawValue(d, k.key));
}

export type DisplayContext = {
  cfg: ConfigBundle;
  structure: SalesStructure;
  userName: (id: string) => string;
  accountName: (id: string) => string;
};

/** Human-readable value of a tracked key for "Was …" and the before → after list. */
export function displayValue(d: Draft, key: string, ctx: DisplayContext): string {
  const raw = rawValue(d, key);
  const notSet = "Not set";
  if (key.startsWith("cls:")) return raw ? classificationValueName(ctx.structure, raw) : notSet;
  switch (key) {
    case "contributors":
      return d.contributors.length ? `${d.contributors.length} contributor${d.contributors.length === 1 ? "" : "s"}` : "None";
    case "line_items":
      return `${d.lines.length} line${d.lines.length === 1 ? "" : "s"} · ${formatMoney(draftTotal(d), d.currency, false)}`;
    case "account_id":
      return raw ? ctx.accountName(raw) : notSet;
    case "owner_id":
      return raw ? ctx.userName(raw) : notSet;
    case "probability":
      return raw ? `${raw}%` : notSet;
    case "expected_close_date":
    case "next_follow_up_date":
      return raw ? formatDayMonYear(raw) : notSet;
    case "lead_type_id":
    case "lead_source_id":
    case "business_category_id":
      return raw ? lookupLabel(ctx.cfg, raw) : notSet;
    case "geography_id":
      return raw ? ctx.structure.geographies.find((g) => g.id === raw)?.name ?? raw : notSet;
    case "region_id":
      return raw ? ctx.structure.regions.find((r) => r.id === raw)?.name ?? raw : notSet;
    default:
      return raw || "Empty";
  }
}

export type OpportunityPatch = Partial<Omit<OpportunityPayload, "main_status" | "sub_stage_id">> & {
  owner_change_reason?: string;
  /** The day the new owner takes over (empty = today); services/ownership.py. */
  owner_effective_date?: string;
};

/** Only the changed fields (the API forbids unknown ones and audits each change). */
export function buildPatch(
  d: Draft,
  changes: Change[],
  cfg: ConfigBundle,
  classes: Classification[],
  ownerReason: string,
  ownerFrom = ""
): OpportunityPatch {
  const full = toPayload(d, cfg, classes);
  const patch: OpportunityPatch = {};
  const put = <K extends keyof OpportunityPatch>(k: K, v: OpportunityPatch[K]) => {
    patch[k] = v;
  };
  for (const { key } of changes) {
    if (key.startsWith("cls:")) put("classifications", full.classifications);
    else if (key === "contributors") put("contributors", full.contributors);
    else if (key === "line_items") put("line_items", full.line_items);
    else if (key === "probability" || key === "probability_justification") {
      put("probability", full.probability);
      put("probability_justification", full.probability_justification);
    } else put(key as keyof OpportunityPatch, full[key as keyof OpportunityPayload] as never);
  }
  if (changes.some((c) => c.key === "owner_id")) {
    put("owner_change_reason", ownerReason.trim());
    if (ownerFrom) put("owner_effective_date", ownerFrom);
  }
  return patch;
}
