import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";

/** One answer value in the format the server names (money in the reporting currency, compact). */
export function formatValue(value: unknown, format: string, currency: string): string {
  if (value === null || value === undefined || value === "") return "–";
  if (typeof value !== "number") {
    if (format === "date" && typeof value === "string") return formatDayMonYear(value);
    return String(value);
  }
  switch (format) {
    case "money":
      return formatMoney(value, currency);
    case "percent":
      return `${Math.round(value)}%`;
    case "days":
      return `${value.toLocaleString()} ${value === 1 ? "day" : "days"}`;
    default:
      return value.toLocaleString();
  }
}

/** A theme colour token named by the server, as a CSS colour (never a literal colour: docs/AI_ASSISTANT.md 8.6). */
export const tokenColor = (token: string) => `var(--color-${token})`;
