"use client";

import * as React from "react";

import { LoadingState, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useDraft, useDraftItemSaved, type Capture } from "@/lib/api/agents";
import { usePageBanner } from "@/stores/page-banner";

// "Complete in CRMpulse" (docs/AI_AGENTS.md 6.7): a create form opened with ?draft=<id>&item=<key> starts with what the
// draft holds, saves as always, and then tells the draft which record it became.

export type DraftRef = { draft?: string; item?: string };
export type DraftPrefill = {
  /** The item's create payload; references to other items are their saved ids, or left out. */
  values: Record<string, unknown>;
  onSaved: (recordId: string) => void;
};

function resolved(value: unknown, draft: Capture): unknown {
  if (typeof value === "string" && value.startsWith("item:")) return draft.items.find((i) => i.key === value.slice(5))?.record?.id ?? null;
  if (Array.isArray(value)) return value.map((v) => resolved(v, draft));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolved(v, draft)]));
  return value;
}

/** Loads the draft item before the form mounts, so the form reads it once. Without a draft it only renders the form. */
export function WithDraft({ source, children }: { source?: DraftRef; children: (prefill?: DraftPrefill) => React.ReactNode }) {
  const id = source?.item ? source.draft : undefined;
  const draft = useDraft(id);
  const saved = useDraftItemSaved();
  const banner = usePageBanner();
  // What the form started with: a refetch while it is being filled in must not change it.
  const [first, setFirst] = React.useState<Capture | null>(null);
  if (draft.data && !first) setFirst(draft.data);
  if (!id) return children();
  if (draft.isError && !first)
    return (
      <ScreenState>
        <QueryErrorState error={draft.error} onRetry={() => draft.refetch()} />
      </ScreenState>
    );
  if (!first)
    return (
      <ScreenState>
        <LoadingState />
      </ScreenState>
    );
  const item = first.items.find((i) => i.key === source?.item && i.status !== "saved");
  if (!item) return children(); // already saved: an empty form, not a second copy
  return children({
    values: resolved(item.payload, first) as Record<string, unknown>,
    onSaved: (recordId) =>
      saved.mutate(
        { id, item_key: item.key, record_id: recordId },
        { onError: () => banner.showWarning("Saved, but the draft still lists it. Cancel it under My drafts.") },
      ),
  });
}

/** Form state with the draft's values over the form's own defaults; keys the form doesn't have are ignored. */
export function fillForm<T extends object>(form: T, values: Record<string, unknown> | undefined): T {
  if (!values) return form;
  const out = { ...form } as Record<string, unknown>;
  for (const [key, value] of Object.entries(values)) {
    if (!(key in out) || value === null || value === undefined) continue;
    const now = out[key];
    if (Array.isArray(now)) continue;
    if (now !== null && typeof now === "object") out[key] = { ...now, ...(value as object) };
    else out[key] = typeof now === "boolean" ? !!value : String(value);
  }
  return out as T;
}

export type DraftContacts = { contact_id: string }[];

/** The people named in the text: the forms have no field for them, so they are sent along with the new record. */
export const draftContacts = (prefill?: DraftPrefill): { contacts?: DraftContacts } => {
  const list = ((prefill?.values.contacts as DraftContacts | undefined) ?? []).filter((c) => c.contact_id);
  return list.length ? { contacts: list } : {};
};
