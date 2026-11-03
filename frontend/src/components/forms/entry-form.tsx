"use client";

import * as React from "react";

import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, MandatoryBadge } from "./form-primitives";

export type FieldKind = "text" | "number" | "date" | "select" | "textarea";

export type FieldDef = {
  key: string;
  label: string;
  // Former column headers still accepted when importing (a renamed field keeps
  // working with files made before the rename).
  aliases?: readonly string[];
  kind: FieldKind;
  // Enum-style select: option value === option label.
  options?: readonly string[];
  // FK-backed select (e.g. a user picker): value is the referenced row's id,
  // label is its display name. Takes precedence over `options` when set.
  choices?: readonly { value: string; label: string }[];
  hint?: string;
  mandatory?: boolean;
  placeholder?: string;
  // Spans the full row when EntryFields is laid out in 2 columns.
  fullWidth?: boolean;
};

type ChangeEvent = React.ChangeEvent<
  HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
>;

// Declarative field-list engine backing every simple "New <Item>" form — a
// log's shape is just an array of FieldDefs; this renders and manages it so
// each log file only needs to state its fields (see components/items/ for the drawer-based pattern),
// not re-implement a form.
export function useEntryValues(initial: Record<string, string> = {}) {
  const [values, setValues] = React.useState<Record<string, string>>(initial);
  // Set one field directly — for programmatic changes (e.g. clearing a
  // dependent field when its parent changes), not driven by a DOM event.
  const setValue = (key: string, value: string) =>
    setValues((prev) => ({ ...prev, [key]: value }));
  const set = (key: string) => (e: ChangeEvent) => setValue(key, e.target.value);
  const reset = () => setValues({});
  // Bulk-populate from an existing row — used when editing a register entry.
  const load = (next: Record<string, string>) => setValues(next);
  return { values, set, setValue, reset, load };
}

// Edit-in-place state shared by every register: tracks which row (by
// id) is being edited, populating the entry form from it via `load` and
// clearing back to a blank form via `reset` on cancel.
export function useEditableEntry<T extends { id: string }>(
  load: (values: Record<string, string>) => void,
  reset: () => void,
  toValues: (item: T) => Record<string, string>
) {
  const [editingId, setEditingId] = React.useState<string | null>(null);

  const startEdit = (item: T) => {
    setEditingId(item.id);
    load(toValues(item));
  };

  const cancelEdit = () => {
    setEditingId(null);
    reset();
  };

  return { editingId, startEdit, cancelEdit };
}

function renderControl(
  def: FieldDef,
  value: string,
  onChange: (e: ChangeEvent) => void
) {
  switch (def.kind) {
    case "select":
      return (
        <NativeSelect id={def.key} value={value} onChange={onChange}>
          <option value="" disabled>
            Select…
          </option>
          {def.choices
            ? def.choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))
            : def.options?.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
        </NativeSelect>
      );
    case "textarea":
      return (
        <Textarea
          id={def.key}
          value={value}
          onChange={onChange}
          placeholder={def.placeholder}
        />
      );
    case "date":
      return (
        <Input
          id={def.key}
          type="date"
          value={value}
          onChange={onChange}
          className="h-11"
        />
      );
    case "number":
      return (
        <Input
          id={def.key}
          type="number"
          value={value}
          onChange={onChange}
          className="h-11"
        />
      );
    default:
      return (
        <Input
          id={def.key}
          value={value}
          onChange={onChange}
          placeholder={def.placeholder}
          className="h-11"
        />
      );
  }
}

export function EntryFields({
  defs,
  values,
  set,
  errors,
  trailing,
  trailingAfter,
  columns = 3,
}: {
  defs: FieldDef[];
  values: Record<string, string>;
  set: (key: string) => (e: ChangeEvent) => void;
  // Optional field-level validation messages, keyed by FieldDef.key — see
  // Field's own `error` prop. Undefined/omitted renders exactly as before.
  errors?: Record<string, string>;
  // Optional extra control(s) placed as the final cell(s) of the grid row,
  // i.e. immediately after the last non-textarea field (e.g. a ResourcePicker
  // that isn't part of the declarative FieldDef list).
  trailing?: React.ReactNode;
  // Key of the def to place `trailing` right after, instead of at the end of
  // the grid (which is where it goes when omitted).
  trailingAfter?: string;
  // 3 (default) for full-width panels; 1 or 2 for narrow containers like a
  // drawer (2 pairs fields up, `fullWidth` defs take a whole row).
  columns?: 1 | 2 | 3;
}) {
  const gridDefs = defs.filter((d) => d.kind !== "textarea");
  const textDefs = defs.filter((d) => d.kind === "textarea");

  return (
    <div className="flex flex-col gap-6">
      <div
        className={
          columns === 1
            ? "grid grid-cols-1 gap-y-6"
            : columns === 2
              ? "grid grid-cols-2 gap-x-4 gap-y-4"
              : "grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-3"
        }
      >
        {gridDefs.map((def) => (
          <React.Fragment key={def.key}>
            <Field
              label={def.label}
              htmlFor={def.key}
              hint={def.hint}
              badge={def.mandatory ? <MandatoryBadge /> : undefined}
              error={errors?.[def.key]}
              className={columns === 2 && def.fullWidth ? "col-span-2" : undefined}
            >
              {renderControl(def, values[def.key] ?? "", set(def.key))}
            </Field>
            {trailingAfter === def.key ? trailing : null}
          </React.Fragment>
        ))}
        {trailingAfter === undefined ? trailing : null}
      </div>
      {textDefs.map((def) => (
        <Field
          key={def.key}
          label={def.label}
          htmlFor={def.key}
          hint={def.hint}
          badge={def.mandatory ? <MandatoryBadge /> : undefined}
          error={errors?.[def.key]}
        >
          {renderControl(def, values[def.key] ?? "", set(def.key))}
        </Field>
      ))}
    </div>
  );
}

export function useIdCounter(prefix: string) {
  const counter = React.useRef(0);
  return React.useCallback(() => {
    counter.current += 1;
    return `${prefix}-${String(counter.current).padStart(4, "0")}`;
  }, [prefix]);
}
