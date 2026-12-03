import type { TaskStatus } from "@/lib/api/engagement";
import { cn } from "@/lib/utils";

// Task status chip (UX blue-glass redesign `.sb`), shared by the Tasks table and the task panel.

const TONE: Record<TaskStatus, string> = {
  "Not Started": "bg-brand-wash text-ink-body",
  "In Progress": "bg-status-opportunity-bg text-status-opportunity-fg",
  Completed: "bg-success-soft text-success",
  Cancelled: "bg-field-disabled-bg text-ink-muted",
};
const LABEL: Record<TaskStatus, string> = {
  "Not Started": "Not started",
  "In Progress": "In progress",
  Completed: "Completed",
  Cancelled: "Cancelled",
};

export function TaskStatusChip({ status }: { status: TaskStatus }) {
  return (
    <span className={cn("inline-flex h-5 items-center rounded-badge px-[7px] text-2xs font-semibold whitespace-nowrap", TONE[status])}>{LABEL[status]}</span>
  );
}
