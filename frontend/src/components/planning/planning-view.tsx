"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";

import { ProgressBar, TargetQuarterChart } from "@/components/dashboard/charts";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { StatusBadge } from "@/components/forms/status-badge";
import { Card, KpiRow, KpiTile, LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import { currentFy, fyQuarters, useConfig } from "@/lib/api/config";
import { opportunitiesHref } from "@/lib/api/opportunities";
import { targetToFilter, useDeleteTarget, useTargets, useUpdateTarget, type Target, type TargetStatus } from "@/lib/api/targets";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";
import { TargetFormDrawer, type TargetDrawerState } from "./target-form-drawer";

export function PlanningView() {
  const router = useRouter();
  const params = useSearchParams();
  const role = useRole();
  const config = useConfig();
  const cfg = config.data;
  const [fyId, setFyId] = React.useState(params.get("fy") ?? "");
  const [status, setStatus] = React.useState<TargetStatus | "">("");
  const [selected, setSelected] = React.useState(params.get("target") ?? "");
  const [drawer, setDrawer] = React.useState<TargetDrawerState>({ open: false, target: null });
  const effectiveFy = fyId || currentFy(cfg)?.id || "";
  const targets = useTargets(effectiveFy || undefined, status);
  const canPlan = !!role && !!cfg?.settings.planning_roles.includes(role);
  const list = targets.data ?? [];
  const target = list.find((t) => t.id === selected) ?? list[0];

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Sales Business Planning" }]}
      title="Sales Business Planning"
      subtitle="Annual targets with quarterly allocations on any combination of org unit, salesperson and dimensions. Targets may overlap; they are never added up."
      actions={
        <>
          <NativeSelect aria-label="Financial year" value={effectiveFy} onChange={(e) => (setFyId(e.target.value), setSelected(""))} wrapperClassName="w-40">
            {(cfg?.financial_years ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as TargetStatus | "")} wrapperClassName="w-40">
            <option value="">All statuses</option>
            <option>Draft</option>
            <option>Published</option>
          </NativeSelect>
          <Button onClick={() => setDrawer({ open: true, target: null })} disabled={!canPlan} title={canPlan ? undefined : "Your role is not a planning role"}>
            <Plus className="size-4" /> New target
          </Button>
        </>
      }
    >
      {!canPlan ? (
        <p className="mb-4 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">You can view targets and achievement; planning is limited to the planning roles set by the administrator.</p>
      ) : null}
      {targets.isError ? (
        <QueryErrorState error={targets.error} onRetry={() => targets.refetch()} />
      ) : targets.isPending ? (
        <LoadingState />
      ) : !list.length ? (
        <EmptyState>No targets for this year yet.</EmptyState>
      ) : (
        <div className="grid gap-6 xl:grid-cols-12">
          <div className="space-y-2 xl:col-span-4">
            {list.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelected(t.id)}
                className={cn(
                  "w-full rounded-xl border bg-white p-4 text-left shadow-sm transition",
                  target?.id === t.id ? "border-[#1a6fc4] ring-2 ring-[#D6E9F8]" : "border-slate-200 hover:border-slate-300"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-slate-900">{t.name}</span>
                  <StatusBadge value={t.status} />
                </div>
                <div className="mt-0.5 text-xs text-slate-500">{t.scope_label}</div>
                <div className="mt-3 mb-1 flex justify-between text-xs">
                  <span className="text-slate-500">{formatMoney(t.achievement.won, cfg?.settings.base_currency)} of {formatMoney(t.annual, cfg?.settings.base_currency)}</span>
                  <span className="font-semibold">{formatPct(t.achievement.pct)}</span>
                </div>
                <ProgressBar pct={t.achievement.pct} />
              </button>
            ))}
          </div>
          <div className="xl:col-span-8">{target ? <TargetDetail key={target.id} target={target} onEdit={(copy) => setDrawer({ open: true, target, copy })} onDrill={(href) => router.push(href)} /> : null}</div>
        </div>
      )}
      <TargetFormDrawer state={drawer} fyId={effectiveFy} onClose={() => setDrawer({ open: false, target: null })} onSaved={(t) => setSelected(t.id)} />
    </PageShell>
  );
}

