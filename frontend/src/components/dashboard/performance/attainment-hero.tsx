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

/** Bookings in the period against the applicable target, with the linear pace expected by today.
 *  Without an applicable target (exact filter combination, or the company total of geography targets
 *  when unfiltered for oversight roles) the target figures read N/A. */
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
  const ratio = target ? booked / target : null;
  const ahead = expected !== null && booked >= expected;
  const scale = Math.max(target ?? 0, booked, 0.01);
  const at = (v: number) => `${Math.min((v / scale) * 100, 100).toFixed(1)}%`;
  const badge =
    ratio === null
      ? "bg-slate-100 text-slate-700"
      : ratio >= 1
        ? "bg-success-soft text-success"
        : ahead
          ? "bg-info-soft text-brand"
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
                "booked · no applicable target"
              )}
            </span>
          </div>
        </div>
        <div
          className={cn(
            "rounded-full px-3 py-1.5 text-[13px] font-bold",
            badge,
          )}
        >
          {ratio === null
            ? "No target for these filters"
            : ratio >= 1
              ? `${Math.round(ratio * 100)}% of target · met`
              : `${Math.round(ratio * 100)}% of target · ${ahead ? "on pace" : "behind pace"}`}
        </div>
      </div>

      {target !== null ? (
        <div>
          <div className="relative h-7 rounded-md bg-bar-track">
            <div
              className="h-full rounded-l-md bg-perf-met"
              style={{ width: at(booked) }}
            />
            {expected !== null ? (
              <div
                aria-hidden
                className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-ink"
                style={{ left: at(expected) }}
              />
            ) : null}
          </div>
          <div className="relative mt-1.5 h-4 text-[11px] font-semibold text-ink">
            {expected !== null ? (
              <span
                className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums"
                style={{ left: at(expected) }}
              >
                Expected by today {formatMoney(expected)}
              </span>
            ) : null}
            <span className="absolute right-0 whitespace-nowrap tabular-nums">
              Target {formatMoney(target)}
            </span>
          </div>
        </div>
      ) : (
        <p className="text-[13px] text-ink-muted">{d.target_note}</p>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-3">
        <Stat
          label="Variance to target"
          value={k.variance == null ? "N/A" : signed(k.variance)}
          className={
            k.variance == null
              ? "text-ink-muted"
              : k.variance < 0
                ? "text-danger"
                : "text-success"
          }
        />
        <Stat
          label="Vs expected by today"
          value={expected === null ? "N/A" : signed(booked - expected)}
          className={
            expected === null
              ? "text-ink-muted"
              : ahead
                ? "text-success"
                : "text-danger"
          }
        />
        <Stat
          label={`Needed in remaining ${d.days_remaining} days`}
          value={
            target === null ? "N/A" : formatMoney(Math.max(target - booked, 0))
          }
          className={target === null ? "text-ink-muted" : undefined}
        />
        <Stat label="Period elapsed" value={`${Math.round(d.elapsed_pct)}%`} />
      </div>
    </section>
  );
}
