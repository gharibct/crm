import * as React from "react";

import type { Bucket, ForecastCategory } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { LEVEL_HINT } from "@/lib/funnel-levels";
import { GEO_MAP_REGION } from "@/lib/geo-map";
import { WORLD_DOT_MAP, type MapRegion } from "@/lib/world-dot-map";
import { OwnerListDialog } from "./owner-list-dialog";
import { AGE_SHORT, CATEGORY_SWATCH, Card, Def, SoWhat, Swatch, pct, plural } from "./ui";

const tipOf = (title: string, b: Bucket) =>
  `${title}\nGross ${formatMoney(b.value)}\nWeighted ${formatMoney(b.weighted)}\nDeals ${b.count}`;

/** Pipeline mix: three chunky pills (share of open value per funnel level L1 / L2 / L3), then the values. */
export function PipelineMix({
  buckets,
  selected,
  onPick,
  empty,
}: {
  buckets: Bucket[];
  selected: string | null;
  onPick: (b: Bucket) => void;
  empty: React.ReactNode;
}) {
  const tot = buckets.reduce((s, b) => s + b.value, 0);
  const top = [...buckets].sort((a, b) => b.value - a.value)[0];
  const anyOn = buckets.some((b) => b.key === selected);
  const where: Record<string, string> = {
    Pipeline: "at L3 (early stage)",
    "Best case": "at L2 (proposal)",
    Commit: "at L1 (negotiation or contract)",
  };
  return (
    <Card
      aria-labelledby="mix-h"
      className="flex-1"
      title={<span id="mix-h">Pipeline mix</span>}
      subtitle="Share of open value by funnel level · select one to see its deals"
    >
      {tot ? (
        <>
          <div className="mt-1 flex gap-1.5">
            {buckets
              .filter((b) => b.value > 0)
              .map((b) => {
                const on = b.key === selected;
                return (
                  <button
                    key={b.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onPick(b)}
                    title={tipOf(b.funnel_code ?? b.label, b)}
                    style={{ flex: Math.max(b.value / tot, 0.1) }}
                    className={cn("flex min-w-0 flex-col gap-2 text-left transition-opacity", anyOn && !on && "opacity-35")}
                  >
                    <span className="text-sm font-semibold text-ink tabular-nums">{pct(b.value, tot)}%</span>
                    <span
                      className={cn(
                        "block h-11 rounded-tile transition-[filter] hover:brightness-95",
                        b.key === "Pipeline" ? "bg-hatch" : CATEGORY_SWATCH[b.key as ForecastCategory],
                        on && "shadow-mark",
                      )}
                    />
                  </button>
                );
              })}
          </div>
          <div className="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-3">
            {buckets.map((b) => (
              <button
                key={b.key}
                type="button"
                aria-pressed={b.key === selected}
                onClick={() => onPick(b)}
                className={cn(
                  "-m-3 flex flex-col gap-1 rounded-tile p-3 text-left transition-colors hover:bg-brand-wash",
                  b.key === selected && "bg-brand-wash",
                )}
              >
                <span className="flex items-center gap-[7px] text-sm text-ink-muted">
                  <Swatch className={CATEGORY_SWATCH[b.key as ForecastCategory]} />
                  <Def tip={LEVEL_HINT[(b.funnel_code ?? "L3") as keyof typeof LEVEL_HINT]}>{b.funnel_code ?? b.label}</Def>
                </span>
                <span className="text-xl font-medium tracking-tight text-ink tabular-nums">{formatMoney(b.value)}</span>
                <span className="text-xs text-ink-muted">
                  {formatMoney(b.weighted)} weighted · {plural(b.count, "deal")}
                </span>
              </button>
            ))}
          </div>
          <SoWhat>
            <b>{pct(top.value, tot)}%</b> of open value is {where[top.key]}.
          </SoWhat>
        </>
      ) : (
        empty
      )}
    </Card>
  );
}

const COLS = 10;
const ROWS = 7;
const UNITS = [25e3, 50e3, 100e3, 250e3, 500e3, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8];

