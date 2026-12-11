"use client";

import { Field } from "@/components/forms/form-primitives";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { lookupsOf, stagesOf, useConfig } from "@/lib/api/config";
import {
  LINE_DISPOSITION_LABEL,
  type LineDisposition,
  type LineDispositionInput,
  type LineItem,
  type Opportunity,
} from "@/lib/api/opportunities";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

export type DispositionState = {
  /** line id -> disposition (a line not present is Won) */
  choice: Record<string, LineDisposition>;
  reason: Record<string, string>;
  carryName: string;
  carryStage: string;
};

export const emptyDispositions = (si: Opportunity): DispositionState => ({
  choice: {},
  reason: {},
  carryName: "",
  carryStage: si.sub_stage_id,
});

type Payload = {
  line_dispositions: LineDispositionInput[];
  carry_over: { name: string; sub_stage_id: string } | null;
};

/** The disposition part of a Closed Won request, or the message for the first thing missing. */
export function dispositionPayload(lines: LineItem[], state: DispositionState): Payload | { error: string } {
  const rows = lines.map((l) => ({ line: l, d: state.choice[l.id] ?? ("won" as LineDisposition) }));
  if (!rows.some((r) => r.d === "won")) return { error: "At least one line must be Won. If nothing materialised, close as Closed Lost." };
  const missing = rows.find((r) => r.d === "dropped" && !state.reason[r.line.id]);
  if (missing) return { error: `Line ${missing.line.line_number} is dropped: select why it did not materialise.` };
  const hunting = rows.some((r) => r.d === "hunt");
  if (hunting && !state.carryName.trim()) return { error: "Name the new opportunity that takes the lines still in hunt." };
  return {
    line_dispositions: rows
      .filter((r) => r.d !== "won")
      .map((r) => ({ line_id: r.line.id, disposition: r.d, drop_reason_id: r.d === "dropped" ? state.reason[r.line.id] : null })),
    carry_over: hunting ? { name: state.carryName.trim(), sub_stage_id: state.carryStage } : null,
  };
}

const NAME_MAX = 200;

/** Names for the opportunity that takes the still-in-hunt lines, built from the old name (user request 2026-12-02):
 *  the next phase (Phase 2, or Phase n+1 when the old name already ends in a phase), what is still in hunt, and a
 *  plain "remaining scope". The " – " separator matches the New page's suggested name. */
export function carryOverNames(name: string, hunting: LineItem[]): string[] {
  const phase = /^(.*?)\s*[–-]\s*Phase\s+(\d+)$/i.exec(name.trim());
  const base = (phase ? phase[1] : name).trim();
  const what = hunting.map((l) => l.description?.trim()).filter(Boolean) as string[];
  const out = [
    `${base} – Phase ${phase ? Number(phase[2]) + 1 : 2}`,
    what.length ? `${base} – ${what[0]}${what.length > 1 ? ` +${what.length - 1}` : ""}` : "",
    `${base} – Remaining scope`,
  ];
  return [...new Set(out.filter(Boolean).map((n) => n.slice(0, NAME_MAX)))];
}

/** Closed Won with several lines: every line is Won, Dropped (did not materialise) or still in hunt (moves to a new
 *  open opportunity). Shows what will be booked. */