function TargetDetail({ target, onEdit, onDrill }: { target: Target; onEdit: (copy: boolean) => void; onDrill: (href: string) => void }) {
  const config = useConfig();
  const cfg = config.data;
  const currency = cfg?.settings.base_currency ?? "INR";
  const fy = cfg?.financial_years.find((f) => f.id === target.fy_id);
  const quarters = fy ? fyQuarters(fy) : [];
  const [quarter, setQuarter] = React.useState<number | null>(null);
  const update = useUpdateTarget();
  const remove = useDeleteTarget();
  const banner = usePageBanner();
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const a = target.achievement;
  const why = target.can_edit ? undefined : "Outside your planning responsibility";

  const pick = (arr: number[]) => (quarter === null ? arr.reduce((x, y) => x + y, 0) : arr[quarter]);
  const goal = quarter === null ? target.annual : target.quarters[quarter];
  const won = pick(a.won_by_quarter);
  const open = pick(a.open_by_quarter);
  const weighted = pick(a.weighted_by_quarter);
  const remaining = Math.max(0, goal - won);
  const pct = goal ? (won / goal) * 100 : 0;
  const periodKey = quarter === null ? target.fy_id : quarters[quarter]?.key;
  const drill = (status: "won" | "open", period = periodKey) => onDrill(opportunitiesHref({ ...targetToFilter(target), status, period }));
  const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not update the target.");

  return (
    <div className="space-y-5">
      <Card
        title={
          <span className="flex items-center gap-2 text-base">
            {target.name} <StatusBadge value={target.status} />
          </span>
        }
        subtitle={`${target.scope_label} · ${fy?.label ?? ""} · planned by ${target.created_by_name}`}
        actions={
          <div className="flex flex-wrap gap-1.5">
            {target.status === "Draft" ? (
              <Button size="sm" disabled={!target.can_edit} title={why} onClick={() => update.mutate({ id: target.id, status: "Published" }, { onSuccess: () => banner.showSuccess("Target published."), onError })}>
                Publish
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={!target.can_edit} title={why} onClick={() => update.mutate({ id: target.id, status: "Draft" }, { onSuccess: () => banner.showSuccess("Target moved to draft."), onError })}>
                Move to draft
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={!target.can_edit} title={why} onClick={() => onEdit(false)}>
              <Pencil className="size-3.5" /> Edit
            </Button>
            <Button size="sm" variant="outline" onClick={() => onEdit(true)}>
              <Copy className="size-3.5" /> Copy
            </Button>
            <Button size="sm" variant="destructive" disabled={!target.can_edit} title={why} onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap gap-1.5">
          {[null, 0, 1, 2, 3].map((q) => (
            <button
              key={String(q)}
              type="button"
              onClick={() => setQuarter(q)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-semibold",
                quarter === q ? "border-[#1a6fc4] bg-[#E8F2FC] text-[#1a4a7a]" : "border-slate-200 text-slate-600 hover:border-slate-300"
              )}
            >
              {q === null ? "Full year" : quarters[q]?.label.split(" ")[0] ?? `Q${q + 1}`}
            </button>
          ))}
        </div>
        <KpiRow>
          <KpiTile tone="slate" label={quarter === null ? "Annual target" : "Quarter target"} value={formatMoney(goal, currency)} />
          <KpiTile tone="green" label="Won bookings" value={formatMoney(won, currency)} sub={formatPct(pct)} onClick={() => drill("won")} />
          <KpiTile tone="violet" label="Remaining" value={formatMoney(remaining, currency)} />
          <KpiTile tone="blue" label="Open / weighted" value={formatMoney(open, currency)} sub={`${formatMoney(weighted, currency)} weighted`} onClick={() => drill("open")} />
        </KpiRow>
        <ProgressBar pct={pct} />
      </Card>
      <Card title="Quarterly target vs booked vs open pipeline" subtitle="Click a bar to see the deals behind it">
        <TargetQuarterChart
          targets={target.quarters}
          won={a.won_by_quarter}
          open={a.open_by_quarter}
          labels={quarters.map((q) => q.label.split(" ")[0])}
          currency={currency}
          onDrill={(q, status) => drill(status, quarters[q]?.key)}
        />
      </Card>
      {target.notes ? (
        <Card title="Notes">
          <p className="text-sm whitespace-pre-wrap text-slate-700">{target.notes}</p>
        </Card>
      ) : null}
      <ConfirmationDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete target?"
        message={`“${target.name}” will be removed. Opportunities are not affected.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={() => remove.mutate(target.id, { onSuccess: () => banner.showSuccess("Target deleted."), onError })}
      />
    </div>
  );
}
