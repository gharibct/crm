"use client";

import { FilteredCombo } from "@/components/forms/filtered-combo";
import { fetchLead, fetchLeads } from "@/lib/api/leads";

// FilteredCombo wrapper for Leads (server-side search, caller's scope). Offers open leads unless `status` says
// otherwise: activities and tasks are logged against leads still being qualified.
export function LeadCombo({
  value,
  onChange,
  disabled,
  id,
  initialLabel,
  accountId,
  status = "open",
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  id?: string;
  initialLabel?: string;
  accountId?: string | null;
  status?: string;
}) {
  return (
    <FilteredCombo
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled}
      queryKey={["leads", "combo", accountId ?? "", status]}
      placeholder="Select Lead…"
      searchPlaceholder="Search by ID, name or account…"
      selectedItem={value && initialLabel ? { id: value, primary: initialLabel } : undefined}
      resolveSelected={async (leadId) => {
        const x = await fetchLead(leadId);
        return { id: x.id, primary: `${x.code} · ${x.name}`, secondary: x.account_name };
      }}
      fetchOptions={async ({ search, limit }) => {
        const page = await fetchLeads(search, limit, { account_id: accountId ?? "", status });
        return {
          items: page.items.map((x) => ({ id: x.id, primary: `${x.code} · ${x.name}`, secondary: x.account_name, tag: x.sub_stage_name })),
          total: page.total,
        };
      }}
    />
  );
}
