// Chart series colors, in one place. Stage colors are configuration data and come
// from the API (stage.color); everything else charted uses these.
export const SERIES = {
  open: "#2f6fb5",
  weighted: "#d9a21b",
  won: "#16a34a",
  lost: "#dc2626",
  target: "#94a3b8",
} as const;

// Fallback palette for categorical breakdowns (dimension values, owners).
export const CATEGORY_PALETTE = ["#2f6fb5", "#16a34a", "#d9a21b", "#7c3aed", "#0891b2", "#db2777", "#64748b"] as const;
