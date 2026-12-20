"use client";

import * as React from "react";
import { Equal, Flag, Plus, Repeat, RotateCcw, Trash2, type LucideIcon } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { FormDrawer, useDrawerSave } from "@/components/forms/form-drawer";
import { Field } from "@/components/forms/form-primitives";
import { SoftSwitch } from "@/components/analysis/soft-switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDayMonYear } from "@/lib/format-date";
import { lookupsOf, useConfig } from "@/lib/api/config";
import {
  LINE_ITEM_TYPE_LABEL,
  SYSTEM_REVENUE_TYPE,
  usePlanRevenue,
  type LineItem,
  type Opportunity,
  type RevenueRow,
} from "@/lib/api/opportunities";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

import { FormSection, TitlePill } from "./record-parts";

import {
  FREQUENCY_UNIT,
  buildRecurring,
  cents,
  equalSplit,
  milestoneAmounts,
  milestonePercents,
  monthTag,
  blankMilestones,
  periodCount,
  pctTotal,
  recurringRows,
  replaceable,
  rowDescription,
  schedulable,
  startMilestones,
  switchSplit,
  type Frequency,
  type Milestone,
  type PlannedRow,
  type RecurringSetup,
  type RevenueModel,
  type RowEdit,
  type SplitBy,
} from "./revenue-plan-model";

// Split revenue (decisions 2026-12-17, docs/REQUIREMENTS.md "Revenue planning"): one line's schedule in one go,
// Recurring (one milestone type in the header, split evenly by month / FY quarter / FY half / FY year, then the dates
// and amounts editable) or Milestone-based (the line's own milestones, a type each, by % or amount, starting from its
// current schedule). No description is entered: every row is saved as "<milestone type> MMM-YY".
// Saving replaces the line's projected rows; Recognized rows stay. Designed by dev (docs/UI_REDESIGN.md register).

const MODELS: { value: RevenueModel; label: string; hint: string; icon: LucideIcon }[] = [
  { value: "recurring", label: "Recurring", icon: Repeat, hint: "One milestone type, split evenly by month, quarter, half-year or year." },
  { value: "milestones", label: "Milestone-based", icon: Flag, hint: "The line's own milestones, each with its type and a % of the line or an amount." },
];
const FREQUENCIES = [
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "half-yearly", label: "Half-yearly" },
  { value: "yearly", label: "Yearly" },
] as const;
const SPLITS = [
  { value: "pct", label: "%" },
  { value: "amount", label: "Amount" },
] as const;

const GRID_BOX = "overflow-hidden rounded-tile border border-table-border bg-surface";
const THEAD = "border-b border-table-border bg-tint";
const ROW = "border-b border-line-soft last:border-b-0";
const CELL = "px-2 py-1.5 align-top";
const HEAD = "px-2 py-2.5 text-left text-xs font-semibold text-ink-muted";
const NUM_HEAD = cn(HEAD, "text-right");

type MilestoneState = { milestones: Milestone[]; splitBy: SplitBy; touched: boolean };
type Pending = { title: string; message: string; run: () => void } | null;

