// Money and percentage formatting. Amounts reaching the UI are usually already in
// the base currency (value_base, target amounts, analytics).

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£" };

export function currencySymbol(code: string): string {
  return SYMBOLS[code] ?? `${code} `;
}

/** INR: ₹2.50 Cr / ₹45.0 L / ₹12,000. Other currencies: $1.2M / $45K. */
export function formatMoney(amount: number, currency = "INR", compact = true): string {
  const sign = amount < 0 ? "-" : "";
  const a = Math.abs(amount);
  const symbol = currencySymbol(currency);
  if (!compact) return `${sign}${symbol}${a.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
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

/** The unit targets are entered in: crore for INR, million otherwise. */
export function planningUnit(currency: string): { label: string; factor: number } {
  return currency === "INR" ? { label: "Cr", factor: 1e7 } : { label: "M", factor: 1e6 };
}

export function formatPct(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}
