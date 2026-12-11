import { MAIN_STATUSES, type ConfigBundle, type SubStage } from "@/lib/api/config";
import type { Opportunity } from "@/lib/api/opportunities";

// "Next steps" per sub-stage on the opportunity detail page (decision 2026-11-03,
// redesign; wording approved as designed, see docs/REQUIREMENTS.md). Keyed by the
// seeded sub-stage NAME: a renamed or added sub-stage simply shows no steps.
//
// A step's `check` ticks it from the record's own data. Steps without a check (things
// done outside the system, like booking a meeting) are plain guidance; nothing is
// stored, so the card always reflects the record.

export type StepFacts = {
  si: Opportunity;
  // Undefined while the related query is loading (the step then shows as not done).
  contactCount?: number;
  orderCount?: number;
};

type StepDef = { label: string; hint: string; check?: (f: StepFacts) => boolean };

const has = (v: string | null | undefined) => !!v?.trim();
const followUp = (f: StepFacts) => !!f.si.next_follow_up_date;
const need = (f: StepFacts) => has(f.si.bant_need);
const contributors = (f: StepFacts) => f.si.contributors.length > 0;

const STEPS: Record<string, StepDef[]> = {
  Identified: [
    { label: "Research the account", hint: "Map stakeholders and current vendors" },
    { label: "Make first contact", hint: "Log the outreach as an activity" },
    { label: "Set a follow-up date", hint: "So it shows in the owner’s tasks", check: followUp },
  ],
  "Initial Contact": [
    { label: "Book a discovery call", hint: "Get a response from the client" },
    { label: "Add client contacts", hint: "At least one named contact", check: (f) => (f.contactCount ?? 0) > 0 },
    { label: "Set a follow-up date", hint: "Keep the conversation warm", check: followUp },
  ],
  Engaged: [
    { label: "Capture the client’s need", hint: "What problem they want solved", check: need },
    { label: "Identify the decision maker", hint: "Add them as a contact" },
    { label: "Convert to lead", hint: "Moves the record to Lead · Active Dialogue" },
  ],
  "Active Dialogue": [
    { label: "Confirm the requirement", hint: "Write it in Need / requirement", check: need },
    { label: "Book a qualification meeting", hint: "With the budget holder" },
    { label: "Log the latest activity", hint: "Meeting or call notes" },
  ],
  Qualification: [
    {
      label: "Complete BANT",
      hint: "Budget, Authority, Need and Timeline",
      check: (f) => [f.si.bant_budget, f.si.bant_authority, f.si.bant_need, f.si.bant_timeline].every(has),
    },
    { label: "Estimate the value", hint: "Needed for the pipeline", check: (f) => f.si.estimated_value > 0 },
    { label: "Set the expected close date", hint: "Drives the quarterly forecast", check: (f) => !!f.si.expected_close_date },
  ],
  Qualified: [
    { label: "Convert to opportunity", hint: "Starts at Opportunity Identification · L3" },
    { label: "Add line items", hint: "Offering, quantity and price", check: (f) => f.si.line_item_count > 0 },
    { label: "Assign contributors", hint: "Pre-sales and delivery support", check: contributors },
  ],
  "Opportunity Identification": [
    { label: "Define the scope", hint: "What is in and out" },
    { label: "Schedule the client meeting", hint: "Scope discussion with stakeholders" },
    { label: "Add contributors", hint: "Pre-sales or solution architect", check: contributors },
  ],
  "Client Meeting / Scope Discussion": [
    { label: "Document requirements", hint: "Attach meeting notes" },
    { label: "Agree the solution approach", hint: "With the client and pre-sales" },
    { label: "Book the next meeting", hint: "Keep momentum" },
  ],
  "Solution Development": [
    { label: "Build the solution and estimate", hint: "Effort, timeline and cost" },
    { label: "Hold an internal review", hint: "Delivery and pre-sales sign-off" },
    { label: "Confirm the pricing approach", hint: "Fixed price, T and M, or managed" },
  ],
  "Proposal Preparation": [
    { label: "Prepare proposal and commercials", hint: "Attach the draft" },
    { label: "Get internal approval", hint: "Pricing and margin sign-off" },
    { label: "Set the submission date", hint: "Agree it with the client" },
  ],
  "Proposal Submission": [
    { label: "Submit the proposal", hint: "Attach the final version" },
    { label: "Schedule a walkthrough", hint: "Present it to the client" },
    { label: "Answer clarifications", hint: "Log questions and responses" },
  ],
  "Commercial Negotiation": [
    { label: "Agree final price and terms", hint: "Record the agreed value" },
    { label: "Get discount approvals", hint: "If below standard margin" },
    { label: "Confirm the decision date", hint: "Update expected close" },
  ],
  "Contract Finalization": [
    { label: "Complete legal review", hint: "MSA, SOW and redlines" },
    { label: "Get the contract signed", hint: "Attach the signed copy" },
    { label: "Prepare the delivery handover", hint: "Kick-off date and team" },
  ],
  "Closed Won": [
    { label: "Create the customer order", hint: "Hand over to delivery and billing", check: (f) => (f.orderCount ?? 0) > 0 },
    { label: "Record why we won", hint: "Closure remarks are empty", check: (f) => has(f.si.closure_remarks) },
    { label: "Plan a follow-on opportunity", hint: "Support, extensions or next phase" },
  ],
  "Closed Lost": [
    { label: "Record the loss reason", hint: "Feeds Loss Reason Analysis", check: (f) => !!f.si.loss_reason_id },
    { label: "Note the competitor and price", hint: "If lost to competitor" },
    { label: "Set a nurture follow-up", hint: "Revisit the account later" },
  ],
};

export type ResolvedStep = { label: string; hint: string; done?: boolean };

/** The approved step labels for a sub-stage, e.g. as Next step quick picks on the New page. */
export function stepLabelsFor(stage: SubStage | undefined): string[] {
  if (!stage) return [];
  return (STEPS[stage.name] ?? (stage.stage_type === "won" ? STEPS["Closed Won"] : [])).map((d) => d.label);
}

/** The steps for the record's current sub-stage. A won stage without its own entry
 *  (e.g. "Closed Won – Extension") uses the Closed Won steps. */
export function nextStepsFor(stage: SubStage | undefined, facts: StepFacts): ResolvedStep[] {
  if (!stage) return [];
  const defs = STEPS[stage.name] ?? (stage.stage_type === "won" ? STEPS["Closed Won"] : []);
  return defs.map((d) => ({ label: d.label, hint: d.hint, done: d.check ? d.check(facts) : undefined }));
}

/** The sub-stage that follows `current` in the overall order (Main Status, then
 *  configured order, ending in Closed Won); undefined once closed. */
export function nextStageAfter(cfg: ConfigBundle | undefined, current: SubStage | undefined): SubStage | undefined {
  if (!cfg || !current || current.stage_type !== "open") return undefined;
  const rank = (s: SubStage) => MAIN_STATUSES.indexOf(s.main_status);
  const active = cfg.sub_stages.filter((s) => s.is_active || s.id === current.id);
  // Within the record's stage flow (decision 2026-12-11): the server gives every open stage its flow.
  const open = active
    .filter((s) => s.stage_type === "open" && s.flow_id === current.flow_id)
    .sort((a, b) => rank(a) - rank(b) || a.sort_order - b.sort_order);
  const won = active.filter((s) => s.stage_type === "won").sort((a, b) => a.sort_order - b.sort_order)[0];
  const order = [...open, ...(won ? [won] : [])];
  return order[order.findIndex((s) => s.id === current.id) + 1];
}
