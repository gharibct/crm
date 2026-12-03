import type { Opportunity } from "@/lib/api/opportunities";

// Why each detail-page action is unavailable for an opportunity (null = available).
// One place for these rules so buttons, menu items and cards agree. They mirror the
// API (services/opportunities.py: can_edit, lock_reason); the API stays the authority.

export type OpportunityActionKey =
  | "edit"
  | "changeStage"
  | "hold"
  | "resume"
  | "split"
  | "followOn"
  | "createOrder"
  | "lineItems"
  | "contacts"
  | "delivery"
  | "addWork"
  | "removeFile";

export type ActionReasons = Record<OpportunityActionKey, string | null>;

const VIEW_ONLY = "You can view this opportunity but not change it.";

export function opportunityActionReasons(si: Opportunity): ActionReasons {
  const closed = si.stage_type !== "open";
  // Order matters: the first rule that applies is the one users need to act on.
  const progress =
    !si.can_edit
      ? VIEW_ONLY
      : closed
        ? `${si.sub_stage_name} opportunities can't be reopened or changed.`
        : si.account_status === "Inactive"
          ? "The account is Inactive: reactivate it first."
          : null;

  // Once closed only attachments can be added, plus revenue after Closed Won (decision 2026-12-03; API:
  // services/opportunities.closed_reason). Lost also locks revenue (`delivery` below).
  const closedLock =
    si.stage_type === "won"
      ? `${si.sub_stage_name}: only revenue and attachments can be added.`
      : si.stage_type === "lost"
        ? `${si.sub_stage_name}: only attachments can be added.`
        : null;

  return {
    // Decision 2026-11-03 (redesign): closed records are not edited from the detail page.
    edit: !si.can_edit
      ? VIEW_ONLY
      : closed
        ? "Closed opportunities can't be edited."
        : null,
    changeStage: progress ?? (si.on_hold ? "Resume the opportunity before changing its stage." : null),
    hold: progress,
    resume: progress,
    split: progress,
    followOn: !si.can_edit ? VIEW_ONLY : si.is_open ? "Available once the opportunity is closed." : null,
    createOrder: si.stage_type === "won" ? null : "Available once the opportunity is Closed Won.",
    // Line items are not among the fields editable after closure (LOCKED_EDITABLE_FIELDS).
    lineItems: progress,
    // Contacts are not editable after closure either.
    contacts: progress,
    // Revenue stays editable after Closed Won, locked when lost or the account is Inactive (API:
    // services/opportunity_delivery.delivery_lock). Sale Items need L1 and lock at Closed Won (told by the API).
    delivery: !si.can_edit
      ? VIEW_ONLY
      : si.stage_type === "lost"
        ? `${si.sub_stage_name} opportunities can't change their revenue or sale items.`
        : si.account_status === "Inactive"
          ? "The account is Inactive: reactivate it first."
          : null,
    // New tasks and activities on the opportunity.
    addWork: closedLock,
    // Files on a closed opportunity (a won one's PO / Contract among them) can be added, never removed.
    removeFile: closedLock && `${si.sub_stage_name}: files can be added but not removed.`,
  };
}
