"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { ExportButton } from "@/components/forms/export-button";
import { Def, Empty, Pager, Person, ROW, SortTh, TD } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { useOpportunityFunnel, type FunnelBand } from "@/lib/api/analytics";
import { useOpportunities, fetchAllOpportunities, type Opportunity } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Funnel view of the Opportunity list (UX redesign: Mixpanel-style drop-off columns). Reached per band and
// the conversion between bands come from the server from stage history (services/analytics.opportunity_funnel):
// an opportunity reached a band when its furthest recorded stage is that band or later. Solid = reached, faint
// cap = lost since the band before. Selecting a band lists what is in it now (paged, server-side).

const BAND: Record<string, { name: string; sub?: string; fill: string }> = {
  l3: { name: "Opportunity", sub: "L3 · Pipeline", fill: "bg-funnel-l3" },
  l2: { name: "Opportunity", sub: "L2 · Best case", fill: "bg-funnel-l2" },
  l1: { name: "Opportunity", sub: "L1 · Commit", fill: "bg-funnel-l1" },
  won: { name: "Closed won", fill: "bg-funnel-won" },
};
// The funnel spans every stage, so the list's stage / state filters don't narrow it.
const STAGE_KEYS = ["state", "sub_stage_id", "funnel_code", "attention"];
const PER_PAGE = 10;
const PLOT = 200 - 26; // plot height minus the number above the bar (px)

const pctOf = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 100));

function Fk({ k, v, sub, tone }: { k: React.ReactNode; v: string; sub: string; tone?: "neg" | "warn" }) {
  return (
    <div className="rounded-tile border border-field-border bg-surface px-4 py-3.5">
      <div className="text-xs text-ink-muted">{k}</div>
      <div
        className={cn(
          "mt-1.5 text-2xl leading-[1.1] font-medium tracking-[-.02em] tabular-nums",
          tone === "neg" ? "text-danger" : tone === "warn" ? "text-warning" : "text-ink",
        )}
      >
        {v}
      </div>
      <div className="mt-1 text-xs text-ink-muted">{sub}</div>
    </div>
  );
}

