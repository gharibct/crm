"use client";

import * as React from "react";
import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { useInitiativeFunnel, type FunnelBand } from "@/lib/api/analytics";
import { useInitiatives } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Funnel view of the Sales Initiative list (redesign 2026-11). Reached per band and the
// conversion between bands are calculated on the server from stage history
// (services/analytics.initiative_funnel): an initiative reached a band when its furthest
// recorded stage is that band or later. Selecting a band lists what is in it now (paged,
// server-side).

const BAND_TONE: Record<FunnelBand["key"], string> = {
  prospect: "bg-funnel-prospect text-ink",
  lead: "bg-funnel-lead text-ink",
  l3: "bg-funnel-l3 text-ink",
  l2: "bg-funnel-l2 text-white",
  l1: "bg-funnel-l1 text-white",
  won: "bg-funnel-won text-white",
};
// The funnel spans every stage, so the list's stage / state filters don't narrow it.
const STAGE_KEYS = ["state", "main_status", "sub_stage_id", "funnel_code", "attention"];

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);

export function InitiativeFunnelView({ api }: { api: UrlFilter }) {
  const base: UrlFilter = Object.fromEntries(Object.entries(api).filter(([k]) => !STAGE_KEYS.includes(k)));
  const funnel = useInitiativeFunnel(base);
  const [selected, setSelected] = React.useState<FunnelBand["key"]>("l3");

  if (funnel.isLoading) return <LoadingState />;
  if (funnel.isError || !funnel.data) return <QueryErrorState error={funnel.error} onRetry={() => funnel.refetch()} />;
  const d = funnel.data;
  if (!d.bands[0]?.reached) return <EmptyState>No Sales Initiatives match these filters.</EmptyState>;
  const max = Math.max(1, d.bands[0].reached);
  const band = d.bands.find((b) => b.key === selected) ?? d.bands[0];

  const stats = [
    { label: "Win rate", value: pct(d.win_rate), sub: `${d.won_count} won · ${d.lost_count} lost`, tone: "text-ink" },
    { label: "Lost", value: String(d.lost_count), sub: `${formatMoney(d.lost_value_usd)} lost value`, tone: "text-danger" },
    { label: "Open pipeline", value: formatMoney(d.open_value_usd), sub: `${d.open_count} open initiatives`, tone: "text-ink" },
    { label: "Weighted", value: formatMoney(d.open_weighted_usd), sub: "Value × probability", tone: "text-brand" },
    { label: "Avg days in stage", value: d.avg_days_in_stage === null ? "—" : `${d.avg_days_in_stage} days`, sub: "Open initiatives", tone: "text-ink" },
    { label: "Need attention", value: String(d.attention_count), sub: "Past expected close or over 30 days in stage", tone: "text-warning" },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section aria-labelledby="funnel-title" className="rounded-xl border border-line bg-surface px-6 py-5">
          <h2 id="funnel-title" className="text-base font-bold text-ink">Lifecycle funnel</h2>
          <p className="mb-4 text-[13px] text-ink-muted">How many initiatives reached each stage · select a stage to list what&apos;s in it now</p>
          <div className="flex flex-col">
            {d.bands.map((b, i) => {
              const on = b.key === band.key;
              const conv = b.conversion;
              return (
                <div key={b.key}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSelected(b.key)}
                    className={cn(
                      "grid w-full grid-cols-[150px_minmax(0,1fr)_170px] items-center gap-4 rounded-[10px] border px-2.5 py-1.5 text-left",
                      on ? "border-brand bg-brand-wash" : "border-transparent hover:bg-surface-subtle"
                    )}
                  >
                    <span className="text-[13px] font-bold text-ink">{b.label}</span>
                    <span className="flex justify-center">
                      <span
                        className={cn("flex h-10 min-w-16 items-center justify-center text-sm font-bold tabular-nums", BAND_TONE[b.key])}
                        style={{ width: `${(b.reached / max) * 100}%`, clipPath: "polygon(0 0, 100% 0, calc(100% - 14px) 100%, 14px 100%)" }}
                      >
                        {b.reached} reached
                      </span>
                    </span>
                    <span className="flex flex-col text-right text-xs text-ink-muted tabular-nums">
                      <span>
                        <b className="text-[13px] text-ink">{b.now_count}</b> here now · {formatMoney(b.now_value_usd)}
                      </span>
                      <span>{b.key === "won" ? "closed" : b.avg_days_in_stage === null ? "—" : `avg ${b.avg_days_in_stage} days in stage`}</span>
                    </span>
                  </button>
                  {i < d.bands.length - 1 ? (
                    <div className="grid grid-cols-[150px_minmax(0,1fr)_170px] gap-4 px-2.5 py-0.5 text-xs text-ink-muted tabular-nums">
                      <span />
                      <span className="text-center">
                        ↓{" "}
                        <b className={cn(conv === null ? "" : conv >= 0.6 ? "text-success" : conv >= 0.4 ? "text-warning" : "text-danger")}>{pct(conv)}</b> moved on
                      </span>
                      <span />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          <p className="mt-3.5 text-xs text-ink-muted">
            &quot;Reached&quot; counts initiatives whose furthest recorded stage (Stage history) is at or past the band, so a skipped stage still
            counts as passed. Lost ({d.lost_count}) and discontinued ({d.discontinued_count}) initiatives count up to where they got and are never
            &quot;here now&quot;.
          </p>
        </section>

        <aside aria-label="Funnel totals" className="grid grid-cols-2 gap-3">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-line bg-surface p-3.5">
              <div className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{s.label}</div>
              <div className={cn("text-2xl font-bold tabular-nums", s.tone)}>{s.value}</div>
              <div className="text-xs text-ink-muted">{s.sub}</div>
            </div>
          ))}
        </aside>
      </div>

      <BandList key={band.key} band={band} base={base} />
    </div>
  );
}

/** What's in the selected band now: the list endpoint with the band's drill filters. */
function BandList({ band, base }: { band: FunnelBand; base: UrlFilter }) {
  const [skip, setSkip] = React.useState(0);
  const PAGE = useFitPageSize(72);
  const list = useInitiatives({ ...base, ...band.drill }, { skip, limit: PAGE, sort: "-value" });
  return (
    <section aria-labelledby="band-title" className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-4 pb-2.5">
        <h2 id="band-title" className="text-[15px] font-semibold text-ink">In {band.label} now</h2>
        <span className="text-[13px] text-ink-muted tabular-nums">
          {band.now_count} initiative{band.now_count === 1 ? "" : "s"} · {formatMoney(band.now_value_usd)}
        </span>
      </div>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <div className="px-5 pb-5">
          <EmptyState>Nothing is in this stage now.</EmptyState>
        </div>
      ) : (
        <>
          <ul>
            {list.data.items.map((si) => (
              <li key={si.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_90px_110px] items-center gap-3 border-t border-line-soft px-5 py-2.5 text-[13px]">
                <span className="min-w-0">
                  <Link href={`/initiatives/${si.id}`} className="font-semibold text-ink hover:underline">
                    {si.name}
                  </Link>
                  <span className="block truncate text-xs text-ink-muted">{si.account_name}</span>
                </span>
                <span className="truncate">{si.stage_type === "open" ? si.sub_stage_name : `Closed ${si.actual_close_date ? formatDayMonYear(si.actual_close_date) : ""}`}</span>
                <span className="truncate text-ink-body">{si.owner_name}</span>
                <span className="text-right font-semibold tabular-nums">{formatMoney(si.estimated_value_usd)}</span>
                <span className="text-right text-ink-muted tabular-nums">
                  {si.stage_type === "open" ? `${si.days_in_stage} days` : si.funnel_code === "L0-X" ? "Extension" : "Won"}
                </span>
              </li>
            ))}
          </ul>
          <div className="border-t border-line-soft px-4 py-1">
            <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
          </div>
        </>
      )}
    </section>
  );
}
