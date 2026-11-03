"use client";

import * as React from "react";
import { Plus, Trash2 } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useLineItems, useSaveLineItems, type Initiative, type LineItemInput } from "@/lib/api/initiatives";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";

type Row = Record<"category_id" | "description" | "quantity" | "unit_price" | "line_value" | "revenue_stream_id" | "arr" | "remarks", string>;

const num = (v: string) => (v.trim() === "" ? null : Number(v));
const rowValue = (r: Row) => (r.quantity && r.unit_price ? Number(r.quantity) * Number(r.unit_price) : Number(r.line_value || 0));

/** Commercial components of the initiative. Estimated Value = their sum (one currency). */
export function LineItemsEditor({ si, editable }: { si: Initiative; editable: boolean }) {
  const cfg = useConfig().data;
  const lines = useLineItems(si.id);
  const save = useSaveLineItems();
  const banner = usePageBanner();
  const [rows, setRows] = React.useState<Row[] | null>(null);

  if (lines.isLoading) return <LoadingState />;
  if (lines.isError) return <QueryErrorState error={lines.error} onRetry={() => lines.refetch()} />;
  const editing = rows !== null;
  const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  const startEdit = () =>
    setRows(
      (lines.data ?? []).map((l) => ({
        category_id: l.category_id, description: l.description, quantity: s(l.quantity), unit_price: s(l.unit_price),
        line_value: s(l.line_value), revenue_stream_id: l.revenue_stream_id ?? "", arr: s(l.arr), remarks: l.remarks ?? "",
      }))
    );
  const blank: Row = { category_id: "", description: "", quantity: "", unit_price: "", line_value: "", revenue_stream_id: "", arr: "", remarks: "" };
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
    return (
      <div>
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm text-slate-500">
            {data.length ? `Estimated Value = sum of ${data.length} line items: ${formatMoney(si.estimated_value, si.currency, false)}` : "No line items: the provisional value is used."}
          </p>
          <Button size="sm" variant="outline" disabled={!editable} onClick={startEdit} title={editable ? undefined : "Closed or read-only"}>
            Edit line items
          </Button>
        </div>
        {data.length === 0 ? (
          <EmptyState>Line items are optional during Prospect and Lead.</EmptyState>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500 uppercase">
              <tr>
                <th className="py-2">#</th><th>Category</th><th>Description</th><th className="text-right">Qty</th>
                <th className="text-right">Unit price</th><th className="text-right">Line value</th><th>Revenue stream</th><th className="text-right">ARR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((l) => (
                <tr key={l.id}>
                  <td className="py-2">{l.line_number}</td>
                  <td>{l.category}</td>
                  <td>{l.description}</td>
                  <td className="text-right tabular-nums">{l.quantity ?? "—"}</td>
                  <td className="text-right tabular-nums">{l.unit_price !== null && l.unit_price !== undefined ? formatMoney(l.unit_price, si.currency, false) : "—"}</td>
                  <td className="text-right tabular-nums">{formatMoney(l.line_value, si.currency, false)}</td>
                  <td>{l.revenue_stream || "—"}</td>
                  <td className="text-right tabular-nums">{l.arr ? formatMoney(l.arr, si.currency) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  }

  const total = rows!.reduce((a, r) => a + rowValue(r), 0);
  return (
    <div className="space-y-3">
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
    </div>
  );
}