export function RevenuePlanDrawer({
  si,
  lines,
  rows,
  onClose,
  fixedLineId,
}: {
  si: Opportunity;
  lines: LineItem[];
  rows: RevenueRow[];
  onClose: () => void;
  /** Opened from a line's "Allocate" link: that line is selected and can't be changed. */
  fixedLineId?: string;
}) {
  const cfg = useConfig().data;
  const plan = usePlanRevenue();
  const saved = useDrawerSave();
  const banner = usePageBanner();
  const close = si.expected_close_date ?? "";
  const types = lookupsOf(cfg, "REVENUE_STREAM").filter((l) => l.label !== SYSTEM_REVENUE_TYPE);

  const lineOf = (id: string) => lines.find((l) => l.id === id);
  // Where a line starts: Milestone-based from its current schedule when it has one, else Recurring (of the type its
  // first row has, if any).
  const startFor = (id: string) => {
    const current = replaceable(id, rows);
    return {
      model: (current.length ? "milestones" : "recurring") as RevenueModel,
      typeId: current[0]?.revenue_type_id ?? "",
      ms: { ...startMilestones(current), touched: false } as MilestoneState,
    };
  };

  const [lineId, setLineId] = React.useState(() => fixedLineId ?? (lines.length === 1 ? lines[0].id : ""));
  const [start] = React.useState(() => (lineId ? startFor(lineId) : null));
  const [model, setModel] = React.useState<RevenueModel>(start?.model ?? "recurring");
  // Recurring: one milestone type for the line, chosen in the header.
  const [rawType, setTypeId] = React.useState(start?.typeId ?? "");
  // A row may carry a type no longer offered (retired, or the list not loaded yet): then none is chosen.
  const offered = (id: string) => (types.some((t) => t.id === id) ? id : "");
  const typeId = offered(rawType);
  const [ms, setMs] = React.useState<MilestoneState>(start?.ms ?? { milestones: [], splitBy: "pct", touched: false });
  const [recurring, setRecurring] = React.useState<RecurringSetup>(() => ({
    from: close || new Date().toISOString().slice(0, 10),
    frequency: "monthly",
    count: "",
  }));
  const [edits, setEdits] = React.useState<Record<string, RowEdit>>({});
  const [addCount, setAddCount] = React.useState("");
  const [addError, setAddError] = React.useState<string>();
  const [invalid, setInvalid] = React.useState(false);
  const [pending, setPending] = React.useState<Pending>(null);

  const line = lineOf(lineId);
  const room = schedulable(line, rows);
  const money = (v: number) => formatMoney(v, si.currency, false);
  const lineName = (l: LineItem) => `Line ${l.line_number} · ${LINE_ITEM_TYPE_LABEL[l.item_type]} · ${l.item_type === "Product" ? l.product : l.offering}`;
  const labelOf = (id: string) => types.find((t) => t.id === id)?.label ?? "";

  // --- Changes that throw work away ask first ---
  const guarded = (dirty: boolean, title: string, message: string, run: () => void) => (dirty ? setPending({ title, message, run }) : run());
  const chooseLine = (id: string) =>
    guarded(Object.keys(edits).length > 0 || ms.touched, "Change line?", "Changing the line discards the rows and milestones you entered.", () => {
      const s = startFor(id);
      setLineId(id);
      setModel(s.model);
      setTypeId(s.typeId);
      setMs(s.ms);
      setEdits({});
    });
  const changeRecurring = (patch: Partial<RecurringSetup>) =>
    guarded(Object.keys(edits).length > 0, "Rebuild the rows?", "Rebuilding the rows discards your row edits.", () => {
      setRecurring((s) => ({ ...s, ...patch }));
      setEdits({});
    });

  // --- The rows to save ---
  const recurringPlan = recurringRows(buildRecurring(recurring, typeId, room, cfg), edits);
  const amounts = milestoneAmounts(ms.milestones, ms.splitBy, room);
  const percents = milestonePercents(ms.milestones, ms.splitBy, room);
  const planned: PlannedRow[] =
    model === "recurring"
      ? recurringPlan
      : ms.milestones.map((m, k) => ({ key: m.key, typeId: offered(m.typeId), revenue_date: m.date, amount: amounts[k], description: m.description }));
  const total = cents(planned.reduce((s, r) => s + (Number.isFinite(r.amount) ? r.amount : 0), 0));
  // A split schedules the whole line (user, 2026-12-17): its rows must add up to what the line can schedule.
  const unequal = Math.abs(total - room) >= 0.005;
  const pct = pctTotal(ms.milestones);

  // --- Checks (shown once Save was pressed; Save is never disabled) ---
  const errors = {
    line: lineId ? undefined : "Select the line.",
    type: model === "recurring" && !typeId ? "Select the milestone type." : undefined,
    from: model === "recurring" && !recurring.from ? "Select the From date." : undefined,
    count: model === "recurring" && !periodCount(recurring) ? "Enter the number of periods (1 to 120)." : undefined,
    milestones: model === "milestones" && lineId && !ms.milestones.length ? "Add at least one milestone." : undefined,
    pct: model === "milestones" && ms.splitBy === "pct" && pct !== 100 ? `The milestones add up to ${pct}%: they must make 100%.` : undefined,
    total: lineId && unequal ? `The rows add up to ${money(total)}: they must equal the ${money(room)} the line can schedule.` : undefined,
  };
  const badType = (r: PlannedRow) => !r.typeId;
  const badDate = (r: PlannedRow) => !r.revenue_date;
  const badAmount = (r: PlannedRow) => !Number.isFinite(r.amount) || r.amount < 0;
  const badPct = (m: Milestone) => m.pct.trim() === "" || Number(m.pct) < 0;
  const rowsInvalid =
    planned.some((r) => (model === "milestones" && badType(r)) || badDate(r) || badAmount(r)) || (model === "milestones" && ms.splitBy === "pct" && ms.milestones.some(badPct));
  const shown: Partial<typeof errors> = invalid ? errors : {};

  const submit = () => {
    if (Object.values(errors).some(Boolean) || rowsInvalid || !planned.length) {
      setInvalid(true);
      banner.showWarning(errors.total || errors.pct ? "The split must add up to the line's amount." : "Please complete all required fields.");
      requestAnimationFrame(() => document.querySelector("[data-slot=sheet-content] [aria-invalid=true]")?.scrollIntoView({ block: "center" }));
      return;
    }
    plan.mutate(
      {
        id: si.id,
        body: {
          line_item_ids: [lineId],
          rows: planned.map((r) => ({
            line_item_id: lineId, description: r.description || rowDescription(labelOf(r.typeId), r.revenue_date), revenue_type_id: r.typeId, revenue_date: r.revenue_date, amount: r.amount, remarks: null,
          })),
        },
      },
      saved(onClose, `Revenue split: ${planned.length} row${planned.length === 1 ? "" : "s"} on line ${line?.line_number}.`),
    );
  };

  const setMilestone = (k: number, patch: Partial<Milestone>) =>
    setMs((s) => ({ ...s, touched: true, milestones: s.milestones.map((m, i) => (i === k ? { ...m, ...patch } : m)) }));
  const setEdit = (key: string, patch: RowEdit) => setEdits((e) => ({ ...e, [key]: { ...e[key], ...patch } }));
  const resetRow = (key: string) =>
    setEdits((e) => {
      const next = { ...e };
      delete next[key];
      return next;
    });

  const firstRow = recurringPlan[0]?.revenue_date;
  const lastRow = recurringPlan[recurringPlan.length - 1]?.revenue_date;
  const addRows = () => {
    const n = Math.floor(Number(addCount));
    if (!addCount.trim() || !Number.isFinite(n) || n < 1 || n > 50) return setAddError("Enter the number of milestones (1 to 50).");
    setAddError(undefined);
    setMs((s) => ({ ...s, touched: true, milestones: [...s.milestones, ...blankMilestones(n)] }));
    setAddCount("");
  };

  return (
    <FormDrawer
      title="Split revenue"
      description="Build one line's revenue schedule in one go. It replaces the line's projected rows; Recognized rows stay."
      onClose={onClose}
      onSubmit={submit}
      pending={plan.isPending}
      submitLabel="Replace schedule"
      wide
    >
      <div className="flex min-w-0 flex-col gap-4">
          <FormSection n={1} idPrefix="rp" title="Line and revenue model" note="One line at a time. Its projected rows are replaced; Recognized rows stay.">
            <Field label="Line" htmlFor="rp-line" required error={shown.line}>
              <NativeSelect id="rp-line" className="h-11" aria-invalid={shown.line ? true : undefined} disabled={!!fixedLineId} value={lineId} onChange={(e) => e.target.value && chooseLine(e.target.value)}>
                <option value="">{lines.length ? "Select…" : "No active lines"}</option>
                {lines.map((l) => {
                  const scheduled = cents(replaceable(l.id, rows).reduce((sum, r) => sum + r.amount, 0));
                  return (
                    <option key={l.id} value={l.id}>
                      {`${lineName(l)} — ${money(l.line_value)}${scheduled ? ` (${money(scheduled)} scheduled)` : ""}`}
                    </option>
                  );
                })}
              </NativeSelect>
            </Field>
            <Field label="Revenue model" required>
              <div role="radiogroup" aria-label="Revenue model" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {MODELS.map((m) => {
                  const on = model === m.value;
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setModel(m.value)}
                      className={cn(
                        "flex items-start gap-3 rounded-tile border px-4 py-3.5 text-left transition-colors",
                        on ? "border-brand bg-brand-wash ring-1 ring-brand" : "border-field-border bg-field-bg hover:border-brand-border hover:bg-brand-wash",
                      )}
                    >
                      <span className={cn("grid size-9 flex-none place-items-center rounded-full", on ? "bg-brand text-white" : "bg-info-soft text-forecast-commit")}>
                        <Icon className="size-4.5" />
                      </span>
                      <span className="min-w-0">
                        <span className={cn("block text-sm font-semibold", on ? "text-brand" : "text-ink")}>{m.label}</span>
                        <span className="mt-0.5 block text-xs text-ink-muted">{m.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </Field>
          </FormSection>

          {!lineId ? (
            <FormSection n={2} idPrefix="rp" title="Schedule">
              <p className="text-sm text-ink-muted">Select a line to split its revenue.</p>
            </FormSection>
          ) : model === "recurring" ? (
            <>
              <FormSection n={2} idPrefix="rp" title="Recurring schedule" note="The line is split evenly; quarters, halves and years follow the financial year.">
                <div className="grid grid-cols-1 gap-x-4 gap-y-[18px] sm:grid-cols-2 xl:grid-cols-4">
                  <Field label="Milestone type" htmlFor="rp-type" required error={shown.type} hint="Every row is of this type.">
                    <NativeSelect id="rp-type" className="h-11" aria-invalid={shown.type ? true : undefined} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                      <option value="">Select…</option>
                      {types.map((t) => (
                        <option key={t.id} value={t.id}>{t.label}</option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="Frequency" htmlFor="rp-frequency" required>
                    <NativeSelect id="rp-frequency" className="h-11" value={recurring.frequency} onChange={(e) => changeRecurring({ frequency: e.target.value as Frequency })}>
                      {FREQUENCIES.map((f) => (
                        <option key={f.value} value={f.value}>{f.label}</option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="From" htmlFor="rp-from" required error={shown.from} hint={firstRow ? `First row dated ${formatDayMonYear(firstRow)}.` : "The first row is the end of the period holding this date."}>
                    <Input id="rp-from" type="date" aria-invalid={shown.from ? true : undefined} className="h-11" value={recurring.from} onChange={(e) => changeRecurring({ from: e.target.value })} />
                  </Field>
                  <Field
                    label={`No. of ${FREQUENCY_UNIT[recurring.frequency]}`}
                    htmlFor="rp-count"
                    required
                    error={shown.count}
                    hint={firstRow && lastRow ? `${monthTag(firstRow)} to ${monthTag(lastRow)} · ${recurringPlan.length} rows.` : undefined}
                  >
                    <Input id="rp-count" type="number" min={1} max={120} aria-invalid={shown.count ? true : undefined} className="h-11" value={recurring.count} onChange={(e) => changeRecurring({ count: e.target.value })} />
                  </Field>
                </div>
              </FormSection>

              <FormSection n={3} idPrefix="rp" title="Revenue Split" note="Edit any date or amount before saving; ↺ puts a row back to the even split." aside={<CountPill n={recurringPlan.length} />}>
                {recurringPlan.length ? (
                  <div className={GRID_BOX}>
                    <table className="w-full table-fixed text-sm">
                      <colgroup>
                        <col />
                        <col className="w-[28%]" />
                        <col className="w-[24%]" />
                        <col className="w-12" />
                      </colgroup>
                      <thead className={THEAD}>
                        <tr>
                          <th className={HEAD}>Milestone type</th>
                          <th className={HEAD}>Revenue date</th>
                          <th className={NUM_HEAD}>Amount</th>
                          <th className={HEAD}><span className="sr-only">Reset</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {recurringPlan.map((r, k) => (
                          <tr key={r.key} className={ROW}>
                            <td className={CELL}>
                              <p className="truncate px-1 py-2 text-ink-body">{labelOf(r.typeId) || "—"}</p>
                            </td>
                            <td className={CELL}>
                              <Input aria-label={`Row ${k + 1} date`} aria-invalid={invalid && badDate(r) ? true : undefined} type="date" className="h-9" value={r.revenue_date} onChange={(e) => setEdit(r.key, { revenue_date: e.target.value })} />
                            </td>
                            <td className={CELL}>
                              <Input
                                aria-label={`Row ${k + 1} amount`}
                                aria-invalid={invalid && badAmount(r) ? true : undefined}
                                type="number"
                                min={0}
                                step="0.01"
                                className="h-9 text-right"
                                value={edits[r.key]?.amount ?? String(r.amount)}
                                onChange={(e) => setEdit(r.key, { amount: e.target.value })}
                              />
                            </td>
                            <td className={cn(CELL, "text-center")}>
                              {edits[r.key] ? (
                                <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={`Reset row ${k + 1}`} title="Reset to the even split" onClick={() => resetRow(r.key)}>
                                  <RotateCcw className="size-3.5" />
                                </Button>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <TotalLine total={total} room={room} money={money} />
                  </div>
                ) : (
                  <p className="text-sm text-ink-muted">Enter the From date and the number of periods to build the rows.</p>
                )}
                {shown.total ? <p className="text-xs font-medium text-danger">{shown.total}</p> : null}
              </FormSection>
            </>
          ) : (
            <FormSection n={2} idPrefix="rp" title="Milestones" note="Each milestone has its own type, a date and a % of the line or an amount." aside={<CountPill n={ms.milestones.length} />}>
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Split by">
                  <SoftSwitch
                    label="Split by"
                    options={SPLITS}
                    value={ms.splitBy}
                    onChange={(to) => setMs((st) => ({ ...st, splitBy: to, milestones: switchSplit(st.milestones, st.splitBy, to, room) }))}
                  />
                </Field>
                <Field label="No. of milestones" htmlFor="rp-add" error={addError}>
                  <div className="flex gap-2">
                    <Input
                      id="rp-add"
                      aria-invalid={addError ? true : undefined}
                      type="number"
                      min={1}
                      max={50}
                      className="h-10 w-28"
                      value={addCount}
                      onChange={(e) => setAddCount(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addRows();
                        }
                      }}
                    />
                    <Button type="button" variant="outline" className="h-10" onClick={addRows}>
                      <Plus className="size-4" /> Add rows
                    </Button>
                  </div>
                </Field>
                <Button
                  type="button"
                  variant="outline"
                  className="h-10"
                  disabled={!ms.milestones.length}
                  onClick={() => setMs((st) => ({ ...st, touched: true, milestones: equalSplit(st.milestones, st.splitBy, room) }))}
                >
                  <Equal className="size-4" /> Split Line Amount equally
                </Button>
                {ms.splitBy === "pct" && ms.milestones.length ? (
                  <span className={cn("ml-auto pb-2.5 text-sm tabular-nums", pct === 100 ? "text-success" : "font-semibold text-danger")}>{pct}% of the line</span>
                ) : null}
              </div>

              <div className={GRID_BOX}>
                <table className="w-full table-fixed text-sm">
                  <colgroup>
                    <col />
                    <col className="w-[24%]" />
                    <col className="w-[14%]" />
                    <col className="w-[20%]" />
                    <col className="w-12" />
                  </colgroup>
                  <thead className={THEAD}>
                    <tr>
                      <th className={HEAD}>Milestone type</th>
                      <th className={HEAD}>Revenue date</th>
                      <th className={NUM_HEAD}>%</th>
                      <th className={NUM_HEAD}>Amount</th>
                      <th className={HEAD}><span className="sr-only">Delete</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {!ms.milestones.length ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-sm text-ink-muted">No milestones yet: enter how many above and press Add rows.</td>
                      </tr>
                    ) : null}
                    {ms.milestones.map((m, k) => {
                      const r = planned[k];
                      return (
                        <tr key={m.key} className={ROW}>
                          <td className={CELL}>
                            <NativeSelect
                              aria-label={`Milestone ${k + 1} type`}
                              aria-invalid={invalid && badType(r) ? true : undefined}
                              className="h-9"
                              value={offered(m.typeId)}
                              onChange={(e) => setMilestone(k, { typeId: e.target.value })}
                            >
                              <option value="">Select…</option>
                              {types.map((t) => (
                                <option key={t.id} value={t.id}>{t.label}</option>
                              ))}
                            </NativeSelect>
                          </td>
                          <td className={CELL}>
                            <Input aria-label={`Milestone ${k + 1} date`} aria-invalid={invalid && badDate(r) ? true : undefined} type="date" className="h-9" value={m.date} onChange={(e) => setMilestone(k, { date: e.target.value })} />
                          </td>
                          <td className={CELL}>
                            {ms.splitBy === "pct" ? (
                              <Input aria-label={`Milestone ${k + 1} %`} aria-invalid={invalid && badPct(m) ? true : undefined} type="number" min={0} max={100} step="0.01" className="h-9 text-right" value={m.pct} onChange={(e) => setMilestone(k, { pct: e.target.value })} />
                            ) : (
                              <p className="px-1 py-2 text-right tabular-nums text-ink-muted">{percents[k]}%</p>
                            )}
                          </td>
                          <td className={CELL}>
                            {ms.splitBy === "amount" ? (
                              <Input aria-label={`Milestone ${k + 1} amount`} aria-invalid={invalid && badAmount(r) ? true : undefined} type="number" min={0} step="0.01" className="h-9 text-right" value={m.amount} onChange={(e) => setMilestone(k, { amount: e.target.value })} />
                            ) : (
                              <p className="px-1 py-2 text-right tabular-nums text-ink-muted">{Number.isFinite(amounts[k]) ? money(amounts[k]) : "—"}</p>
                            )}
                          </td>
                          <td className={cn(CELL, "text-center")}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-9"
                              aria-label={`Delete milestone ${k + 1}`}
                              onClick={() => setMs((st) => ({ ...st, touched: true, milestones: st.milestones.filter((x) => x.key !== m.key) }))}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {ms.milestones.length ? <TotalLine total={total} room={room} money={money} /> : null}
              </div>
              {shown.milestones || shown.pct || shown.total ? (
                <p className="text-xs font-medium text-danger">{shown.milestones ?? shown.pct ?? shown.total}</p>
              ) : null}
            </FormSection>
          )}
      </div>

      <ConfirmationDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending?.title ?? ""}
        message={pending?.message ?? ""}
        confirmLabel="Discard and continue"
        cancelLabel="Keep editing"
        onConfirm={() => {
          pending?.run();
          setPending(null);
        }}
      />
    </FormDrawer>
  );
}

function CountPill({ n }: { n: number }) {
  return <TitlePill className="bg-brand-wash text-ink-body">{n} row{n === 1 ? "" : "s"}</TitlePill>;
}

/** The rows' total against what the line can schedule; they must be equal. */
function TotalLine({ total, room, money }: { total: number; room: number; money: (v: number) => string }) {
  const gap = cents(room - total);
  const equal = Math.abs(gap) < 0.005;
  return (
    <p className={cn("border-t border-line-soft bg-tint px-3 py-2.5 text-right text-sm tabular-nums", equal ? "text-success" : "font-semibold text-danger")}>
      {money(total)} of {money(room)}
      {equal ? " ✓" : gap > 0 ? ` · ${money(gap)} short` : ` · ${money(-gap)} over`}
    </p>
  );
}
