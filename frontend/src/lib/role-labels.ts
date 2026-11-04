import type { RoleCode } from "@/lib/api/auth";

// Display names of roles, in one place. Role codes, routes and API fields keep
// their internal names; only what the user reads comes from here. Renaming a role
// means editing this file and backend/app/core/labels.py (and a one-off UPDATE of
// roles.name on existing databases).
export const ROLE_LABELS: Record<RoleCode, string> = {
  ADMIN: "Administrator",
  SALES_HEAD: "Sales Head",
  SALES_MANAGER: "Sales Manager",
  SALESPERSON: "Salesperson",
  PRESALES: "Presales",
  DELIVERY: "Delivery",
  FINANCE: "Finance",
  LEGAL: "Legal",
};

// Applied by code, not trusted from the API, so a stale roles.name row can't
// show an old label.
export function roleDisplayName(role: { code: string; name: string }): string {
  return ROLE_LABELS[role.code as RoleCode] ?? role.name;
}

/** "Sales Manager, Sales Head or Administrator": a set of roles in prose, from the labels above.
 *  Junior roles first (the reverse of ROLE_LABELS' order), so "approved by a …" reads naturally. */
export function roleList(codes: readonly RoleCode[]): string {
  const order = Object.keys(ROLE_LABELS) as RoleCode[];
  const labels = [...codes].sort((a, b) => order.indexOf(b) - order.indexOf(a)).map((c) => ROLE_LABELS[c]);
  return labels.length > 1 ? `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}` : (labels[0] ?? "");
}
