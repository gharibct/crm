"use client";

import { FilteredCombo } from "@/components/forms/filtered-combo";
import { fetchInitiative, fetchInitiatives } from "@/lib/api/initiatives";

// FilteredCombo wrapper for Sales Initiatives (server-side search, caller's scope).
export function InitiativeCombo({
  value,
  onChange,
  disabled,
  id,
  initialLabel,
  accountId,
  state,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  id?: string;
  initialLabel?: string;
  accountId?: string | null;
  /** e.g. "won" to offer Closed Won initiatives only. */
  state?: string;
}) {
  return (
    <FilteredCombo
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled}
      queryKey={["initiatives", "combo", accountId ?? "", state ?? ""]}
      placeholder="Select Sales Initiative…"
      searchPlaceholder="Search by ID, name or account…"
      selectedItem={value && initialLabel ? { id: value, primary: initialLabel } : undefined}
      resolveSelected={async (siId) => {
        const s = await fetchInitiative(siId);
        return { id: s.id, primary: `${s.code} · ${s.name}`, secondary: s.account_name };
      }}
      fetchOptions={async ({ search, limit }) => {
        const page = await fetchInitiatives(search, limit, { account_id: accountId ?? "", state: state ?? "" });
        return {
          items: page.items.map((s) => ({ id: s.id, primary: `${s.code} · ${s.name}`, secondary: s.account_name, tag: s.sub_stage_name })),
          total: page.total,
        };
      }}
    />
  );
}
