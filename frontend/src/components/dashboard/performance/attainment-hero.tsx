import Link from "next/link";

import type { PerformanceDashboard } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

function Stat({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div>
      <div className="text-xs text-ink-muted">{label}</div>
      <div className={cn("text-lg font-bold text-ink tabular-nums", className)}>
        {value}
      </div>
    </div>
  );
}

const signed = (v: number) =>
  v < 0 ? `−${formatMoney(-v)}` : `+${formatMoney(v)}`;

/** Bookings in the period against the Sales Target, with the pace expected by today (each quarter's
 *  target × the share of that quarter elapsed, computed on the server). The target rolls up from the
 *  teams / salespeople / regions underneath the filters, so it is only missing when no target exists
 *  for the selection or anything under it; then the card says so and links to Sales Targets. */
export function AttainmentHero({
  d,
  scopeLabel,
}: {
  d: PerformanceDashboard;
  scopeLabel: string;
}) {
  const k = Object.fromEntries(d.kpis.map((x) => [x.key, x.value]));
  const booked = k.booked ?? 0;
  const target = k.target ?? null;
  const expected = d.expected_to_date;
  const done = d.elapsed_pct >= 100;
  const notStarted = d.elapsed_pct <= 0;
  const showPace = expected !== null && !done && !notStarted;
  const ratio = target ? booked / target : null;
  const ahead = expected !== null && booked >= expected;
  const scale = Math.max(target ?? 0, booked, 0.01) * 1.02;
  const at = (v: number) => `${Math.min((v / scale) * 100, 100).toFixed(1)}%`;
  const variance = target === null ? null : booked - target;
  const badge =
    ratio === null
      ? "bg-slate-100 text-slate-700"
      : ratio >= 1
        ? "bg-success-soft text-success"
        : ahead
          ? "bg-brand-soft text-brand-dark"
          : "bg-warning-soft text-warning";

  return (
    <section
      aria-label="Target attainment"
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-line bg-surface px-6 py-5 xl:col-span-2"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold tracking-[.06em] text-ink-muted uppercase">
            {d.period_label} target attainment · {scopeLabel}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
            <span className="text-[34px] leading-none font-bold text-ink tabular-nums">
              {formatMoney(booked)}
            </span>
            <span className="text-ink-muted">
              {target !== null ? (
                <>
                  booked of{" "}
                  <b className="text-ink tabular-nums">{formatMoney(target)}</b>{" "}
                  target
                </>
              ) : (
                "booked · no target set"
              )}
            </span>
          </div>
        </div>
        <div
          className={cn(
            "rounded-full px-3 py-1.5 text-[13px] font-bold whitespace-nowrap",
            badge,
          )}
        >
          {ratio === null
            ? "No target set"
            : `${Math.round(ratio * 100)}% of target${showPace ? (ahead ? " · on pace" : " · behind pace") : ""}`}
        </div>
      </div>

      {target !== null ? (
        <div>
          <div className="relative flex h-7 rounded-md bg-line-soft">
            <div
              className="h-full rounded-l-md bg-perf-met"
              style={{ width: at(booked) }}
            />
            {showPace ? (
              <div
                aria-hidden
                className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-ink"
                style={{ left: at(expected) }}
              />
            ) : null}
          </div>
          <div className="relative h-5 text-[11px] font-semibold text-ink">
            {showPace ? (
              <span
                className="absolute top-1.5 -translate-x-1/2 whitespace-nowrap tabular-nums"
                style={{ left: at(expected) }}
              >
                Expected by today {formatMoney(expected)}
              </span>
            ) : null}
            <span className="absolute top-1.5 right-0 whitespace-nowrap text-ink-muted tabular-nums">
              Target {formatMoney(target)}
            </span>
          </div>
        </div>
      ) : (
        <p className="text-[13px] text-ink-muted">
          {d.target_note}{" "}
          <Link href="/targets" className="font-semibold text-link">
            Set targets
          </Link>
        </p>
      )}

      {target !== null ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-3">
          <Stat
            label="Variance to target"
            value={signed(variance ?? 0)}
            className={(variance ?? 0) < 0 ? "text-danger" : "text-success"}
          />
          <Stat
            label="Vs expected by today"
            value={
              notStarted || expected === null
                ? "Not started"
                : signed(booked - expected)
            }
            className={
              notStarted || expected === null
                ? "text-ink-muted"
                : ahead
                  ? "text-success"
                  : "text-danger"
            }
          />
          <Stat
            label={
              done
                ? "Period closed"
                : `Needed in remaining ${d.days_remaining} days`
            }
            value={
              (variance ?? 0) >= 0
                ? "Target met"
                : done
                  ? `Missed by ${formatMoney(-(variance ?? 0))}`
                  : formatMoney(-(variance ?? 0))
            }
          />
          <Stat
            label="Period elapsed"
            value={`${Math.round(d.elapsed_pct)}%`}
          />
        </div>
      ) : (
        <Stat
          label="Period elapsed"
          value={`${Math.round(d.elapsed_pct)}%`}
        />
      )}
    </section>
  );
}
