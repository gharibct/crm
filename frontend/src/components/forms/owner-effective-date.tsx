"use client";

import { DateField } from "@/components/forms/date-field";
import { Field } from "@/components/forms/form-primitives";
import { type OwnedEntity, useOwnershipHistory } from "@/lib/api/ownership";
import { formatDayMonYear, isoDaysFromToday } from "@/lib/format-date";

/** "New owner takes over from" on a record's edit screen when its owner changes: the same effective date the Bulk
 *  Ownership Transfer asks for (services/ownership.py). Between the day the current owner took over and today;
 *  empty = today. */
export function OwnerEffectiveDate({
  entityType,
  entityId,
  value,
  onChange,
  id,
  className,
}: {
  entityType: OwnedEntity;
  entityId: string;
  value: string;
  onChange: (iso: string) => void;
  id: string;
  className?: string;
}) {
  const history = useOwnershipHistory(entityType, entityId);
  const since = history.data?.at(-1)?.from_date;
  return (
    <Field
      label="New owner takes over from"
      htmlFor={id}
      className={className}
      hint={since ? `Between ${formatDayMonYear(since)} (current owner since) and today. Kept in the ownership history.` : "Kept in the ownership history."}
    >
      <DateField id={id} value={value || isoDaysFromToday(0)} min={since} max={isoDaysFromToday(0)} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}
