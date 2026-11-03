"use client";

import { FilteredCombo } from "@/components/forms/filtered-combo";
import { fetchAccount, fetchAccounts } from "@/lib/api/accounts";

// FilteredCombo wrapper for accounts: server-side search, never the full list.
export function AccountCombo({
  value,
  onChange,
  disabled,
  id,
  initialLabel,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  id?: string;
  initialLabel?: string;
}) {
  return (
    <FilteredCombo
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled}
      queryKey={["accounts", "combo"]}
      placeholder="Select account…"
      searchPlaceholder="Search accounts…"
      selectedItem={value && initialLabel ? { id: value, primary: initialLabel } : undefined}
      resolveSelected={async (accountId) => {
        const a = await fetchAccount(accountId);
        return { id: a.id, primary: a.name, secondary: a.city ?? undefined };
      }}
      fetchOptions={async ({ search, limit }) => {
        const page = await fetchAccounts(search, limit);
        return {
          items: page.items.map((a) => ({ id: a.id, primary: a.name, secondary: [a.industry, a.geography].filter(Boolean).join(" · ") })),
          total: page.total,
        };
      }}
    />
  );
}