export function OpportunityFunnelView({ api }: { api: UrlFilter }) {
  const base: UrlFilter = Object.fromEntries(Object.entries(api).filter(([k]) => !STAGE_KEYS.includes(k)));
  const funnel = useOpportunityFunnel(base);
  const [selected, setSelected] = React.useState<FunnelBand["key"]>("l3");

  if (funnel.isLoading) return <LoadingState />;
  if (funnel.isError || !funnel.data) return <QueryErrorState error={funnel.error} onRetry={() => funnel.refetch()} />;
  const d = funnel.data;
  if (!d.bands[0]?.reached) return <Empty title="No opportunities match">Nothing matches these filters.</Empty>;
  const max = Math.max(1, d.bands[0].reached);
  const band = d.bands.find((b) => b.key === selected) ?? d.bands[0];
  const winRate = pctOf(d.win_rate);

  return (
    <>
      <div className="flex flex-col gap-5">
        <div>
          <h3 className="mb-0.5 text-md font-semibold text-ink">Lifecycle funnel</h3>
          <p className="text-xs text-ink-muted">
            How many opportunities reached each stage · solid = reached, faint = lost since the stage before · select a stage to list
            what&apos;s in it now
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Fk k="Win rate" v={winRate == null ? "—" : `${winRate}%`} sub={`${d.won_count} won · ${d.lost_count} lost`} />
          <Fk k="Lost" v={String(d.lost_count)} sub={`${formatMoney(d.lost_value_usd)} lost value`} tone={d.lost_count ? "neg" : undefined} />
          <Fk k="Open pipeline" v={formatMoney(d.open_value_usd)} sub={`${d.open_count} open opportunities`} />
          <Fk k={<Def tip="Σ value × probability.">Weighted</Def>} v={formatMoney(d.open_weighted_usd)} sub="Value × probability" />
          <Fk k="Avg days in stage" v={d.avg_days_in_stage == null ? "—" : `${d.avg_days_in_stage} days`} sub="Open opportunities" />
          <Fk
            k={<Def tip="No next step, close date passed, more than 30 days in the stage, or open more than 90 days.">Need attention</Def>}
            v={String(d.attention_count)}
            sub="Open opportunities"
            tone={d.attention_count ? "warn" : undefined}
          />
        </div>
        <div>
          <div className="grid grid-cols-3 gap-2 md:grid-cols-6">
            {d.bands.map((b, i) => {
              const meta = BAND[b.key] ?? { name: b.label, fill: "bg-funnel-l3" };
              const prev = i ? d.bands[i - 1].reached : b.reached;
              const hb = (b.reached / max) * PLOT;
              const hd = ((prev - b.reached) / max) * PLOT;
              const conv = i ? pctOf(b.conversion) : null;
              const on = band.key === b.key;
              return (
                <button
                  key={b.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSelected(b.key)}
                  title={`${meta.name}${meta.sub ? ` · ${meta.sub}` : ""}\nReached ${b.reached}${i ? `\nLost since the stage before ${prev - b.reached}` : ""}\nHere now ${b.now_count} · ${formatMoney(b.now_value_usd)}`}
                  className={cn("flex min-w-0 flex-col items-stretch rounded-tile px-2.5 pt-2.5 pb-3 text-left transition-colors hover:bg-brand-wash", on && "bg-brand-wash")}
                >
                  <span className="flex h-[200px] flex-col justify-end">
                    <span className="mb-1.5 text-center text-sm font-semibold text-ink tabular-nums">{b.reached}</span>
                    {hd > 0 ? <span className={cn("rounded-t-sm opacity-[.22]", meta.fill)} style={{ height: `${hd.toFixed(1)}px` }} /> : null}
                    <span
                      className={cn("transition-[height] duration-500", meta.fill, hd > 0 ? "rounded-b-sm" : "rounded-sm")}
                      style={{ height: `${Math.max(hb, 2).toFixed(1)}px` }}
                    />
                  </span>
                  <span className="mt-2 text-center text-xs text-ink-muted">
                    {conv == null ? (
                      "reached"
                    ) : (
                      <>
                        <b className={cn("font-semibold", conv < 70 ? "text-warning" : "text-success-strong")}>{conv}%</b> moved on
                      </>
                    )}
                  </span>
                  <span className="mt-2.5 border-t border-line pt-2.5 text-sm font-medium whitespace-nowrap text-ink">
                    {meta.name}
                    <small className="block text-xs font-normal text-ink-muted">{meta.sub ?? " "}</small>
                  </span>
                  <span className="mt-1.5 text-xs leading-[1.45] text-ink-muted">
                    <b className="font-semibold text-ink">{b.now_count}</b> here now · {formatMoney(b.now_value_usd)}
                    <br />
                    {b.key === "won" ? "closed" : b.avg_days_in_stage == null ? "none here now" : `avg ${b.avg_days_in_stage} days`}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-3.5 text-xs text-ink-muted">
            <Def tip="Counted from each opportunity's stage history.">&ldquo;Reached&rdquo;</Def> counts opportunities whose furthest recorded stage is at or
            past the band, so a skipped stage still counts as passed. Lost ({d.lost_count}) opportunities count up
            to where they got and are never &ldquo;here now&rdquo;; {d.on_hold_count} on hold count nowhere until resumed.
          </p>
        </div>
      </div>
      <BandList key={band.key} band={band} base={base} />
    </>
  );
}

/** What's in the selected band now: the list endpoint with the band's drill filters. */
function BandList({ band, base }: { band: FunnelBand; base: UrlFilter }) {
  const router = useRouter();
  const [skip, setSkip] = React.useState(0);
  const list = useOpportunities({ ...base, ...band.drill }, { skip, limit: PER_PAGE, sort: "-value" });
  const meta = BAND[band.key] ?? { name: band.label, fill: "bg-funnel-l3" };
  const won = band.key === "won";
  return (
    <section aria-labelledby="band-title" className="-mx-5 mt-6 border-t border-line pt-5 sm:-mx-6">
      <div className="mb-1 flex flex-wrap items-baseline gap-2.5 px-5 sm:px-6">
        <b id="band-title" className="text-md font-semibold text-ink">
          In {meta.name.toLowerCase()}
          {meta.sub ? ` · ${meta.sub.split(" · ")[0]}` : ""} now
        </b>
        <ExportButton
          size="sm"
          className="order-last ml-auto"
          title={`Opportunities in ${meta.name.toLowerCase()} now`}
          columns={[
            { header: "ID", value: (si: Opportunity) => si.code },
            { header: "Legacy ID", value: (si) => si.legacy_code },
            { header: "Opportunity", value: (si) => si.name },
            { header: "Account", value: (si) => si.account_name },
            { header: "Stage", value: (si) => si.sub_stage_name },
            { header: "Funnel code", value: (si) => si.funnel_code },
            { header: "Owner", value: (si) => si.owner_name },
            { header: "Value (USD)", value: (si) => si.estimated_value_usd, money: true },
            { header: "Closed", value: (si) => si.actual_close_date },
            { header: "Days in stage", value: (si) => si.days_in_stage },
          ]}
          rows={() => fetchAllOpportunities({ ...base, ...band.drill }, "-value")}
          disabled={!list.data?.total}
        />
        <span className="text-xs text-ink-muted tabular-nums">
          {band.now_count} opportunity{band.now_count === 1 ? "" : "s"} · {formatMoney(band.now_value_usd)} · select a row to open it
        </span>
      </div>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <Empty title="Nothing here now">No opportunities are in this stage under the current filters.</Empty>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] table-fixed border-collapse text-sm">
              <colgroup>
                <col className="w-[34%]" />
                <col className="w-[24%]" />
                <col className="w-[18%]" />
                <col className="w-[12%]" />
                <col className="w-[12%]" />
              </colgroup>
              <thead className="border-b border-line">
                <tr>
                  <SortTh label="Opportunity" />
                  <SortTh label="Stage" />
                  <SortTh label="Owner" />
                  <SortTh label="Value" right />
                  <SortTh label={won ? "Closed" : "Days in stage"} right />
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((si) => {
                  const open = () => router.push(`/opportunities/${si.id}`);
                  return (
                    <tr key={si.id} tabIndex={0} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()} className={ROW}>
                      <td className={TD}>
                        <div className="truncate font-medium text-ink">{si.name}</div>
                        <div className="mt-0.5 truncate text-xs text-ink-muted">{si.account_name}</div>
                      </td>
                      <td className={cn(TD, "truncate")}>{si.funnel_code === "L0-X" ? "Extension" : si.sub_stage_name}</td>
                      <td className={TD}>
                        <Person name={si.owner_name} />
                      </td>
                      <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{formatMoney(si.estimated_value_usd)}</td>
                      <td className={cn(TD, "text-right tabular-nums")}>
                        {won ? (
                          si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"
                        ) : (
                          <span className={cn(si.days_in_stage > 90 && "font-medium text-danger")}>{si.days_in_stage} days</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {list.data.total > PER_PAGE ? <Pager skip={skip} limit={PER_PAGE} total={list.data.total} onPage={setSkip} /> : null}
        </>
      )}
    </section>
  );
}
