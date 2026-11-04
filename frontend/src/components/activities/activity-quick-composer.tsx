"use client";

import * as React from "react";

import { AccountCombo } from "@/components/forms/account-combo";
import { ChoiceChips } from "@/components/forms/choice-chips";
import { InitiativeCombo } from "@/components/forms/initiative-combo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { lookupsOf, useConfig } from "@/lib/api/config";
import type { ContextType } from "@/lib/api/engagement";
import { ActivityFormDrawer, type ActivityPreset } from "./activity-form-drawer";
import { activityTypeStyle } from "./activity-type-style";

// Review A9: the Activities page can still record something. Type, context and "what
// happened" are a head start only: Log opens the one shared Log activity drawer with them
// filled in, where the rest (when, who was there, purpose, follow-ups) is completed.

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
      initiative_id: contextType === "initiative" ? (contextId ?? undefined) : undefined,
      type_id: typeId ?? undefined,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <section aria-label="Log an activity" className="flex flex-col gap-2.5 rounded-xl border-2 border-brand bg-brand-wash px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold text-brand-dark">Log what happened</span>
        <ChoiceChips
          ariaLabel="Activity type"
          allowEmpty
          options={types.map((t) => ({ value: t.id, label: t.label, icon: activityTypeStyle(t.label).Icon }))}
          value={typeId}
          onChange={setTypeId}
        />
      </div>
      <form onSubmit={log} className="grid grid-cols-1 gap-2 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,2fr)_auto]">
        <NativeSelect
          aria-label="Log against"
          wrapperClassName="md:w-44"
          className="h-10 text-sm"
          value={contextType}
          onChange={(e) => {
            setContextType(e.target.value as ContextType);
            setContextId(null);
          }}
        >
          <option value="account">Account</option>
          <option value="initiative">Sales Initiative</option>
        </NativeSelect>
        <div key={`${contextType}-${round}`}>
          {contextType === "account" ? (
            <AccountCombo value={contextId} onChange={setContextId} />
          ) : (
            <InitiativeCombo value={contextId} onChange={setContextId} />
          )}
        </div>
        <Input aria-label="What happened" className="h-10" value={notes} placeholder="e.g. Called Layla about the proposal; she wants a demo next week" onChange={(e) => setNotes(e.target.value)} />
        <Button type="submit" size="lg" className="h-10">Log</Button>
      </form>
      <p className="text-xs text-brand-dark">Faster from the record itself: every initiative, account and contact has a Log activity button with the details already filled in.</p>
      <ActivityFormDrawer open={!!preset} activity={null} preset={preset ?? undefined} onSaved={reset} onClose={() => setPreset(null)} />
    </section>
  );
}
