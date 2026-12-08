import type { ExportColumn } from "@/lib/export";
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

export const TASK_EXPORT_COLUMNS: ExportColumn<Task>[] = [
  { header: "ID", value: (t) => t.code },
  { header: "Task", value: (t) => t.title },
  { header: "Account", value: (t) => t.account_name },
  { header: "Related to", value: (t) => t.record_label },
  { header: "From activity", value: (t) => t.source_activity_label },
  { header: "Assigned to", value: (t) => t.assignee_name },
  { header: "Assigned by", value: (t) => t.assigned_by_name },
  { header: "Due", value: (t) => t.due_date },
  { header: "Status", value: (t) => t.status },
  { header: "Days overdue", value: (t) => t.days_overdue },
  { header: "Completed on", value: (t) => t.completed_at?.slice(0, 10) },
  { header: "Outcome / reason", value: (t) => t.closing_note },
];