/** Days in stage as dot columns: one dot = a fixed slice of open value, so column height reads as value. */
export function AgeDots({
  buckets,
  selected,
  onPick,
  empty,
}: {
  buckets: Bucket[];
  selected: string | null;
  onPick: (b: Bucket) => void;
  empty: React.ReactNode;
}) {
  const tot = buckets.reduce((s, b) => s + b.value, 0);
  const maxG = Math.max(1, ...buckets.map((b) => b.value));
  const unit = UNITS.find((u) => maxG / u <= COLS * ROWS) ?? Math.ceil(maxG / (COLS * ROWS));
  const anyOn = buckets.some((b) => b.key === selected);
  const old = buckets.find((b) => b.key === "90+");
  return (
    <Card
      aria-labelledby="ag-h"
      className="flex-1"
      title={<span id="ag-h">Days in stage</span>}
      subtitle="Open value by time in the current stage · select a column to see its deals"
      aside={
        <span className="inline-flex items-center gap-1.5 text-xs text-ink-body">
          <i aria-hidden className="size-2 rounded-full bg-forecast-best" />1 dot = {formatMoney(unit)}
        </span>
      }
    >
      {tot ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {buckets.map((b) => {
              const on = b.key === selected;
              const key = b.key === "90+";
              const filled = b.value ? Math.max(1, Math.round(b.value / unit)) : 0;
              return (
                <button
                  key={b.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onPick(b)}
                  title={tipOf(`${b.label} in stage`, b)}
                  className={cn(
                    "flex flex-col items-start gap-0.5 rounded-card p-3 text-left transition-[background-color,opacity]",
                    on ? "bg-info-soft" : "hover:bg-brand-wash",
                    anyOn && !on && "opacity-40",
                  )}
                >
                  <span aria-hidden className="mb-2.5 grid w-full grid-cols-10 gap-[5px]">
                    {Array.from({ length: COLS * ROWS }, (_, i) => {
                      const row = Math.floor(i / COLS);
                      const isFilled = (ROWS - 1 - row) * COLS + (i % COLS) < filled;
                      return (
                        <i
                          key={i}
                          className={cn(
                            "block aspect-square rounded-full",
                            isFilled ? (key ? "bg-forecast-won" : "bg-forecast-best") : "bg-dot-empty",
                          )}
                        />
                      );
                    })}
                  </span>
                  <span className="text-xs text-ink-muted">{AGE_SHORT[b.key] ?? b.label}</span>
                  <span className="text-lg font-medium text-ink tabular-nums">{formatMoney(b.value)}</span>
                  <span className={cn("text-xs", key && b.count ? "text-danger" : "text-ink-muted")}>
                    {plural(b.count, "deal")}
                  </span>
                </button>
              );
            })}
          </div>
          <SoWhat>
            <b>{pct(old?.value ?? 0, tot)}%</b> has sat over 90 days in its stage.
          </SoWhat>
        </>
      ) : (
        empty
      )}
    </Card>
  );
}

/** Sequential shade: darker = more open value (never a forecast-category colour meaning). */
function level(v: number, max: number) {
  if (!v) return "none";
  const r = v / max;
  return r > 0.8 ? "high" : r > 0.45 ? "mid" : "low";
}
const BG = { none: "bg-geo-none", low: "bg-geo-low", mid: "bg-geo-mid", high: "bg-geo-high" };
const FILL = { none: "fill-geo-none", low: "fill-geo-low", mid: "fill-geo-mid", high: "fill-geo-high" };
const shade = (v: number, max: number) => BG[level(v, max)];

const M = WORLD_DOT_MAP;
const Dots = ({ pts }: { pts: [number, number][] }) => (
  <>
    {pts.map(([x, y]) => (
      <circle key={`${x},${y}`} cx={x} cy={y} r={M.r} />
    ))}
  </>
);

/** Most sales owners listed as bars; the rest are summed in one "others" row so the card keeps its height. */
const OWNERS_SHOWN = 8;

/** By sales owner (user decision 2026-11-28, replaced By sales team), under a dot map of the geographies
 *  (lib/world-dot-map.ts). One rule for map and bars alike: darker = more open value. A geography with no map region
 *  (lib/geo-map.ts) shows as a chip under the map. */
