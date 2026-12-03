"use client";

import { FilteredCombo } from "@/components/forms/filtered-combo";
import { fetchUserById, fetchUserOptions, type UserType } from "@/lib/api/users";

// FilteredCombo wrapper for people (same control as AccountCombo: combo + filter button), for owner fields on
// entry forms. Server-side search over active users, never the full directory. ResourcePicker stays the
// compact picker for list/dashboard filter bars.
export function UserCombo({
  value,
  onChange,
  userType,
  permission,
  disabled,
  id,
  initialLabel,
  placeholder = "Select person…",
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  userType?: UserType;
  /** Only users whose role grants this permission (owner fields: the entity's create permission). */
  permission?: string;
  disabled?: boolean;
  id?: string;
  initialLabel?: string;
  placeholder?: string;
}) {
  return (
    <FilteredCombo
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled}
      queryKey={["users", "combo", userType ?? null, permission ?? null]}
      placeholder={placeholder}
      searchPlaceholder="Search by name or email…"
      selectedItem={value && initialLabel ? { id: value, primary: initialLabel } : undefined}
      resolveSelected={async (userId) => {
        const u = await fetchUserById(userId);
        return u ? { id: u.id, primary: u.full_name, secondary: u.job_title ?? u.email } : undefined;
      }}
      fetchOptions={async ({ search, limit }) => {
        const page = await fetchUserOptions({ search, limit, userType, permission });
        return {
          items: page.items.map((u) => ({
            id: u.id,
            primary: u.full_name,
            secondary: [u.job_title, u.email].filter(Boolean).join(" · "),
          })),
          total: page.total,
        };
      }}
    />
  );
}
