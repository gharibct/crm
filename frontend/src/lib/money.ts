// Money and percentage formatting. Dashboard, report, target and Customer Value
// figures arrive in the reporting currency (USD); transaction values keep their own.

export const REPORTING_CURRENCY = "USD";

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£" };

export function currencySymbol(code: string): string {
  return SYMBOLS[code] ?? `${code} `;
}

/** $1.25M / $45.0K / $900. INR keeps Cr / L. `compact = false` shows the full amount. */
export function formatMoney(amount: number | null | undefined, currency = REPORTING_CURRENCY, compact = true): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "N/A";
  const sign = amount < 0 ? "-" : "";
  const a = Math.abs(amount);
  const symbol = currencySymbol(currency);
  if (!compact) return `${sign}${symbol}${a.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (currency === "INR") {
    if (a >= 1e7) return `${sign}${symbol}${(a / 1e7).toFixed(2)} Cr`;
    if (a >= 1e5) return `${sign}${symbol}${(a / 1e5).toFixed(1)} L`;
    return `${sign}${symbol}${a.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  }
  if (a >= 1e9) return `${sign}${symbol}${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}${symbol}${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}${symbol}${(a / 1e3).toFixed(1)}K`;
  return `${sign}${symbol}${a.toFixed(0)}`;
}

/** N/A when the value is unavailable (e.g. achievement against a zero target). */
export function formatPct(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
  return `${value.toFixed(digits)}%`;
}

/** A record's exchange rate as it is read: "1 INR = 0.0113 USD". */
export function formatRate(currency: string, rate: number): string {
  return `1 ${currency} = ${rate.toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${REPORTING_CURRENCY}`;
}

/** value x rate to 2 decimals: the USD the API fills in when none is typed (services/usd.py). */
export const atRate = (value: number, rate: number) => Math.round(value * rate * 100) / 100;