export function ClosedWonLines({
  si,
  lines,
  state,
  onChange,
}: {
  si: Opportunity;
  lines: LineItem[];
  state: DispositionState;
  onChange: (next: DispositionState) => void;
}) {
  const cfg = useConfig().data;
  const reasons = lookupsOf(cfg, "LOSS_REASON");
  // The carry-over keeps this opportunity's stage flow.
  const openStages = stagesOf(cfg, "Opportunity", { openOnly: true, flowId: si.flow_id });
  const of = (l: LineItem): LineDisposition => state.choice[l.id] ?? "won";
  const sum = (d: LineDisposition) => lines.filter((l) => of(l) === d).reduce((t, l) => t + l.line_value, 0);
  const count = (d: LineDisposition) => lines.filter((l) => of(l) === d).length;
  // The stored USD beside the amount, for a record in another currency.
  const inUsd = (d: LineDisposition) =>
    si.currency === REPORTING_CURRENCY ? "" : ` · ${formatMoney(lines.filter((l) => of(l) === d).reduce((t, l) => t + l.line_value_usd, 0))}`;
  const hunting = count("hunt") > 0;

  return (
    <div className="col-span-2 space-y-3 rounded-lg border p-3">
      <div>
        <p className="text-sm font-semibold">What happened to each line?</p>
        <p className="text-xs text-muted-foreground">
          Won lines are booked. Dropped lines did not materialise. Lines still in hunt move to a new open opportunity.
        </p>
      </div>
      <div className="space-y-2">
        {lines.map((l) => (
          <div key={l.id} className="grid grid-cols-[1fr_auto_11rem_14rem] items-center gap-3 text-sm">
            <span className="truncate">
              <span className="text-muted-foreground">#{l.line_number}</span> {l.description}
            </span>
            <span className="tabular-nums">
              {formatMoney(l.line_value, si.currency)}
              {si.currency === REPORTING_CURRENCY ? "" : <span className="block text-xs text-muted-foreground">{formatMoney(l.line_value_usd)}</span>}
            </span>
            <NativeSelect
              aria-label={`Line ${l.line_number} outcome`}
              value={of(l)}
              onChange={(e) => onChange({ ...state, choice: { ...state.choice, [l.id]: e.target.value as LineDisposition } })}
            >
              {(Object.keys(LINE_DISPOSITION_LABEL) as LineDisposition[]).map((d) => (
                <option key={d} value={d}>
                  {LINE_DISPOSITION_LABEL[d]}
                </option>
              ))}
            </NativeSelect>
            {of(l) === "dropped" ? (
              <NativeSelect
                aria-label={`Line ${l.line_number} drop reason`}
                value={state.reason[l.id] ?? ""}
                onChange={(e) => onChange({ ...state, reason: { ...state.reason, [l.id]: e.target.value } })}
              >
                <option value="">Why? Select…</option>
                {reasons.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <span />
            )}
          </div>
        ))}
      </div>
      <p className="text-xs">
        <span className="font-medium">Booked {formatMoney(sum("won"), si.currency)}{inUsd("won")}</span>
        {count("dropped") ? ` · ${count("dropped")} dropped (${formatMoney(sum("dropped"), si.currency)})` : ""}
        {hunting ? ` · ${count("hunt")} still in hunt (${formatMoney(sum("hunt"), si.currency)}) go to a new opportunity` : ""}
      </p>
      {hunting ? (
        <div className="grid grid-cols-2 gap-4 border-t pt-3">
          <Field label="New opportunity name" htmlFor="co-name" required>
            <Input
              id="co-name"
              className="h-11"
              maxLength={NAME_MAX}
              placeholder={`e.g. ${carryOverNames(si.name, lines.filter((l) => of(l) === "hunt"))[0]}`}
              value={state.carryName}
              onChange={(e) => onChange({ ...state, carryName: e.target.value })}
            />
          </Field>
          <Field label="Starts in stage" htmlFor="co-stage">
            <NativeSelect id="co-stage" value={state.carryStage} onChange={(e) => onChange({ ...state, carryStage: e.target.value })}>
              {openStages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="col-span-2 -mt-1.5 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-ink-muted">Suggested:</span>
            {carryOverNames(si.name, lines.filter((l) => of(l) === "hunt")).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={state.carryName === n}
                onClick={() => onChange({ ...state, carryName: n })}
                className={cn(
                  "h-7 max-w-full truncate rounded-pill border px-2.5 text-xs",
                  state.carryName === n
                    ? "border-brand bg-brand text-white"
                    : "border-field-border bg-surface text-ink-body hover:border-forecast-commit hover:text-forecast-commit",
                )}
                title={n}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
