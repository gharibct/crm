"use client";

import * as React from "react";
import Link from "next/link";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { useConfig, type Period } from "@/lib/api/config";
import {
  useSaveTargetPlan,
  type PlanCellChange,
  type PlanRow,
  type TargetDimension,
} from "@/lib/api/targets";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { achievementHref, quarterState } from "./target-plan-grid";

type Draft = { value: string; remarks: string };

/** Parsed amount: a non-negative number, null (empty = no target) or undefined (invalid). */
function parseAmount(raw: string): number | null | undefined {
  const s = raw.replace(/,/g, "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Right drawer for one dimension value's FY targets: view (achievement, remarks, history) or edit the four
 *  quarters' values and remarks, saved together (all or nothing). Clearing a value deletes that target. */
export function TargetRowDrawer({
  row,
  editing,
  quarters,
  fyId,
  fyLabel,
  dimension,
  classificationId,
  dimensionLabel,
  onEdit,
  onClose,
}: {
  row: PlanRow | null;
  editing: boolean;
  quarters: Period[];
  fyId: string;
  fyLabel: string;
  dimension: TargetDimension;
  classificationId?: string;
  dimensionLabel: string;
  onEdit: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet open={!!row} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[44%]">
        {row ? (
          <RowForm
            key={`${row.value_id}:${editing}`}
            row={row}
            editing={editing}
            quarters={quarters}
            fyId={fyId}
            fyLabel={fyLabel}
            dimension={dimension}
            classificationId={classificationId}
            dimensionLabel={dimensionLabel}
            onEdit={onEdit}
            onClose={onClose}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function RowForm({
  row,
  editing,
  quarters,
  fyId,
  fyLabel,
  dimension,
  classificationId,
  dimensionLabel,
  onEdit,
  onClose,
}: {
  row: PlanRow;
  editing: boolean;
  quarters: Period[];
  fyId: string;
  fyLabel: string;
  dimension: TargetDimension;
  classificationId?: string;
  dimensionLabel: string;
  onEdit: () => void;
  onClose: () => void;
}) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const save = useSaveTargetPlan();
  const [drafts, setDrafts] = React.useState<Draft[]>(() =>
    row.quarters.map((c) => ({
      value: c.target_value === null ? "" : String(c.target_value),
      remarks: c.remarks ?? "",
    })),
  );
  const [currency, setCurrency] = React.useState(
    row.quarters.find((c) => c.currency)?.currency ?? "USD",
  );
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const setDraft = (i: number, patch: Partial<Draft>) =>
    setDrafts((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const parsed = drafts.map((d) => parseAmount(d.value));
  const errors = parsed.map((v) =>
    v === undefined ? "Enter an amount of 0 or more, or leave it empty." : null,
  );
  const changes: PlanCellChange[] = row.quarters.flatMap((c, i) => {
    const value = parsed[i];
    if (value === undefined) return [];
    const remarks = drafts[i].remarks.trim();
    const valueChanged = value !== c.target_value;
    const remarksChanged = value !== null && remarks !== (c.remarks ?? "");
    return valueChanged || remarksChanged
      ? [
          {
            value_id: row.value_id,
            quarter: c.quarter,
            target_value: value,
            remarks: remarks || null,
          },
        ]
      : [];
  });
  const deletions = changes
    .filter((c) => c.target_value === null)
    .map((c) => `Q${c.quarter}`);
  const anyNew = row.quarters.some(
    (c, i) => c.target_id === null && parsed[i] != null,
  );
  const annual = parsed.reduce<number | null>(
    (sum, v) => (v == null ? sum : (sum ?? 0) + v),
    null,
  );

  const doSave = () =>
    save.mutate(
      {
        fy_id: fyId,
        dimension,
        classification_id: classificationId,
        currency,
        cells: changes,
      },
      {
        onSuccess: (r) => {
          banner.showSuccess(
            r.changed
              ? `${row.label}: ${r.changed} target${r.changed === 1 ? "" : "s"} saved.`
              : "No changes to save.",
          );
          onClose();
        },
        onError: (err) =>
          banner.showError(
            err instanceof ApiError
              ? err.message
              : "Could not save the targets.",
          ),
      },
    );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (errors.some(Boolean))
      return banner.showError("Fix the highlighted amounts.");
    if (deletions.length) setConfirmDelete(true);
    else doSave();
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>
          {editing ? "Edit targets · " : ""}
          {row.label}
        </SheetTitle>
        <SheetDescription>
          {dimensionLabel} · {fyLabel}
          {row.sub ? ` · ${row.sub}` : ""} · achieved{" "}
          {formatMoney(row.annual_achievement_usd)} of{" "}
          {formatMoney(row.annual_target_usd)} ({formatPct(row.achievement_pct)}
          )
        </SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-4">
        {editing ? (
          <div className="grid grid-cols-2 gap-4">
            <Field
              label="Currency for new targets"
              htmlFor="tg-cur"
              hint={
                anyNew ? undefined : "Existing targets keep their own currency."
              }
            >
              <NativeSelect
                id="tg-cur"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
              >
                {(cfg?.currencies ?? [])
                  .filter(
                    (c) =>
                      c.is_active || c.code === currency || c.code === "USD",
                  )
                  .map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <div className="self-end pb-2 text-right text-sm text-ink-muted">
              Annual target{" "}
              <b className="text-ink tabular-nums">
                {annual === null ? "—" : annual.toLocaleString("en-US")}
              </b>
            </div>
          </div>
        ) : null}

        {row.quarters.map((c, i) => {
          const q = quarters[i];
          const { started, current } = quarterState(q);
          return (
            <section
              key={c.quarter}
              className="rounded-xl border border-line p-4"
            >
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-bold text-ink">
                  Q{c.quarter}
                  {current ? " · now" : ""}
                  {c.code ? (
                    <span className="ml-2 font-mono text-xs font-normal text-ink-muted">
                      {c.code}
                    </span>
                  ) : null}
                </h3>
                <Link
                  href={achievementHref(
                    fyId,
                    c.quarter,
                    dimension,
                    row.value_id,
                    classificationId,
                  )}
                  className="text-xs text-ink-muted tabular-nums hover:underline"
                >
                  {started || c.achievement_usd
                    ? `${formatMoney(c.achievement_usd)} achieved · ${formatPct(c.achievement_pct)}`
                    : "Not started"}
                </Link>
              </div>
              {editing ? (
                <div className="grid grid-cols-2 gap-4">
                  <Field
                    label="Target value"
                    htmlFor={`tg-v-${i}`}
                    error={errors[i] ?? undefined}
                    hint="Leave empty for no target."
                  >
                    <div className="relative">
                      <Input
                        id={`tg-v-${i}`}
                        inputMode="decimal"
                        className={cn(
                          "h-11 pr-14 tabular-nums",
                          errors[i] && "border-field-invalid",
                        )}
                        value={drafts[i].value}
                        onChange={(e) => setDraft(i, { value: e.target.value })}
                        aria-invalid={!!errors[i] || undefined}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs font-semibold text-ink-muted">
                        {c.currency ?? currency}
                      </span>
                    </div>
                  </Field>
                  <Field label="Remarks" htmlFor={`tg-r-${i}`}>
                    <Textarea
                      id={`tg-r-${i}`}
                      rows={2}
                      value={drafts[i].remarks}
                      disabled={parsed[i] == null}
                      onChange={(e) => setDraft(i, { remarks: e.target.value })}
                    />
                  </Field>
                </div>
              ) : (
                <dl className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <dt className="text-xs text-ink-muted">Target</dt>
                    <dd className="font-semibold tabular-nums">
                      {c.target_value === null
                        ? "No target"
                        : formatMoney(
                            c.target_value,
                            c.currency ?? undefined,
                            false,
                          )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-muted">Remarks</dt>
                    <dd>
                      {c.remarks || <span className="text-ink-muted">—</span>}
                    </dd>
                  </div>
                </dl>
              )}
              {!editing && c.target_id ? (
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-semibold text-link">
                    Revision history
                  </summary>
                  <div className="mt-2">
                    <HistoryPanel entityType="target" entityId={c.target_id} />
                  </div>
                </details>
              ) : null}
            </section>
          );
        })}
      </div>

      <SheetFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={save.isPending}
        >
          {editing ? "Cancel" : "Close"}
        </Button>
        {editing ? (
          <Button
            type="submit"
            disabled={save.isPending || !changes.length || errors.some(Boolean)}
          >
            {save.isPending ? <ButtonSpinner /> : null}Save targets
          </Button>
        ) : row.can_edit ? (
          <Button type="button" onClick={onEdit}>
            Edit
          </Button>
        ) : null}
      </SheetFooter>

      <ConfirmationDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${deletions.join(", ")} target${deletions.length === 1 ? "" : "s"}?`}
        message={`The cleared quarter${deletions.length === 1 ? "" : "s"} of ${row.label} will have no target. Bookings are not affected.`}
        confirmLabel="Delete and save"
        onConfirm={doSave}
      />
    </form>
  );
}
