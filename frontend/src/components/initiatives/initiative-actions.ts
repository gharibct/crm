import type { Initiative } from "@/lib/api/initiatives";

// Why each detail-page action is unavailable for an initiative (null = available).
// One place for these rules so buttons, menu items and cards agree. They mirror the
// API (services/initiatives.py: can_edit, lock_reason); the API stays the authority.

export type InitiativeActionKey =
  | "edit"
  | "changeStage"
  | "hold"
  | "resume"
  | "discontinue"
  | "split"
  | "followOn"
  | "createOrder"
  | "lineItems"
  | "contacts";

export type ActionReasons = Record<InitiativeActionKey, string | null>;

const VIEW_ONLY = "You can view this initiative but not change it.";

export function initiativeActionReasons(si: Initiative): ActionReasons {
  const closed = si.stage_type !== "open";
  const disposed = !!si.disposition;
  // Order matters: the first rule that applies is the one users need to act on.
  const progress =
    !si.can_edit
      ? VIEW_ONLY
      : closed
        ? `${si.sub_stage_name} initiatives can't be reopened or changed.`
        : disposed
          ? `Discontinued (${si.disposition}) initiatives are read-only.`
          : si.account_status === "Inactive"
            ? "The account is Inactive: reactivate it first."
            : null;

  return {
    // Decision 2026-11-03 (redesign): closed records are not edited from the detail page.
    edit: !si.can_edit
      ? VIEW_ONLY
      : closed
        ? "Closed initiatives can't be edited."
        : disposed
          ? `Discontinued (${si.disposition}) initiatives are read-only.`
          : null,
    changeStage: progress ?? (si.on_hold ? "Resume the initiative before changing its stage." : null),
    hold: progress,
    resume: progress,
    discontinue: progress ?? (si.main_status === "Opportunity" ? "Only Prospects and Leads can be discontinued." : null),
    split: progress,
    followOn: !si.can_edit ? VIEW_ONLY : si.is_open ? "Available once the initiative is closed." : null,
    createOrder: si.stage_type === "won" ? null : "Available once the initiative is Closed Won.",
    // Line items are not among the fields editable after closure (LOCKED_EDITABLE_FIELDS).
    lineItems: progress,
    // Contacts are not editable after closure either.
    contacts: progress,
  };
}