export function OwnerGeoCard({
  owners,
  geographies,
  selected,
  onOwner,
  onGeo,
  empty,
  className,
}: {
  owners: Bucket[];
  geographies: Bucket[];
  selected: string | null;
  onOwner: (b: Bucket) => void;
  onGeo: (b: Bucket) => void;
  empty: React.ReactNode;
  className?: string;
}) {
  const tot = owners.reduce((s, b) => s + b.value, 0);
  const gTot = geographies.reduce((s, b) => s + b.value, 0);
  const tMax = Math.max(1, ...owners.map((b) => b.value));
  const shown = owners.slice(0, OWNERS_SHOWN);
  const rest = owners.slice(OWNERS_SHOWN);
  const restValue = rest.reduce((s, b) => s + b.value, 0);
  const restCount = rest.reduce((s, b) => s + b.count, 0);
  // "N other owners" opens every owner in a popup grid; it stays highlighted while one of them is drilled into.
  const [showAll, setShowAll] = React.useState(false);
  const restSelected = rest.some((b) => `owner:${b.key}` === selected);
  const gMax = Math.max(1, ...geographies.map((b) => b.value));
  const geoShown = geographies.filter((g) => g.value > 0);
  const anyGeo = geographies.some((g) => `geo:${g.key}` === selected);
  const structure = useSalesStructure().data;
  const codeOf = (id: string) => structure?.geographies.find((g) => g.id === id)?.code ?? "";
  const placed = geographies
    .map((g) => ({ g, region: GEO_MAP_REGION[codeOf(g.key).toUpperCase()] ?? GEO_MAP_REGION[g.label.toUpperCase()] }))
    .filter((x): x is { g: Bucket; region: MapRegion } => Boolean(x.g.key && x.region));
  const lit = new Set(placed.map((x) => x.region));
  const unplaced = geoShown.filter((g) => !placed.some((x) => x.g === g));
  const geoTitle = `Open pipeline by geography: ${geographies.map((g) => `${g.label} ${formatMoney(g.value)}`).join(", ")}`;
  return (
    <Card
      aria-labelledby="tm-h"
      className={className}
      title={<span id="tm-h">By sales owner</span>}
      subtitle="Share of open value · select to see deals"
      aside={
        <span aria-label="Darker means more open value" className="inline-flex items-center gap-1 text-xs text-ink-body">
          <span className="mr-1">Less</span>
          <i className="h-2.5 w-3 rounded-xs bg-geo-low" />
          <i className="h-2.5 w-3 rounded-xs bg-geo-mid" />
          <i className="h-2.5 w-3 rounded-xs bg-geo-high" />
          <span className="ml-1">More</span>
        </span>
      }
    >
      {tot ? (
        <>
          <div className="relative mb-2 rounded-card bg-geo">
            <svg viewBox={`0 0 ${M.w} ${M.h}`} role="img" aria-label={geoTitle} className="block h-auto w-full">
              <g className="fill-bar-gross">
                <Dots pts={M.dots[""]} />
                {(["us", "mea", "apac"] as const)
                  .filter((r) => !lit.has(r))
                  .map((r) => (
                    <Dots key={r} pts={M.dots[r]} />
                  ))}
              </g>
              {placed.map(({ g, region }) => {
                const on = `geo:${g.key}` === selected;
                return (
                  <g
                    key={g.key}
                    onClick={() => onGeo(g)}
                    className={cn(
                      "cursor-pointer transition-opacity hover:opacity-80",
                      FILL[level(g.value, gMax)],
                      anyGeo && !on && "opacity-30",
                    )}
                  >
                    <Dots pts={M.dots[region]} />
                  </g>
                );
              })}
            </svg>
            {placed.map(({ g, region }) => {
              const on = `geo:${g.key}` === selected;
              const [x, y] = M.labels[region];
              return (
                <button
                  key={g.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onGeo(g)}
                  title={tipOf(g.label, g)}
                  style={{ left: `${((x / M.w) * 100).toFixed(1)}%`, top: `${((y / M.h) * 100).toFixed(1)}%` }}
                  className={cn(
                    "absolute flex -translate-1/2 flex-col items-center gap-px rounded-control border bg-surface/95 px-2.5 py-1.5 whitespace-nowrap shadow-raise",
                    on ? "border-forecast-commit" : "border-field-border hover:border-forecast-commit",
                  )}
                >
                  <b className="text-xs font-semibold text-ink">{g.label}</b>
                  <span className="text-xs text-ink-muted tabular-nums">
                    {formatMoney(g.value)} · {pct(g.value, gTot)}%
                  </span>
                </button>
              );
            })}
          </div>
          {unplaced.length ? (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {unplaced.map((g) => (
                <button
                  key={g.key || "none"}
                  type="button"
                  disabled={!g.key}
                  aria-pressed={`geo:${g.key}` === selected}
                  onClick={() => onGeo(g)}
                  className="inline-flex items-center gap-1.5 rounded-pill border border-field-border bg-surface px-2.5 py-1 text-xs text-ink-body enabled:hover:border-forecast-commit disabled:cursor-default"
                >
                  <i aria-hidden className={cn("size-2 rounded-full", shade(g.value, gMax))} />
                  {g.label} · {formatMoney(g.value)}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-col border-t border-line">
            {shown.map((t) => {
              const on = `owner:${t.key}` === selected;
              return (
                <button
                  key={t.key || "none"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onOwner(t)}
                  title={tipOf(t.label, t)}
                  className={cn(
                    "-mx-2 grid w-[calc(100%+16px)] grid-cols-[minmax(0,1.3fr)_minmax(60px,1fr)_72px_40px] items-center gap-3.5 rounded-tile border-b border-line px-2 py-[7px] text-left last:border-b-0 enabled:hover:bg-brand-wash disabled:cursor-default",
                    on && "bg-brand-wash",
                  )}
                >
                  <span className={cn("truncate text-sm font-medium", t.count ? "text-ink-body" : "text-ink-muted")}>{t.label}</span>
                  <span className="block h-3 overflow-hidden rounded-xs bg-bar-track">
                    <i className={cn("block h-full rounded-xs", shade(t.value, tMax))} style={{ width: `${((t.value / tMax) * 100).toFixed(1)}%` }} />
                  </span>
                  <span className="text-right text-sm font-medium text-ink tabular-nums">
                    {t.count ? formatMoney(t.value) : "—"}
                    <small className="block text-xs font-normal text-ink-muted">{t.count ? plural(t.count, "deal") : "No deals"}</small>
                  </span>
                  <span className="text-right text-md font-semibold text-ink tabular-nums">{t.count ? `${pct(t.value, tot)}%` : ""}</span>
                </button>
              );
            })}
            {rest.length ? (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setShowAll(true)}
                title="See every sales owner"
                className={cn(
                  "-mx-2 grid w-[calc(100%+16px)] grid-cols-[minmax(0,1.3fr)_minmax(60px,1fr)_72px_40px] items-center gap-3.5 rounded-tile px-2 py-[7px] text-left hover:bg-brand-wash",
                  restSelected && "bg-brand-wash",
                )}
              >
                <span className="truncate text-sm font-medium text-link">{plural(rest.length, "other owner")}</span>
                <span className="block h-3 overflow-hidden rounded-xs bg-bar-track">
                  <i className="block h-full rounded-xs bg-geo-none" style={{ width: `${((restValue / tMax) * 100).toFixed(1)}%` }} />
                </span>
                <span className="text-right text-sm font-medium text-ink tabular-nums">
                  {formatMoney(restValue)}
                  <small className="block text-xs font-normal text-ink-muted">{plural(restCount, "deal")}</small>
                </span>
                <span className="text-right text-md font-semibold text-ink tabular-nums">{pct(restValue, tot)}%</span>
              </button>
            ) : null}
          </div>
          <SoWhat>
            {geoShown[0] ? (
              <>
                <b>{geoShown[0].label}</b> holds {pct(geoShown[0].value, gTot)}% of open value;{" "}
              </>
            ) : null}
            <b>{owners[0].label}</b> owns the most at {pct(owners[0].value, tot)}%.
          </SoWhat>
          <OwnerListDialog
            open={showAll}
            onOpenChange={setShowAll}
            owners={owners}
            selected={selected}
            onOwner={(b) => {
              setShowAll(false);
              onOwner(b);
            }}
          />
        </>
      ) : (
        empty
      )}
    </Card>
  );
}
