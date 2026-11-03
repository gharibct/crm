"use client";

import { FilteredCombo } from "@/components/forms/filtered-combo";
import { fetchAccount, fetchAccounts } from "@/lib/api/accounts";

// FilteredCombo wrapper for accounts: server-side search, never the full list.
// `selectableOnly` restricts to Approved accounts (every transactional screen).
export function AccountCombo({
  value,
  onChange,
  disabled,
  id,
  initialLabel,
  selectableOnly = true,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  id?: string;
  initialLabel?: string;
  selectableOnly?: boolean;
}) {
  return (
    <FilteredCombo
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled}
      queryKey={["accounts", "combo", selectableOnly]}
      placeholder="Select account…"
      searchPlaceholder={selectableOnly ? "Search Approved accounts…" : "Search accounts…"}
      selectedItem={value && initialLabel ? { id: value, primary: initialLabel } : undefined}
      resolveSelected={async (accountId) => {
        const a = await fetchAccount(accountId);
        return { id: a.id, primary: a.name, secondary: a.code };
      }}
      fetchOptions={async ({ search, limit }) => {
        const page = await fetchAccounts(search, limit, selectableOnly);
        return {
          items: page.items.map((a) => ({
            id: a.id,
            primary: a.name,
            secondary: [a.code, a.geography_name, a.vertical_name].filter(Boolean).join(" · "),
            tag: a.account_status === "Approved" ? undefined : a.account_status,
          })),
          total: page.total,
        };
      }}
    />
  );
}
