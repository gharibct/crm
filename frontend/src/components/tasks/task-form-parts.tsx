"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";

import { ChoiceChips } from "@/components/forms/choice-chips";
import { Input } from "@/components/ui/input";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useUsualAssignee } from "@/lib/api/engagement";
import { formatWeekdayDayMon, isoDaysFromToday, nextMondayIso } from "@/lib/format-date";

// Pieces shared by the Task drawer and the follow-up task inside the Log activity drawer
// (decision 2026-11-04): title templates, the usual-assignee suggestion and due presets.

/** Quick picks from the Administrator's "Task templates" list. Picking one sets the title. */
export function TaskTemplateChips({ title, onPick, disabled }: { title: string; onPick: (title: string) => void; disabled?: boolean }) {
  const templates = lookupsOf(useConfig().data, "TASK_TEMPLATE");
  if (!templates.length) return null;
  const chosen = templates.find((t) => t.label.toLowerCase() === title.trim().toLowerCase());
  return (
    <ChoiceChips
      ariaLabel="Task templates"
      options={templates.map((t) => ({ value: t.id, label: t.label }))}
      value={chosen?.id ?? null}
      onChange={(id) => {
        const t = templates.find((x) => x.id === id);
        if (t) onPick(t.label);
      }}
      disabled={disabled}
    />
  );
}

/** "Usually Neha Gupta · Assign": a suggestion from past tasks with this title, never applied by itself. */
export function UsualAssigneeHint({ title, assigneeId, onUse }: { title: string; assigneeId: string | null; onUse: (id: string, name: string) => void }) {
  const usual = useUsualAssignee(title).data;
  if (!usual || usual.user_id === assigneeId) return null;
  return (
    <button
      type="button"
      onClick={() => onUse(usual.user_id, usual.full_name)}
      className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-chip-bg px-2.5 py-0.5 text-xs font-semibold text-chip-fg hover:bg-chip-hover-bg"
      title={`${usual.full_name} had ${usual.task_count} tasks with this title in the last 180 days`}
    >
      <Sparkles className="size-3" /> Usually {usual.full_name} · Assign
    </button>
  );
}

type DueKey = "tomorrow" | "3d" | "week" | "pick";

function presetDates(): Record<Exclude<DueKey, "pick">, string> {
  return { tomorrow: isoDaysFromToday(1), "3d": isoDaysFromToday(3), week: nextMondayIso() };
}

/** Tomorrow / In 3 days / Next week / Pick a date, with the resulting date spelled out. */
export function DuePresets({ value, onChange, disabled, id }: { value: string; onChange: (iso: string) => void; disabled?: boolean; id?: string }) {
  const dates = presetDates();
  const matched = (Object.keys(dates) as (keyof typeof dates)[]).find((k) => dates[k] === value);
  const [picking, setPicking] = React.useState(!matched && !!value);
  const key: DueKey = picking || !matched ? "pick" : matched;
  return (
    <div className="space-y-2">
      <ChoiceChips<DueKey>
        ariaLabel="Due date"
        options={[
          { value: "tomorrow", label: "Tomorrow" },
          { value: "3d", label: "In 3 days" },
          { value: "week", label: "Next week" },
          { value: "pick", label: "Pick a date…" },
        ]}
        value={key}
        disabled={disabled}
        onChange={(k) => {
          if (!k) return;
          setPicking(k === "pick");
          if (k !== "pick") onChange(dates[k]);
        }}
      />
      {key === "pick" ? (
        <Input id={id} type="date" className="h-10 w-48" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label="Due date" />
      ) : null}
      {value ? <p className="text-xs text-ink-muted">Due {formatWeekdayDayMon(value)}</p> : null}
    </div>
  );
}
