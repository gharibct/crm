import type { Task } from "@/lib/api/engagement";

/** Why the Edit quick action is unavailable for a task (null = available). Mirrors the drawer and the API:
 *  closed tasks are final, the assigner (or their manager / leadership) edits, the assignee can progress. */
export function taskEditBlock(t: Task): string | null {
  if (t.locked_reason) return t.locked_reason;
  if (t.status === "Completed") return "Completed tasks are final.";
  if (t.status === "Cancelled") return "Cancelled tasks are final.";
  if (!t.can_edit && !t.can_progress) return "You can view this task but not change it.";
  return null;
}
