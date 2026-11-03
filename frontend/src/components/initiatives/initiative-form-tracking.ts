import { lookupLabel, type ConfigBundle } from "@/lib/api/config";
import type { InitiativePayload } from "@/lib/api/initiatives";
import { classificationValueName, type Classification, type SalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { toPayload, type Draft } from "./initiative-form-model";

// Edit page change tracking: which fields differ from the saved record, how to show
// an old / new value, and the PATCH that sends only what changed (decision
// 2026-11-03, redesign: changed-field markers, "What you changed").

type Key = Exclude<keyof Draft, "classifications" | "contributors" | "main_status" | "sub_stage_id" | "closure_remarks">;

const FIELDS: [Key, string][] = [
  ["name", "Name"],
  ["account_id", "Account"],
  ["owner_id", "Sales owner"],
  ["provisional_value", "Estimated value"],
  ["currency", "Currency"],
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
  ["sales_team_id", "Sales team"],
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
  if (key === "probability") return d.probability === "" ? "" : String(Number(d.probability));
  if (key === "provisional_value") return d.provisional_value === "" ? "" : String(Number(d.provisional_value));
  return ((d as Record<string, unknown>)[key] as string | null | undefined)?.toString().trim() ?? "";
}

export type Change = { key: string; label: string };

/** Changed fields in form order: the fixed fields, each classification, contributors. */
export function changedFields(original: Draft, d: Draft, classes: Classification[]): Change[] {
  const keys: Change[] = [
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
    case "account_id":
      return raw ? ctx.accountName(raw) : notSet;
    case "owner_id":
      return raw ? ctx.userName(raw) : notSet;
    case "provisional_value":
      return raw ? formatMoney(Number(raw), d.currency, false) : notSet;
    case "probability":
      return raw ? `${raw}%` : notSet;
    case "expected_close_date":
    case "next_follow_up_date":
      return raw ? formatDayMonYear(raw) : notSet;
    case "lead_type_id":
    case "lead_source_id":
    case "business_category_id":
      return raw ? lookupLabel(ctx.cfg, raw) : notSet;
    case "sales_team_id":
      return raw ? ctx.structure.teams.find((t) => t.id === raw)?.name ?? raw : "Automatic";
    case "geography_id":
      return raw ? ctx.structure.geographies.find((g) => g.id === raw)?.name ?? raw : notSet;
    case "region_id":
      return raw ? ctx.structure.regions.find((r) => r.id === raw)?.name ?? raw : notSet;
    default:
      return raw || "Empty";
  }
}

export type InitiativePatch = Partial<Omit<InitiativePayload, "main_status" | "sub_stage_id">> & { owner_change_reason?: string };

/** Only the changed fields (the API forbids unknown ones and audits each change). */
export function buildPatch(
  d: Draft,
  changes: Change[],
  cfg: ConfigBundle,
  classes: Classification[],
  ownerReason: string
): InitiativePatch {
  const full = toPayload(d, cfg, classes);
  const patch: InitiativePatch = {};
  const put = <K extends keyof InitiativePatch>(k: K, v: InitiativePatch[K]) => {
    patch[k] = v;
  };
  for (const { key } of changes) {
    if (key.startsWith("cls:")) put("classifications", full.classifications);
    else if (key === "contributors") put("contributors", full.contributors);
    else if (key === "probability" || key === "probability_justification") {
      put("probability", full.probability);
      put("probability_justification", full.probability_justification);
    } else put(key as keyof InitiativePatch, full[key as keyof InitiativePayload] as never);
  }
  if (changes.some((c) => c.key === "owner_id")) put("owner_change_reason", ownerReason.trim());
  return patch;
}
