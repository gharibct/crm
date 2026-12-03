"use client";

import { FilteredCombo } from "@/components/forms/filtered-combo";
import { byCode, useSalesStructure } from "@/lib/api/sales-structure";

// FilteredCombo wrapper for one classification's values (Service Offerings and Products run to hundreds, too many
// for a select). The values already come with the cached sales structure, so the search runs over that list;
// inactive values are offered only when already chosen (`current`).
export function ClassificationValueCombo({
  code,
  value,
  onChange,
  current,
  disabled,
  id,
  placeholder,
}: {
  code: string;
  value: string | null;
  onChange: (id: string | null) => void;
  current?: string | null;
  disabled?: boolean;
  id?: string;
  placeholder?: string;
}) {
  const structure = useSalesStructure().data;
  const cls = byCode(structure, code);
  const values = (cls?.values ?? []).filter((v) => v.is_active || v.id === current);
  const selected = value ? cls?.values.find((v) => v.id === value) : undefined;
  return (
    <FilteredCombo
      id={id}
      value={value}
      onChange={onChange}
      disabled={disabled || !cls}
      queryKey={["sales-structure", "values", code, current ?? "", values.length]}
      placeholder={placeholder ?? `Select ${cls?.name ?? "a value"}…`}
      searchPlaceholder="Search by name or code…"
      selectedItem={selected ? { id: selected.id, primary: selected.name } : undefined}
      fetchOptions={async ({ search, limit }) => {
        const term = search.trim().toLowerCase();
        const hits = values.filter((v) => !term || v.name.toLowerCase().includes(term) || v.code.toLowerCase().includes(term));
        return {
          items: hits.slice(0, limit).map((v) => ({ id: v.id, primary: v.name, secondary: v.is_active ? undefined : "Inactive" })),
          total: hits.length,
        };
      }}
    />
  );
}
