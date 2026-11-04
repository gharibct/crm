"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import { useCreateTask } from "@/lib/api/engagement";
import { isoDaysFromToday, nextMondayIso } from "@/lib/format-date";
import { usePageBanner } from "@/stores/page-banner";
import { useSession } from "@/stores/session";

// Review T4: add a task without opening the drawer. Title, due (the drawer's presets) and
// assignee (you, unless changed); related records, details and the rest stay in the drawer.

type Due = "tomorrow" | "3d" | "week" | "pick";

function dueDate(due: Due, picked: string): string {
  if (due === "tomorrow") return isoDaysFromToday(1);
  if (due === "3d") return isoDaysFromToday(3);
  if (due === "week") return nextMondayIso();
  return picked;
}

export function TaskQuickAdd() {
  const me = useSession((s) => s.user);
  const create = useCreateTask();
  const banner = usePageBanner();
  const [title, setTitle] = React.useState("");
  const [due, setDue] = React.useState<Due>("tomorrow");
  const [picked, setPicked] = React.useState("");
  const [assignee, setAssignee] = React.useState<{ id: string | null; label?: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Remounts the picker so it shows "you" again after an add.
  const [round, setRound] = React.useState(0);
  const assigneeId = assignee ? assignee.id : (me?.id ?? null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const date = dueDate(due, picked);
    const problem = !title.trim() ? "Give the task a title." : !date ? "Pick a due date." : !assigneeId ? "Choose who does it." : null;
    setError(problem);
    if (problem) return;
    create.mutate(
      { title: title.trim(), due_date: date, assignee_id: assigneeId! },
      {
        onSuccess: (t) => {
          banner.showSuccess(`${t.code} added for ${t.assignee_name}.`);
          setTitle("");
          setAssignee(null);
          setRound((r) => r + 1);
        },
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not add the task."),
      }
    );
  };

  return (
    <form onSubmit={submit} aria-label="Quick add a task" className="rounded-xl border border-line bg-surface px-3.5 py-3">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,2fr)_auto_minmax(0,1fr)_auto]">
        <Input
          aria-label="New task"
          aria-invalid={!!error && !title.trim()}
          className="h-10"
          value={title}
          placeholder="Quick add: e.g. Send meeting minutes to Layla"
          onChange={(e) => setTitle(e.target.value)}
        />
        <div className="flex gap-2">
          <NativeSelect aria-label="Due" wrapperClassName="w-40" className="h-10 text-sm" value={due} onChange={(e) => setDue(e.target.value as Due)}>
            <option value="tomorrow">Due tomorrow</option>
            <option value="3d">In 3 days</option>
            <option value="week">Next week</option>
            <option value="pick">Pick a date…</option>
          </NativeSelect>
          {due === "pick" ? (
            <Input type="date" aria-label="Due date" className="h-10 w-40" min={isoDaysFromToday(0)} value={picked} onChange={(e) => setPicked(e.target.value)} />
          ) : null}
        </div>
        <ResourcePicker
          key={round}
          className="h-10"
          value={assigneeId}
          initialLabel={assignee ? assignee.label : me ? `${me.full_name} (you)` : undefined}
          onChange={(id) => setAssignee({ id })}
          placeholder="Assign to…"
        />
        <Button type="submit" size="lg" className="h-10" disabled={create.isPending}>
          {create.isPending ? <ButtonSpinner /> : <Plus className="size-4" />} Add
        </Button>
      </div>
      {error ? <p className="mt-1.5 text-xs text-danger" role="alert">{error}</p> : null}
    </form>
  );
}
