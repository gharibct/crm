import { cn } from "@/lib/utils";

// Keyword → tone lookup for severity/priority/status values — shared so every
// register/table across the app colors the same word the same way.
const TONE_MAP: Record<string, string> = {
  critical: "bg-danger-soft text-danger ring-danger/20",
  "very high": "bg-danger-soft text-danger ring-danger/20",
  high: "bg-orange-50 text-orange-700 ring-orange-200",
  major: "bg-orange-50 text-orange-700 ring-orange-200",
  medium: "bg-warning-soft text-warning ring-warning/20",
  minor: "bg-warning-soft text-warning ring-warning/20",
  low: "bg-success-soft text-success ring-success/20",
  "very low": "bg-success-soft text-success ring-success/20",

  active: "bg-success-soft text-success ring-success/20",
  inactive: "bg-line-soft text-ink-muted ring-slate-200",

  open: "bg-info-soft text-info ring-info/20",
  new: "bg-info-soft text-info ring-info/20",
  assigned: "bg-info-soft text-info ring-info/20",
  "in progress": "bg-info-soft text-info ring-info/20",
  "awaiting closure": "bg-warning-soft text-warning ring-warning/20",
  identified: "bg-info-soft text-info ring-info/20",
  "not started": "bg-line-soft text-ink-body ring-slate-200",
  "not submitted": "bg-danger-soft text-danger ring-danger/20",
  draft: "bg-line-soft text-ink-body ring-slate-200",
  "auto generated": "bg-violet-50 text-violet-700 ring-violet-200",
  "system generated": "bg-violet-50 text-violet-700 ring-violet-200",
  "draft - saved": "bg-warning-soft text-warning ring-warning/20",
  baselined: "bg-success-soft text-success ring-success/20",
  "not processed": "bg-line-soft text-ink-body ring-slate-200",
  processing: "bg-info-soft text-info ring-info/20",
  processed: "bg-success-soft text-success ring-success/20",
  excluded: "bg-line-soft text-ink-muted ring-slate-200",
  ongoing: "bg-success-soft text-success ring-success/20",
  hold: "bg-warning-soft text-warning ring-warning/20",
  "open only for billing": "bg-line-soft text-ink-body ring-slate-200",
  pending: "bg-warning-soft text-warning ring-warning/20",
  // Revenue projection rows (opportunity Revenue tab).
  projected: "bg-info-soft text-info ring-info/20",
  confirmed: "bg-warning-soft text-warning ring-warning/20",
  recognized: "bg-success-soft text-success ring-success/20",
  "pending approval": "bg-warning-soft text-warning ring-warning/20",
  "under amendment": "bg-violet-50 text-violet-700 ring-violet-200",
  "awaiting review": "bg-warning-soft text-warning ring-warning/20",
  "in review": "bg-info-soft text-info ring-info/20",
  returned: "bg-danger-soft text-danger ring-danger/20",
  monitoring: "bg-warning-soft text-warning ring-warning/20",
  "yet to be paid": "bg-warning-soft text-warning ring-warning/20",
  blocked: "bg-danger-soft text-danger ring-danger/20",
  "not met": "bg-danger-soft text-danger ring-danger/20",
  breached: "bg-red-100 text-red-800 ring-red-300",
  invalid: "bg-danger-soft text-danger ring-danger/20",
  "delayed payment": "bg-danger-soft text-danger ring-danger/20",
  resolved: "bg-success-soft text-success ring-success/20",
  completed: "bg-success-soft text-success ring-success/20",
  done: "bg-success-soft text-success ring-success/20",
  implemented: "bg-success-soft text-success ring-success/20",
  approved: "bg-success-soft text-success ring-success/20",
  rejected: "bg-danger-soft text-danger ring-danger/20",
  submitted: "bg-success-soft text-success ring-success/20",
  validated: "bg-success-soft text-success ring-success/20",
  met: "bg-success-soft text-success ring-success/20",
  "paid on time": "bg-success-soft text-success ring-success/20",
  closed: "bg-line-soft text-ink-body ring-slate-200",
  cancelled: "bg-line-soft text-ink-body ring-slate-200",

  // CRM V1 statuses
  unqualified: "bg-danger-soft text-danger ring-danger/20",
  "on hold": "bg-warning-soft text-warning ring-warning/20",
  mandatory: "bg-violet-50 text-violet-700 ring-violet-200",
  "system-defined": "bg-sky-50 text-sky-700 ring-sky-200",
  "user-defined": "bg-emerald-50 text-emerald-700 ring-emerald-200",
  fresh: "bg-warning-soft text-warning ring-warning/20",
  prospect: "bg-status-prospect-bg text-status-prospect-fg ring-status-prospect-fg/20",
  lead: "bg-status-lead-bg text-status-lead-fg ring-status-lead-fg/20",
  opportunity: "bg-status-opportunity-bg text-status-opportunity-fg ring-status-opportunity-fg/20",
  customer: "bg-success-soft text-success ring-success/20",
  dormant: "bg-line-soft text-ink-muted ring-slate-200",
  "not interested": "bg-line-soft text-ink-muted ring-slate-200",
  "closed won": "bg-status-won-bg text-status-won-fg ring-status-won-fg/20",
  "closed lost": "bg-status-lost-bg text-status-lost-fg ring-status-lost-fg/20",
  overdue: "bg-danger-soft text-danger ring-danger/20",
  current: "bg-info-soft text-info ring-info/20",
  historical: "bg-line-soft text-ink-body ring-slate-200",
};

export function StatusBadge({
  value,
  size = "sm",
}: {
  value: string;
  size?: "sm" | "lg";
}) {
  if (!value?.trim()) return <span className="text-slate-300">—</span>;
  const tone = TONE_MAP[value.trim().toLowerCase()] ?? "bg-line-soft text-ink-body ring-slate-200";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full font-semibold whitespace-nowrap ring-1",
        size === "lg" ? "px-4 py-1.5 text-sm" : "px-2.5 py-0.5 text-xs",
        tone
      )}
    >
      {value}
    </span>
  );
}
