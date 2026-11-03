"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { EmptyState } from "@/components/forms/empty-state";
import { Card, KpiRow, KpiTile, LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { useReport, useReportList, type ReportColumn, type ReportResult } from "@/lib/api/analytics";
import { currentFy, useConfig } from "@/lib/api/config";
import { CATEGORY_PALETTE } from "@/lib/crm-colors";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";

export function ReportsView() {
  const config = useConfig();
  const cfg = config.data;
  const currency = cfg?.settings.base_currency ?? "INR";
  const reports = useReportList();
  const [reportId, setReportId] = React.useState("salespeople");
  const [fyId, setFyId] = React.useState("");
  const [by, setBy] = React.useState("");
  const effectiveFy = fyId || currentFy(cfg)?.id;
  const report = useReport(reportId, effectiveFy, by || undefined);

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Reports" }]}
      title="Reports"
      subtitle={`Standard sales reports · amounts in ${currency} · click a row to see the deals behind it`}
    >
      <div className="grid gap-6 xl:grid-cols-12">
        <nav aria-label="Reports" className="space-y-1 xl:col-span-3">
          {(reports.data ?? []).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setReportId(r.id);
                setBy("");
              }}
              className={cn(
                "w-full rounded-lg px-3 py-2 text-left text-sm font-semibold",
                reportId === r.id ? "bg-[#E8F2FC] text-[#1a4a7a]" : "text-slate-600 hover:bg-white"
              )}
            >
              {r.title}
            </button>
          ))}
        </nav>
        <div className="min-w-0 xl:col-span-9">
          {report.isError ? (
            <QueryErrorState error={report.error} onRetry={() => report.refetch()} />
          ) : report.isPending ? (
            <LoadingState />
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">{report.data.title}</h2>
                  <p className="text-sm text-slate-500">{report.data.description}</p>
                </div>
                <div className="flex gap-2">
                  {report.data.options.length ? (
                    <NativeSelect aria-label="Group by" value={by || report.data.options[0].value} onChange={(e) => setBy(e.target.value)} wrapperClassName="w-48">
                      {report.data.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          By {o.label}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : null}
                  <NativeSelect aria-label="Financial year" value={effectiveFy ?? ""} onChange={(e) => setFyId(e.target.value)} wrapperClassName="w-36">
                    {(cfg?.financial_years ?? []).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </div>
              <KpiRow>
                {report.data.kpis.map((k) => (
                  <KpiTile key={k.label} label={k.label} value={<span className="text-xl">{k.value}</span>} sub={k.sub ?? undefined} />
                ))}
              </KpiRow>
              {report.data.rows.length === 0 ? (
                <EmptyState>No data for this report and period.</EmptyState>
              ) : (
                <>
                  <ReportChart report={report.data} currency={currency} />
                  <ReportTable report={report.data} currency={currency} />
                </>
              )}
            </>
          )}
        </div>
      </div>
    </PageShell>
  );
}

function cell(col: ReportColumn, value: string | number | undefined, currency: string) {
  if (value === undefined || value === null || value === "") return "—";
  if (col.kind === "money") return formatMoney(Number(value), currency);
  if (col.kind === "pct") return formatPct(Number(value));
  return String(value);
}

function drillHref(drill: Record<string, string | string[]>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(drill)) for (const item of Array.isArray(v) ? v : [v]) p.append(k, item);
  return `/opportunities?${p.toString()}`;
}

function ReportTable({ report, currency }: { report: ReportResult; currency: string }) {
  const router = useRouter();
  return (
    <div className="overflow-x-auto rounded-lg border border-[#D0D9E2] bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[#8EBBE0] bg-[#D6E9F8] text-left text-xs font-bold tracking-wide text-[#205889] uppercase">
            {report.columns.map((c) => (
              <th key={c.key} className={cn("px-4 py-3", c.kind !== "text" && "text-right")}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E4E9EE]">
          {report.rows.map((row, i) => (
            <tr
              key={i}
              onClick={row.drill ? () => router.push(drillHref(row.drill!)) : undefined}
              className={cn("bg-white even:bg-[#F8FAFB]", row.drill && "cursor-pointer hover:bg-[#EDF3F7]")}
            >
              {report.columns.map((c) => (
                <td key={c.key} className={cn("px-4 py-2.5", c.kind !== "text" && "text-right tabular-nums")}>
                  {cell(c, row[c.key], currency)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportChart({ report, currency }: { report: ReportResult; currency: string }) {
  if (!report.chart_keys.length) return null;
  const labelOf = (key: string) => report.columns.find((c) => c.key === key)?.label ?? key;
  const money = report.chart_keys.every((k) => report.columns.find((c) => c.key === k)?.kind === "money");
  const rows = report.rows.slice(0, 12);
  return (
    <Card className="mb-5">
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ left: 10, right: 10 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" fontSize={11} interval={0} angle={rows.length > 6 ? -20 : 0} textAnchor={rows.length > 6 ? "end" : "middle"} height={rows.length > 6 ? 60 : 30} />
            <YAxis fontSize={11} width={80} tickFormatter={(v) => (money ? formatMoney(Number(v), currency) : String(v))} />
            <Tooltip formatter={(v, name) => [money ? formatMoney(Number(v), currency) : String(v), name]} />
            <Legend />
            {report.chart_keys.map((k, i) => (
              <Bar key={k} dataKey={k} name={labelOf(k)} fill={CATEGORY_PALETTE[i % CATEGORY_PALETTE.length]} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
