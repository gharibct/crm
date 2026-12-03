"use client";

import * as React from "react";
import Link from "next/link";
import { Divide } from "lucide-react";
import { toast } from "sonner";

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
import { ApiError } from "@/lib/api/client";
import { todayIso, useConfig, type Period } from "@/lib/api/config";
import {
  useSaveTargetPlan,
  type PlanCellChange,
  type PlanMonth,
  type PlanRow,
  type TargetDimension,
} from "@/lib/api/targets";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { achievementHref, pctTone, quarterState } from "./target-plan-grid";

type Draft = { value: string; remarks: string };

/** Parsed amount: a non-negative number, null (empty = no target) or undefined (invalid). */
function parseAmount(raw: string): number | null | undefined {
  const s = raw.replace(/,/g, "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Splits a yearly figure into twelve equal months, in cents, the rounding remainder on the last month, so
 *  the months always add up to exactly the yearly figure. */
export function splitEqually(annual: number): number[] {
  const cents = Math.round(annual * 100);
  const share = Math.floor(cents / 12);
  return Array.from({ length: 12 }, (_, i) => (i === 11 ? cents - 11 * share : share) / 100);
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

function monthState(m: PlanMonth, today = todayIso()) {
  return { started: m.start <= today, current: m.start <= today && today <= m.end };
}

/** Right drawer for one dimension value's FY targets. Targets are monthly (decision 2026-11-23); quarters and
 *  the year are their sums. View: each month's target, achievement, remarks and history. Edit: an annual figure
 *  that "Split equally" spreads over the twelve months (to save typing), then any month adjusted; everything is
 *  saved together (all or nothing), and clearing a month deletes its target after confirmation. */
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
    row.months.map((m) => ({
      value: m.target_value === null ? "" : String(m.target_value),
      remarks: m.remarks ?? "",
    })),
  );
  const [currency, setCurrency] = React.useState(
    row.months.find((m) => m.currency)?.currency ?? "USD",
  );
  const [annualInput, setAnnualInput] = React.useState("");
  const [annualError, setAnnualError] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const setDraft = (i: number, patch: Partial<Draft>) =>
    setDrafts((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const parsed = drafts.map((d) => parseAmount(d.value));
  const errors = parsed.map((v) =>
    v === undefined ? "Enter 0 or more, or leave empty." : null,
  );
  const changes: PlanCellChange[] = row.months.flatMap((m, i) => {
    const value = parsed[i];
    if (value === undefined) return [];
    const remarks = drafts[i].remarks.trim();
    const valueChanged = value !== m.target_value;
    const remarksChanged = value !== null && remarks !== (m.remarks ?? "");
    return valueChanged || remarksChanged
      ? [{ value_id: row.value_id, month: m.month, target_value: value, remarks: remarks || null }]
      : [];
  });
  const deletions = changes
    .filter((c) => c.target_value === null)
    .map((c) => row.months[c.month - 1].label);
  const anyNew = row.months.some((m, i) => m.target_id === null && parsed[i] != null);
  const sum = (vals: (number | null | undefined)[]) =>
    vals.reduce<number | null>((t, v) => (v == null ? t : (t ?? 0) + v), null);
  const monthsTotal = sum(parsed);

  // "Split equally": the annual figure over twelve months, replacing what the months hold in this draft only
  // (nothing is saved until Save). Mixed currencies cannot be split: months keep their own currency.
  const split = () => {
    const annual = parseAmount(annualInput);
    if (annual == null) {
      setAnnualError("Enter the annual target to split.");
      return;
    }
    setAnnualError(null);
    const shares = splitEqually(annual);
    setDrafts((d) => d.map((x, i) => ({ ...x, value: String(shares[i]) })));
    toast.info(
      `${fmt(annual)} split into 12 months of ${fmt(shares[0])}${shares[11] !== shares[0] ? ` (last month ${fmt(shares[11])})` : ""}. Adjust any month, then save.`,
    );
  };

  const doSave = () =>
    save.mutate(
      { fy_id: fyId, dimension, classification_id: classificationId, currency, cells: changes },
      {
        onSuccess: (r) => {
          banner.showSuccess(
            r.changed
              ? `${row.label}: ${r.changed} monthly target${r.changed === 1 ? "" : "s"} saved.`
              : "No changes to save.",
          );
          onClose();
        },
        onError: (err) =>
          banner.showError(err instanceof ApiError ? err.message : "Could not save the targets."),
      },
    );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (errors.some(Boolean)) return banner.showError("Fix the highlighted amounts.");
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
          {row.sub ? ` · ${row.sub}` : ""} · achieved {formatMoney(row.annual_achievement_usd)} of{" "}
          {formatMoney(row.annual_target_usd)} ({formatPct(row.achievement_pct)})
        </SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        {editing ? (
          <section className="space-y-3 rounded-card border border-line bg-surface-subtle p-4">
            <div className="grid grid-cols-2 gap-4">
              <Field
                label="Currency for new targets"
                htmlFor="tg-cur"
                hint={anyNew ? undefined : "Existing targets keep their own currency."}
              >
                <NativeSelect id="tg-cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {(cfg?.currencies ?? [])
                    .filter((c) => c.is_active || c.code === currency || c.code === "USD")
                    .map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                </NativeSelect>
              </Field>
              <Field label="Annual target" htmlFor="tg-annual" error={annualError ?? undefined} hint="Split it equally, then adjust any month.">
                <div className="flex gap-2">
                  <Input
                    id="tg-annual"
                    inputMode="decimal"
                    className={cn("tabular-nums", annualError && "border-field-invalid")}
                    placeholder={monthsTotal === null ? "e.g. 1,200,000" : fmt(monthsTotal)}
                    value={annualInput}
                    onChange={(e) => setAnnualInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        split();
                      }
                    }}
                    aria-invalid={!!annualError || undefined}
                  />
                  <Button type="button" variant="outline" onClick={split} className="shrink-0">
                    <Divide className="size-4" /> Split equally
                  </Button>
                </div>
              </Field>
            </div>
            <p className="text-sm text-ink-muted">
              Months add up to{" "}
              <b className="text-ink tabular-nums">{monthsTotal === null ? "—" : `${fmt(monthsTotal)} ${currency}`}</b>
            </p>
          </section>
        ) : null}

        {[1, 2, 3, 4].map((q) => {
          const months = row.months.slice(3 * q - 3, 3 * q);
          const sumQ = row.quarters[q - 1];
          const { current } = quarterState(quarters[q - 1]);
          const draftQ = sum(parsed.slice(3 * q - 3, 3 * q));
          return (
            <section key={q} className="rounded-card border border-line">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line-soft px-4 py-2.5">
                <h3 className="text-sm font-semibold text-ink">
                  Q{q}
                  {current ? <span className="font-normal text-ink-muted"> · now</span> : null}
                </h3>
                <span className="text-xs text-ink-muted tabular-nums">
                  {editing
                    ? `Quarter ${draftQ === null ? "—" : fmt(draftQ)}`
                    : `Target ${sumQ.target_value === null ? "—" : formatMoney(sumQ.target_value, sumQ.currency ?? undefined)} · `}
                  {editing ? null : (
                    <Link
                      href={achievementHref(fyId, `Q${q}`, dimension, row.value_id, classificationId)}
                      className="hover:underline"
                    >
                      {formatMoney(sumQ.achievement_usd)} won
                    </Link>
                  )}
                </span>
              </header>
              <ul className="divide-y divide-line-soft">
                {months.map((m, k) => {
                  const i = 3 * q - 3 + k;
                  const { started, current: now } = monthState(m);
                  const won = (
                    <Link
                      href={achievementHref(fyId, `M${m.month}`, dimension, row.value_id, classificationId)}
                      className="hover:underline"
                    >
                      {formatMoney(m.achievement_usd)} won
                    </Link>
                  );
                  return (
                    <li key={m.month} className={cn("px-4 py-2.5", now && "bg-surface-subtle")}>
                      {editing ? (
                        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)] items-start gap-3">
                          <label htmlFor={`tg-v-${i}`} className="pt-2.5 text-sm font-medium text-ink">
                            {m.label}
                            {now ? <span className="block text-2xs font-normal text-ink-muted">now</span> : null}
                          </label>
                          <div>
                            <div className="relative">
                              <Input
                                id={`tg-v-${i}`}
                                inputMode="decimal"
                                aria-label={`${m.label} target`}
                                className={cn("pr-14 tabular-nums", errors[i] && "border-field-invalid")}
                                value={drafts[i].value}
                                onChange={(e) => setDraft(i, { value: e.target.value })}
                                aria-invalid={!!errors[i] || undefined}
                              />
                              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs font-semibold text-ink-muted">
                                {m.currency ?? currency}
                              </span>
                            </div>
                            {errors[i] ? <p className="mt-1 text-xs font-medium text-danger">{errors[i]}</p> : null}
                          </div>
                          <Input
                            aria-label={`${m.label} remarks`}
                            placeholder="Remarks"
                            value={drafts[i].remarks}
                            disabled={parsed[i] == null}
                            onChange={(e) => setDraft(i, { remarks: e.target.value })}
                          />
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-baseline gap-3 text-sm">
                            <span className="font-medium text-ink">
                              {m.label}
                              {now ? <span className="font-normal text-ink-muted"> · now</span> : null}
                            </span>
                            <span className="tabular-nums">
                              {m.target_value === null ? (
                                <span className="text-ink-muted">No target</span>
                              ) : (
                                <b className="font-semibold text-ink">{formatMoney(m.target_value, m.currency ?? undefined, false)}</b>
                              )}
                              {m.remarks ? <span className="ml-2 text-xs text-ink-muted">{m.remarks}</span> : null}
                            </span>
                            <span className="text-right text-xs text-ink-muted tabular-nums">
                              {started || m.achievement_usd ? (
                                <>
                                  {won}
                                  {m.achievement_pct !== null ? (
                                    <span className={cn("ml-1 font-semibold", pctTone(m.achievement_pct))}>
                                      {formatPct(m.achievement_pct)}
                                    </span>
                                  ) : null}
                                </>
                              ) : (
                                "Not started"
                              )}
                            </span>
                          </div>
                          {m.target_id ? (
                            <details className="mt-1">
                              <summary className="cursor-pointer text-xs font-semibold text-link">
                                {m.code} · revision history
                              </summary>
                              <div className="mt-2">
                                <HistoryPanel entityType="target" entityId={m.target_id} />
                              </div>
                            </details>
                          ) : null}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
          {editing ? "Cancel" : "Close"}
        </Button>
        {editing ? (
          <Button type="submit" disabled={save.isPending || !changes.length || errors.some(Boolean)}>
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
        title={`Delete ${deletions.length === 1 ? "this monthly target" : `${deletions.length} monthly targets`}?`}
        message={`${row.label} will have no target for ${deletions.join(", ")}. Bookings are not affected.`}
        confirmLabel="Delete and save"
        onConfirm={doSave}
      />
    </form>
  );
}
