"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { EmptyState } from "@/components/forms/empty-state";
import type { BreakdownRow, QuarterBucket, StageBucket } from "@/lib/api/analytics";
import { SERIES } from "@/lib/crm-colors";
import { formatMoney } from "@/lib/money";

// Every bar is clickable and calls onDrill with what it represents; callers turn
// that into an /opportunities link with the matching filter.

const axisMoney = (currency: string) => (v: number) => formatMoney(v, currency);

export function StageChart({
  data,
  currency,
  onDrill,
}: {
  data: StageBucket[];
  currency: string;
  onDrill: (stageId: string) => void;
}) {
  if (!data.some((d) => d.count)) return <EmptyState>No open pipeline in this selection.</EmptyState>;
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 20, right: 20 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tickFormatter={axisMoney(currency)} fontSize={11} />
          <YAxis type="category" dataKey="name" width={110} fontSize={12} />
          <Tooltip
            formatter={(v, name) => [formatMoney(Number(v), currency), name === "value" ? "Open value" : "Weighted"]}
            labelFormatter={(label, payload) => `${label} · ${payload?.[0]?.payload?.count ?? 0} deals`}
          />
          <Bar dataKey="value" name="value" cursor="pointer" onClick={(d) => onDrill((d as unknown as StageBucket).stage_id)}>
            {data.map((d) => (
              <Cell key={d.stage_id} fill={d.color} />
            ))}
          </Bar>
          <Bar dataKey="weighted" name="weighted" fill={SERIES.weighted} cursor="pointer" onClick={(d) => onDrill((d as unknown as StageBucket).stage_id)} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function QuarterChart({
  data,
  currency,
  onDrill,
}: {
  data: QuarterBucket[];
  currency: string;
  onDrill: (quarterKey: string, status: "open" | "won") => void;
}) {
  if (!data.length) return <EmptyState>No data for this selection.</EmptyState>;
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ left: 10, right: 10 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" fontSize={11} />
          <YAxis tickFormatter={axisMoney(currency)} fontSize={11} width={80} />
          <Tooltip formatter={(v, name) => [formatMoney(Number(v), currency), name]} />
          <Legend />
          <Bar dataKey="won" name="Won" fill={SERIES.won} cursor="pointer" onClick={(d) => onDrill((d as unknown as QuarterBucket).key, "won")} />
          <Bar dataKey="open" name="Open" fill={SERIES.open} cursor="pointer" onClick={(d) => onDrill((d as unknown as QuarterBucket).key, "open")} />
          <Bar dataKey="weighted" name="Weighted" fill={SERIES.weighted} cursor="pointer" onClick={(d) => onDrill((d as unknown as QuarterBucket).key, "open")} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BreakdownChart({
  data,
  currency,
  onDrill,
}: {
  data: BreakdownRow[];
  currency: string;
  onDrill: (key: string, status: "open" | "won") => void;
}) {
  if (!data.length) return <EmptyState>No data for this selection.</EmptyState>;
  const rows = data.slice(0, 12);
  return (
    <div style={{ height: Math.max(220, rows.length * 34 + 60) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ left: 20, right: 20 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tickFormatter={axisMoney(currency)} fontSize={11} />
          <YAxis type="category" dataKey="label" width={150} fontSize={12} />
          <Tooltip formatter={(v, name) => [formatMoney(Number(v), currency), name]} />
          <Legend />
          <Bar dataKey="open" name="Open pipeline" stackId="a" fill={SERIES.open} cursor="pointer" onClick={(d) => onDrill((d as unknown as BreakdownRow).key, "open")} />
          <Bar dataKey="won" name="Won" stackId="a" fill={SERIES.won} cursor="pointer" onClick={(d) => onDrill((d as unknown as BreakdownRow).key, "won")} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TargetQuarterChart({
  targets,
  won,
  open,
  labels,
  currency,
  onDrill,
}: {
  targets: number[];
  won: number[];
  open: number[];
  labels: string[];
  currency: string;
  onDrill?: (quarter: number, status: "open" | "won") => void;
}) {
  const data = labels.map((label, i) => ({ label, target: targets[i] ?? 0, won: won[i] ?? 0, open: open[i] ?? 0, i }));
  type Row = (typeof data)[number];
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ left: 10, right: 10 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" fontSize={11} />
          <YAxis tickFormatter={axisMoney(currency)} fontSize={11} width={80} />
          <Tooltip formatter={(v, name) => [formatMoney(Number(v), currency), name]} />
          <Legend />
          <Bar dataKey="target" name="Target" fill={SERIES.target} />
          <Bar dataKey="won" name="Won" fill={SERIES.won} cursor="pointer" onClick={(d) => onDrill?.((d as unknown as Row).i, "won")} />
          <Bar dataKey="open" name="Open pipeline" fill={SERIES.open} cursor="pointer" onClick={(d) => onDrill?.((d as unknown as Row).i, "open")} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ProgressBar({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
      <div
        className={pct >= 60 ? "h-full rounded-full bg-emerald-500" : pct >= 40 ? "h-full rounded-full bg-amber-500" : "h-full rounded-full bg-red-500"}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
