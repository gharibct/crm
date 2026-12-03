"use client";

import * as React from "react";

import { AccountCombo } from "@/components/forms/account-combo";
import { OpportunityCombo } from "@/components/forms/opportunity-combo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { lookupsOf, useConfig } from "@/lib/api/config";
import type { ContextType } from "@/lib/api/engagement";
import { cn } from "@/lib/utils";
import { ActivityFormDrawer, type ActivityPreset } from "./activity-form-drawer";
import { activityTypeStyle } from "./activity-type-style";

// "Log what happened" (UX blue-glass redesign, activities.html composer; review A9). Type, context and what
// happened are a head start only: Log opens the one shared Log activity drawer with them filled in, where the
// rest (when, who was there, purpose, follow-ups) is completed and the required fields are checked.

export function ActivityQuickComposer() {
  const cfg = useConfig().data;
  const types = lookupsOf(cfg, "ACTIVITY_TYPE");
  const [typeId, setTypeId] = React.useState<string | null>(null);
  const [contextType, setContextType] = React.useState<ContextType>("account");
  const [contextId, setContextId] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState("");
  const [preset, setPreset] = React.useState<ActivityPreset | null>(null);
  // Remounts the combo so it forgets its label after a reset.
  const [round, setRound] = React.useState(0);

  const reset = () => {
    setTypeId(null);
    setContextId(null);
    setNotes("");
    setRound((r) => r + 1);
  };
  const log = (e: React.FormEvent) => {
    e.preventDefault();
    setPreset({
      context_type: contextType,
      account_id: contextType === "account" ? (contextId ?? undefined) : undefined,
      opportunity_id: contextType === "opportunity" ? (contextId ?? undefined) : undefined,
      type_id: typeId ?? undefined,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <section aria-label="Log an activity" className="flex flex-col gap-3 rounded-card border border-glass-line bg-tint p-5 shadow-card sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <b className="basis-full text-md font-semibold text-ink">Log what happened</b>
        {types.map((t) => {
          const on = typeId === t.id;
          const { Icon } = activityTypeStyle(t.label);
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={on}
              onClick={() => setTypeId(on ? null : t.id)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-pill border px-3 text-xs font-medium transition-colors",
                on ? "border-brand bg-brand text-white" : "border-field-border bg-surface text-ink hover:border-table-header-border",
              )}
            >
              <Icon className="size-3.5 flex-none" aria-hidden />
              {t.label}
            </button>
          );
        })}
      </div>
      <form onSubmit={log} className="grid grid-cols-1 items-center gap-2 md:grid-cols-[160px_minmax(0,1fr)] xl:grid-cols-[180px_minmax(0,1fr)_minmax(0,2fr)_auto]">
        <NativeSelect
          aria-label="Log against"
          className="h-10 text-sm"
          value={contextType}
          onChange={(e) => {
            setContextType(e.target.value as ContextType);
            setContextId(null);
          }}
        >
          <option value="account">Account</option>
          <option value="opportunity">Sales opportunity</option>
        </NativeSelect>
        <div key={`${contextType}-${round}`} className="min-w-0">
          {contextType === "account" ? <AccountCombo value={contextId} onChange={setContextId} /> : <OpportunityCombo value={contextId} onChange={setContextId} />}
        </div>
        <Input
          aria-label="What happened"
          className="h-10 md:col-span-2 xl:col-span-1"
          value={notes}
          placeholder="e.g. Called Layla about the proposal; she wants a demo next week"
          onChange={(e) => setNotes(e.target.value)}
        />
        <Button type="submit" size="lg" className="h-10 justify-center md:col-span-2 xl:col-span-1">
          Log
        </Button>
      </form>
      <p className="text-xs text-ink-body">Tip: Log activity on any opportunity, account or contact fills in the details for you.</p>
      <ActivityFormDrawer open={!!preset} activity={null} preset={preset ?? undefined} onSaved={reset} onClose={() => setPreset(null)} />
    </section>
  );
}
