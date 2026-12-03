import { Swatch } from "@/components/shared/glass-kit";
import type { HomeQuarter, HomeView } from "@/lib/api/home";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { plural } from "./home-parts";

function Mini({ label, swatch, value, sub, tone }: { label: string; swatch?: string; value: string; sub: string; tone?: "neg" | "pos" }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-ink-muted">
        {swatch ? <Swatch className={swatch} /> : null}
        {label}
      </div>
      <div
        className={cn(
          "mt-1 text-xl font-medium tabular-nums",
          tone === "neg" ? "text-danger" : tone === "pos" ? "text-success-strong" : "text-ink",
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-xs text-ink-muted">{sub}</div>
    </div>
  );
}

const SCOPE: Record<HomeView, string> = { salesperson: "your quota", manager: "your team", head: "company" };

/** The current quarter in the caller's scope (UX Home quota card): forecast vs target with the won / commit /
 *  best case bar and the target marker, five figures, and how they are counted. The same figures as the Pipeline &
 *  Forecast hero (forecast = won + commit; best case is upside and never added). */
export function QuarterCard({ q, view }: { q: HomeQuarter; view: HomeView }) {
  const max = Math.max(q.target ?? 0, q.won + q.commit + q.best_case) * 1.04 || 1;
  const w = (v: number) => `${((v / max) * 100).toFixed(2)}%`;
  const of = view === "salesperson" ? "quota" : "target";
  const gap = q.target === null ? null : q.forecast - q.target;
  const note =
    view === "salesperson"
      ? `Forecast = Closed won in the quarter + Commit. Open = Commit ${formatMoney(q.commit)} + Best case ${formatMoney(q.best_case)} + Pipeline ${formatMoney(q.pipeline)} expected to close this quarter.`
      : `Forecast = Closed won in the quarter + Commit. Pace today is ${q.pace_pct}% of the quarter.`;
  return (
    <section
      aria-labelledby="home-quarter"
      className="flex h-full min-w-0 flex-col rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6"
    >
      <h2 id="home-quarter" className="text-md font-semibold text-ink">
        {q.label} · {SCOPE[view]}
      </h2>
      <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
        <span className="text-4xl leading-none font-normal tracking-[-.035em] text-ink tabular-nums">{formatMoney(q.forecast)}</span>
        <span className="text-sm text-ink-body">
          forecast (won + commit) vs{" "}
          {q.target !== null ? (
            <>
              <b className="font-semibold text-ink tabular-nums">{formatMoney(q.target)}</b> target
            </>
          ) : (
            "no target set"
          )}
        </span>
      </div>

      <div
        role="img"
        aria-label={`Closed won ${formatMoney(q.won)}, commit ${formatMoney(q.commit)}, best case ${formatMoney(q.best_case)}${q.target !== null ? `, target ${formatMoney(q.target)}` : ""}`}
        className="relative mt-4.5 mb-1.5"
      >
        <div className="flex h-3 gap-0.5 overflow-hidden rounded-xs bg-bar-track">
          {q.won ? <i className="block h-full bg-forecast-won" style={{ width: w(q.won) }} /> : null}
          {q.commit ? <i className="block h-full bg-forecast-commit" style={{ width: w(q.commit) }} /> : null}
          {q.best_case ? <i className="block h-full bg-forecast-best" style={{ width: w(q.best_case) }} /> : null}
        </div>
        {q.target !== null ? (
          <span aria-hidden className="absolute -top-1 -bottom-1 -ml-px w-0.5 rounded-2xs bg-ink" style={{ left: w(q.target) }} />
        ) : null}
      </div>

      <div className="mt-4.5 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
        <Mini
          label="Closed won"
          swatch="bg-forecast-won"
          value={formatMoney(q.won)}
          sub={q.target ? `${Math.round((q.won / q.target) * 100)}% of ${of}` : plural(q.won_deals, "deal")}
        />
        <Mini label="Commit" swatch="bg-forecast-commit" value={formatMoney(q.commit)} sub={plural(q.commit_deals, "deal")} />
        <Mini label="Best case" swatch="bg-forecast-best" value={formatMoney(q.best_case)} sub="upside, not in forecast" />
        <Mini
          label={gap !== null && gap > 0 ? "Ahead of target" : "Gap to target"}
          value={gap === null ? "N/A" : formatMoney(Math.abs(gap))}
          sub={gap === null ? "no target set" : gap > 0 ? "after commit" : "short after commit"}
          tone={gap === null ? undefined : gap < 0 ? "neg" : "pos"}
        />
        <Mini
          label="Pipeline coverage"
          value={q.coverage === null ? "—" : `${q.coverage.toFixed(1)}×`}
          sub={
            q.remaining !== null && q.remaining > 0
              ? `${formatMoney(q.open_value)} open ÷ ${formatMoney(q.remaining)} still to win`
              : q.target !== null
                ? "target already won"
                : "no target set"
          }
        />
      </div>
      {/* Beside "Waiting on you" (manager) the card stretches: the note stays at the bottom. */}
      <div className="flex-1" />
      <p className="mt-4.5 border-t border-line pt-3.5 text-xs leading-normal text-ink-muted">{note}</p>
    </section>
  );
}
