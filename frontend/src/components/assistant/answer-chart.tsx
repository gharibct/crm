"use client";

import { useRouter } from "next/navigation";
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { AnswerChart as Chart } from "@/lib/api/assistant";
import { formatMoney } from "@/lib/money";
import { formatValue, tokenColor } from "./format";

// Recharts renderer for the answer's charts (docs/AI_ASSISTANT.md 9.3). Every colour is a theme token: the series
// carry token names from the server, axes and grid use the ink / line tokens. bar = horizontal bars (categories),
// column = vertical (periods); `marker_key` (the target) is drawn as a tick over the bars, not as a bar.

const HEIGHT = 220;
const AXIS = { fill: tokenColor("ink-muted"), fontSize: 11 };
// Donuts have no series per slice; these tokens give the slices their colours in order.
const SLICE_TOKENS = ["forecast-commit", "forecast-best", "forecast-pipeline", "bar-weighted", "perf-below", "perf-won"];

type Row = Record<string, number | string | null>;

export function AnswerChart({ chart, currency }: { chart: Chart; currency: string }) {
  const router = useRouter();
  const fmt = (v: unknown) => formatValue(v, chart.unit, currency);
  const tick = (v: number) => (chart.unit === "money" ? formatMoney(v, currency) : chart.unit === "percent" ? `${v}%` : v.toLocaleString());
  const rows: Row[] = chart.points.map((p) => ({ label: p.label, href: p.href, ...p.values }));
  const open = (row: unknown) => {
    const href = (row as { href?: string | null } | undefined)?.href ?? (row as { payload?: Row })?.payload?.href;
    if (typeof href === "string" && href) router.push(href);
  };

  if (chart.kind === "donut") {
    const s = chart.series[0];
    return (
      <Frame title={chart.title}>
        <ResponsiveContainer width="100%" height={HEIGHT}>
          <PieChart>
            <Pie data={rows} dataKey={s.key} nameKey="label" innerRadius="55%" outerRadius="85%" onClick={open}>
              {rows.map((r, i) => (
                <Cell key={String(r.label)} fill={tokenColor(SLICE_TOKENS[i % SLICE_TOKENS.length])} cursor={r.href ? "pointer" : undefined} />
              ))}
            </Pie>
            <Tooltip formatter={(v) => fmt(v)} />
          </PieChart>
        </ResponsiveContainer>
      </Frame>
    );
  }

  const horizontal = chart.kind === "bar" || chart.kind === "stacked_bar";
  const stacked = chart.kind === "stacked_bar" || chart.kind === "stacked_column";
  const bars = chart.series.filter((s) => s.key !== chart.marker_key);
  const marker = chart.series.find((s) => s.key === chart.marker_key);
  // Horizontal bars grow with the number of categories so labels stay readable.
  const height = horizontal ? Math.max(HEIGHT, rows.length * 28 + 40) : HEIGHT;

  return (
    <Frame title={chart.title}>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={rows} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={tokenColor("line-soft")} horizontal={!horizontal} vertical={horizontal} />
          {horizontal ? (
            <>
              <XAxis type="number" tick={AXIS} tickFormatter={tick} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey="label" tick={AXIS} width={120} axisLine={false} tickLine={false} />
            </>
          ) : (
            <>
              <XAxis type="category" dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
              <YAxis type="number" tick={AXIS} tickFormatter={tick} width={64} axisLine={false} tickLine={false} />
            </>
          )}
          <Tooltip
            cursor={{ fill: tokenColor("brand-wash") }}
            formatter={(v, name) => [fmt(v), chart.series.find((s) => s.key === name)?.label ?? String(name)]}
          />
          {bars.map((s) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.key}
              stackId={stacked ? "stack" : undefined}
              fill={tokenColor(s.token)}
              radius={stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
              maxBarSize={28}
              cursor={rows.some((r) => r.href) ? "pointer" : undefined}
              onClick={open}
            />
          ))}
          {marker ? (
            <Line
              dataKey={marker.key}
              name={marker.key}
              stroke="none"
              isAnimationActive={false}
              legendType="none"
              activeDot={false}
              dot={(props: { cx?: number; cy?: number; index?: number; value?: unknown }) => {
                const { cx, cy, index, value } = props;
                if (cx == null || cy == null || value == null) return <g key={`m-${index}`} />;
                return horizontal ? (
                  <line key={`m-${index}`} x1={cx} x2={cx} y1={cy - 12} y2={cy + 12} stroke={tokenColor(marker.token)} strokeWidth={3} />
                ) : (
                  <line key={`m-${index}`} x1={cx - 14} x2={cx + 14} y1={cy} y2={cy} stroke={tokenColor(marker.token)} strokeWidth={3} />
                );
              }}
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
      {chart.series.length > 1 ? (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
          {chart.series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className={s.key === chart.marker_key ? "h-0.5 w-3" : "size-2.5 rounded-sm"}
                style={{ background: tokenColor(s.token) }}
              />
              {s.label}
            </span>
          ))}
        </div>
      ) : null}
    </Frame>
  );
}

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <figure className="min-w-0 rounded-card border border-glass-line bg-glass-card p-4 shadow-card">
      <figcaption className="mb-2 text-sm font-semibold text-ink">{title}</figcaption>
      {children}
    </figure>
  );
}
