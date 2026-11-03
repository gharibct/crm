"use client";

import { FilteredCombo, type ComboItem } from "@/components/forms/filtered-combo";
import { NativeSelect } from "@/components/ui/native-select";
import { api, type Page } from "@/lib/api/client";
import { CONTEXT_LABELS, type ContextType } from "@/lib/api/engagement";

type Row = { id: string; [k: string]: unknown };

// One server-side search per context kind; the label mirrors the backend's
// context_label so a picked record reads the same everywhere.
const SOURCES: Record<ContextType, { path: string; toItem: (r: Row) => ComboItem }> = {
  opportunity: { path: "/opportunities", toItem: (r) => ({ id: r.id, primary: `${r.code} · ${r.name}`, secondary: String(r.account_name ?? "") }) },
  account: { path: "/accounts", toItem: (r) => ({ id: r.id, primary: String(r.name), secondary: String(r.city ?? "") }) },
  lead: { path: "/leads", toItem: (r) => ({ id: r.id, primary: `${r.name} · ${r.company}`, tag: String(r.status) }) },
  interest: { path: "/interests", toItem: (r) => ({ id: r.id, primary: String(r.title), secondary: String(r.account_name ?? "") }) },
};

/** "Which record is this about?": a kind selector plus a searchable record combo. */
export function ContextPicker({
  contextType,
  contextId,
  onChange,
  locked,
  initialLabel,
  allowNone,
}: {
  contextType: ContextType | null;
  contextId: string | null;
  onChange: (type: ContextType | null, id: string | null) => void;
  locked?: boolean;
  initialLabel?: string;
  allowNone?: boolean;
}) {
  const source = contextType ? SOURCES[contextType] : null;
  return (
    <div className="grid grid-cols-3 gap-2">
      <NativeSelect
        aria-label="Related to"
        value={contextType ?? ""}
        disabled={locked}
        onChange={(e) => onChange((e.target.value || null) as ContextType | null, null)}
      >
        {allowNone ? <option value="">Not linked</option> : null}
        {(Object.keys(CONTEXT_LABELS) as ContextType[]).map((t) => (
          <option key={t} value={t}>
            {CONTEXT_LABELS[t]}
          </option>
        ))}
      </NativeSelect>
      <div className="col-span-2">
        {source && contextType ? (
          <FilteredCombo
            key={contextType}
            value={contextId}
            onChange={(id) => onChange(contextType, id)}
            disabled={locked}
            queryKey={["context-picker", contextType]}
            placeholder={`Select ${CONTEXT_LABELS[contextType].toLowerCase()}…`}
            selectedItem={contextId && initialLabel ? { id: contextId, primary: initialLabel } : undefined}
            resolveSelected={async (id) => source.toItem(await api.get<Row>(`${source.path}/${id}`))}
            fetchOptions={async ({ search, limit }) => {
              const p = new URLSearchParams({ limit: String(limit) });
              if (search.trim()) p.set("search", search.trim());
              const page = await api.get<Page<Row>>(`${source.path}?${p.toString()}`);
              return { items: page.items.map(source.toItem), total: page.total };
            }}
          />
        ) : (
          <NativeSelect disabled aria-label="Record">
            <option>—</option>
          </NativeSelect>
        )}
      </div>
    </div>
  );
}
