"use client";

import * as React from "react";
import { Lock, Plus, Trash2 } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useLineItems, useSaveLineItems, type Initiative, type LineItemInput } from "@/lib/api/initiatives";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";

type Row = Record<"category_id" | "description" | "quantity" | "unit_price" | "line_value" | "revenue_stream_id" | "arr" | "remarks", string>;

const num = (v: string) => (v.trim() === "" ? null : Number(v));
const rowValue = (r: Row) => (r.quantity && r.unit_price ? Number(r.quantity) * Number(r.unit_price) : Number(r.line_value || 0));

/** Commercial components of the initiative. Estimated Value = their sum (one currency). */
// `lockReason` (null = editable) comes from initiative-actions.ts.
export function LineItemsEditor({ si, lockReason }: { si: Initiative; lockReason: string | null }) {
  const cfg = useConfig().data;
  const lines = useLineItems(si.id);
  const save = useSaveLineItems();
  const banner = usePageBanner();
  const [rows, setRows] = React.useState<Row[] | null>(null);

  if (lines.isLoading) return <LoadingState />;
  if (lines.isError) return <QueryErrorState error={lines.error} onRetry={() => lines.refetch()} />;
  const editing = rows !== null;
  const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  const blank: Row = { category_id: "", description: "", quantity: "", unit_price: "", line_value: "", revenue_stream_id: "", arr: "", remarks: "" };
  const startEdit = () => {
    const existing = (lines.data ?? []).map((l) => ({
      category_id: l.category_id, description: l.description, quantity: s(l.quantity), unit_price: s(l.unit_price),
      line_value: s(l.line_value), revenue_stream_id: l.revenue_stream_id ?? "", arr: s(l.arr), remarks: l.remarks ?? "",
    }));
    // "Add item" on an empty list opens straight onto one blank line.
    setRows(existing.length ? existing : [blank]);
  };
  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = () => {
    const bad = rows!.find((r) => !r.category_id || !r.description.trim() || (!!r.quantity !== !!r.unit_price) || (!r.quantity && r.line_value === ""));
    if (bad) {
      banner.showError("Every line needs a category, a description and either quantity × unit price or a line value.");
      return;
    }
    const items: LineItemInput[] = rows!.map((r) => ({
      category_id: r.category_id, description: r.description.trim(), quantity: num(r.quantity), unit_price: num(r.unit_price),
      line_value: r.quantity ? null : num(r.line_value), revenue_stream_id: r.revenue_stream_id || null, arr: num(r.arr), remarks: r.remarks || null,
    }));
    save.mutate(
      { id: si.id, items },
      {
        onSuccess: () => {
          banner.showSuccess("Line items saved; Estimated Value recalculated.");
          setRows(null);
        },
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save the line items."),
      }
    );
  };

  if (!editing) {
    const data = lines.data ?? [];
    const addLabel = data.length ? "Edit line items" : "Add item";
    const showArr = data.some((l) => !!l.arr);
    const total = data.reduce((a, l) => a + l.line_value, 0);
    const foreign = si.currency !== REPORTING_CURRENCY;
    return (
      <section aria-label="Line items" className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Line items</h2>
            <p className="text-xs text-ink-muted">
              {data.length ? "The initiative value is the sum of these items." : "No line items: the provisional value is used."}
            </p>
          </div>
          <GatedButton reason={lockReason} variant="outline" size="lg" onClick={startEdit} className="border-brand font-semibold text-brand">
            {lockReason ? <Lock className="size-3.5" /> : <Plus className="size-4" />} {addLabel}
          </GatedButton>
        </div>
        {data.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState>
              Line items are optional during Prospect and Lead. Until there are any, the provisional value
              {si.provisional_value !== null ? ` (${formatMoney(si.provisional_value, si.currency, false)})` : ""} is the estimated value.
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead>
                <tr className="bg-surface-subtle text-left text-[11px] tracking-wide text-ink-muted uppercase">
                  <th className="w-7 py-2.5 pr-3 pl-5 font-semibold">#</th>
                  <th className="px-3 py-2.5 font-semibold">Item</th>
                  <th className="px-3 py-2.5 font-semibold">Category · revenue stream</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Qty</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Unit price</th>
                  {showArr ? <th className="px-3 py-2.5 text-right font-semibold">ARR</th> : null}
                  <th className="py-2.5 pr-5 pl-3 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {data.map((l) => (
                  <tr key={l.id} className="border-t border-line-soft align-top">
                    <td className="py-3 pr-3 pl-5 text-ink-muted tabular-nums">{l.line_number}</td>
                    <td className="p-3">
                      <div className="font-semibold text-ink">{l.description}</div>
                      {l.remarks ? <div className="text-xs text-ink-muted">{l.remarks}</div> : null}
                    </td>
                    <td className="p-3 text-ink">
                      {l.category}
                      {l.revenue_stream ? <div className="text-xs text-ink-muted">{l.revenue_stream}</div> : null}
                    </td>
                    <td className="p-3 text-right tabular-nums">{l.quantity ?? "—"}</td>
                    <td className="p-3 text-right tabular-nums">
                      {l.unit_price !== null && l.unit_price !== undefined ? formatMoney(l.unit_price, si.currency, false) : "—"}
                    </td>
                    {showArr ? <td className="p-3 text-right tabular-nums">{l.arr ? formatMoney(l.arr, si.currency, false) : "—"}</td> : null}
                    <td className="py-3 pr-5 pl-3 text-right font-semibold tabular-nums">{formatMoney(l.line_value, si.currency, false)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line bg-surface-subtle">
                  <td colSpan={showArr ? 6 : 5} className="py-3 pr-3 pl-5 text-right font-semibold">
                    Total
                  </td>
                  <td className="py-3 pr-5 pl-3 text-right tabular-nums">
                    <div className="text-[15px] font-bold text-ink">{formatMoney(total, si.currency, false)}</div>
                    {foreign ? <div className="text-xs text-ink-muted">{formatMoney(si.estimated_value_usd)} USD</div> : null}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    );
  }

  const total = rows!.reduce((a, r) => a + rowValue(r), 0);
  return (
    <section aria-label="Edit line items" className="space-y-3 rounded-xl border border-line bg-surface p-5">
      {rows!.map((r, i) => (
        <div key={i} className="grid grid-cols-12 items-start gap-2 rounded-lg border border-slate-200 p-2">
          <NativeSelect aria-label="Category" wrapperClassName="col-span-3" value={r.category_id} onChange={(e) => update(i, { category_id: e.target.value })}>
            <option value="">Category…</option>
            {lookupsOf(cfg, "SALES_ITEM_CATEGORY", true).filter((l) => l.is_active || l.id === r.category_id).map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </NativeSelect>
          <Input aria-label="Description" className="col-span-5 h-11" placeholder="Product or service" value={r.description} onChange={(e) => update(i, { description: e.target.value })} />
          <Input aria-label="Quantity" className="col-span-2 h-11" type="number" min={0} placeholder="Qty" value={r.quantity} onChange={(e) => update(i, { quantity: e.target.value })} />
          <Input aria-label="Unit price" className="col-span-2 h-11" type="number" min={0} placeholder="Unit price" value={r.unit_price} onChange={(e) => update(i, { unit_price: e.target.value })} />
          <Input aria-label="Line value" className="col-span-3 h-11" type="number" min={0} disabled={!!r.quantity} placeholder={r.quantity ? String(rowValue(r)) : "Line value"} value={r.quantity ? "" : r.line_value} onChange={(e) => update(i, { line_value: e.target.value })} />
          <NativeSelect aria-label="Revenue stream" wrapperClassName="col-span-3" value={r.revenue_stream_id} onChange={(e) => update(i, { revenue_stream_id: e.target.value })}>
            <option value="">Revenue stream…</option>
            {lookupsOf(cfg, "REVENUE_STREAM", true).filter((l) => l.is_active || l.id === r.revenue_stream_id).map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </NativeSelect>
          <Input aria-label="ARR" className="col-span-2 h-11" type="number" min={0} placeholder="ARR" value={r.arr} onChange={(e) => update(i, { arr: e.target.value })} />
          <Input aria-label="Remarks" className="col-span-3 h-11" placeholder="Remarks" value={r.remarks} onChange={(e) => update(i, { remarks: e.target.value })} />
          <Button type="button" variant="ghost" className="col-span-1 h-11" aria-label="Remove line" onClick={() => setRows(rows!.filter((_, j) => j !== i))}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <div className="flex items-center justify-between">
        <Button type="button" size="sm" variant="outline" onClick={() => setRows([...rows!, blank])}>
          <Plus className="size-3.5" /> Add line
        </Button>
        <span className="text-sm font-semibold tabular-nums">Total {formatMoney(total, si.currency, false)}</span>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => setRows(null)} disabled={save.isPending}>Cancel</Button>
        <Button onClick={submit} disabled={save.isPending}>{save.isPending ? <ButtonSpinner /> : null}Save line items</Button>
      </div>
    </section>
  );
}
