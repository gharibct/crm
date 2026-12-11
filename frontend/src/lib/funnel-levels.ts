import type { L0xMode } from "@/lib/api/config";
import type { Measure } from "@/lib/api/analytics";
import { useConfig } from "@/lib/api/config";

// Funnel levels are shown by their codes, not by names we made up (decision 2026-12-11): L0 / L0-X (won), L1 / L2 / L3
// (open). Every won figure is shown as L0 and L0-X apart; forecast and attainment still use L0 + L0-X. A code's
// meaning is in its hover hint. L0-X depends on the measure and, under Revenue, on the "L0-X in Revenue Analysis"
// setting, so its hint comes from l0xHint / useL0xHint.

export const LEVEL_HINT = {
  L0: "Won deals (Closed Won), booked in the period.",
  L1: "Open deals at negotiation and contract finalization.",
  L2: "Open deals at proposal preparation and submission.",
  L3: "Early-stage open deals.",
} as const;

export function l0xHint(measure: Measure, mode: L0xMode | undefined): string {
  if (measure === "sales") return "Closed Won – Extension deals, booked in the period.";
  return mode === "extension_only"
    ? "Revenue of Closed Won – Extension deals, at its revenue dates."
    : "Revenue of Closed Won – Extension deals, plus won revenue dated in a later financial year than the deal's close.";
}

/** The L0-X hint for a page: the setting comes from the config bundle every user loads. */
export function useL0xHint(measure: Measure): string {
  const { data } = useConfig();
  return l0xHint(measure, data?.settings.l0x_mode);
}

/** L0 part of a won amount that carries its L0-X part. */
export function l0Of(total: number, l0x: number | undefined): number {
  return total - (l0x ?? 0);
}
