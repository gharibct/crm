"use client";

import { FilteredCombo } from "@/components/forms/filtered-combo";
import { fetchOpportunity, fetchOpportunities } from "@/lib/api/opportunities";

// FilteredCombo wrapper for Opportunities (server-side search, caller's scope).
export function OpportunityCombo({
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
  /** e.g. "won" to offer Closed Won opportunities only. */
  state?: string;
}) {
  return (
    <FilteredCombo
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled}
      queryKey={["opportunities", "combo", accountId ?? "", state ?? ""]}
      placeholder="Select Opportunity…"
      searchPlaceholder="Search by ID, name or account…"
      selectedItem={value && initialLabel ? { id: value, primary: initialLabel } : undefined}
      resolveSelected={async (siId) => {
        const s = await fetchOpportunity(siId);
        return { id: s.id, primary: `${s.code} · ${s.name}`, secondary: s.account_name };
      }}
      fetchOptions={async ({ search, limit }) => {
        const page = await fetchOpportunities(search, limit, { account_id: accountId ?? "", state: state ?? "" });
        return {
          items: page.items.map((s) => ({ id: s.id, primary: `${s.code} · ${s.name}`, secondary: s.account_name, tag: s.sub_stage_name })),
          total: page.total,
        };
      }}
    />
  );
}
