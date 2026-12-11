"use client";

import { Field } from "@/components/forms/form-primitives";
import { NativeSelect } from "@/components/ui/native-select";
import { flowsOf, type ConfigBundle, type MainStatus } from "@/lib/api/config";

/** Stage flow picker (decision 2026-12-11): the active flows of a Main Status, the default first. Renders nothing
 *  while there is only one flow to choose, so screens look as before until an Administrator adds a second. */
export function FlowSelect({
  cfg,
  status,
  value,
  onChange,
  id,
  label = "Stage flow",
  hint,
  keep,
}: {
  cfg: ConfigBundle | undefined;
  status: MainStatus;
  value: string | null;
  onChange: (flowId: string) => void;
  id: string;
  label?: string;
  hint?: string;
  /** A flow to list even when inactive (the record's current one). */
  keep?: string | null;
}) {
  const flows = flowsOf(cfg, status, { includeInactive: true }).filter((f) => f.is_active || f.id === keep);
  if (flows.length < 2) return null;
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <NativeSelect id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {flows.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
            {f.is_default ? " (default)" : ""}
            {f.is_active ? "" : " (inactive)"}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}
