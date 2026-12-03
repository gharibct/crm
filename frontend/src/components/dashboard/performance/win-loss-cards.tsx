import type * as React from "react";

import type { Bucket } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Card, Empty, SoWhat, Swatch, pct, plural } from "@/components/shared/glass-kit";

function Split({
  label,
  won,
  lost,
  wonText,
  lostText,
  selected,
  onPick,
}: {
  label: string;
  won: number;
  lost: number;
  wonText: string;
  lostText: string;
  selected: string | null;
  onPick: (r: "won" | "lost") => void;
}) {
  const any = selected === "won" || selected === "lost";
  const seg = (r: "won" | "lost", v: number, text: string, cls: string) =>
    v ? (
      <button
        type="button"
        aria-label={`${r === "won" ? "Won" : "Lost"} ${text}`}
        title={`${r === "won" ? "Won" : "Lost"} · ${text}`}
        onClick={() => onPick(r)}
        style={{ flex: v }}
        className={cn("h-full first:rounded-l-xs last:rounded-r-xs hover:opacity-80", cls, any && selected !== r && "opacity-35")}
      />
    ) : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between text-sm text-ink-muted">
        <span>{label}</span>
        <b className="text-lg font-semibold text-ink tabular-nums">{pct(won, won + lost)}% won</b>
      </div>
      <div className="flex h-3 gap-0.5">
        {seg("won", won, wonText, "bg-forecast-won")}
        {seg("lost", lost, lostText, "bg-forecast-pipeline")}
      </div>
      <div className="flex justify-between text-xs text-ink-muted tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <Swatch className="bg-forecast-won" />
          {wonText}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Swatch className="bg-forecast-pipeline" />
          {lostText}
        </span>
      </div>
    </div>
  );
}

/** Won vs lost by count and by value; either segment opens those deals. */
export function WonLostCard({
  buckets,
  selected,
  onPick,
  empty,
  className,
}: {
  buckets: Bucket[];
  selected: string | null;
  onPick: (r: "won" | "lost") => void;
  empty: React.ReactNode;
  className?: string;
}) {
  const won = buckets.find((b) => b.key === "won");
  const lost = buckets.find((b) => b.key === "lost");
  const nW = won?.count ?? 0;
  const nL = lost?.count ?? 0;
  const vW = won?.value ?? 0;
  const vL = lost?.value ?? 0;
  return (
    <Card
      aria-labelledby="wl-h"
      className={className}
      title={<span id="wl-h">Won vs lost</span>}
      subtitle="Closed opportunities by count and by value · select to see the deals"
    >
      {nW + nL ? (
        <>
          <div className="flex flex-col gap-5">
            <Split label="By count" won={nW} lost={nL} wonText={`${nW} won`} lostText={`${nL} lost`} selected={selected} onPick={onPick} />
            <Split label="By value" won={vW} lost={vL} wonText={formatMoney(vW)} lostText={formatMoney(vL)} selected={selected} onPick={onPick} />
          </div>
          <SoWhat>
            {nL ? (
              <>
                Lost deals averaged <b>{formatMoney(vL / nL)}</b>, against <b>{formatMoney(nW ? vW / nW : 0)}</b> for wins.
              </>
            ) : (
              "Nothing was lost in this period."
            )}
          </SoWhat>
        </>
      ) : (
        empty
      )}
    </Card>
  );
}

/** Closed Lost value by loss reason, largest first; a reason opens its deals. */
export function LossReasonsCard({
  reasons,
  selected,
  onPick,
  className,
}: {
  reasons: Bucket[];
  selected: string | null;
  onPick: (b: Bucket) => void;
  className?: string;
}) {
  const rows = reasons.filter((r) => r.count);
  const tot = rows.reduce((s, r) => s + r.value, 0) || 1;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card
      aria-labelledby="lr-h"
      className={className}
      title={<span id="lr-h">Why we lost</span>}
      subtitle="Closed lost value by loss reason · select a reason to see the deals"
    >
      {rows.length ? (
        <>
          <div className="flex flex-col gap-0.5">
            {rows.map((r, i) => {
              const on = selected === (r.key || "none");
              return (
                <button
                  key={r.key || "none"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onPick(r)}
                  className={cn(
                    "-mx-2 grid w-[calc(100%+16px)] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-control p-2 text-left hover:bg-brand-wash",
                    on && "bg-brand-wash",
                  )}
                >
                  <span className="text-sm font-medium text-ink-body">
                    {r.label}
                    <small className="ml-1.5 text-xs font-normal text-ink-muted">
                      {plural(r.count, "deal")} · {pct(r.value, tot)}%
                    </small>
                  </span>
                  <span className="text-right text-sm font-medium text-ink tabular-nums">{formatMoney(r.value)}</span>
                  <span className="col-span-2 block h-3 overflow-hidden rounded-xs bg-bar-track">
                    <i
                      className={cn("block h-full rounded-xs", i === 0 ? "bg-ink" : "bg-forecast-pipeline")}
                      style={{ width: `${((r.value / max) * 100).toFixed(1)}%` }}
                    />
                  </span>
                </button>
              );
            })}
          </div>
          <SoWhat>
            <b>{rows[0].label}</b> accounts for {pct(rows[0].value, tot)}% of lost value.
          </SoWhat>
        </>
      ) : (
        <Empty title="No losses">Nothing was closed lost in this period.</Empty>
      )}
    </Card>
  );
}
