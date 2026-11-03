import {
  Bell,
  Building2,
  CalendarCheck,
  ClipboardList,
  Contact,
  FileSpreadsheet,
  Gauge,
  Layers,
  Network,
  Receipt,
  Settings,
  Target,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";

import type { RoleCode } from "@/lib/api/auth";

// Single source for sidebar entries. Add an entry here when you add a screen;
// `roles` omitted means every signed-in role. The route guard on the backend is
// the real authorization: hiding a menu entry is only a courtesy.
export type MenuEntry = {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  group: string;
  roles?: readonly RoleCode[];
};

export const MENU: readonly MenuEntry[] = [
  {
    id: "pipeline",
    label: "Pipeline & Forecast",
    href: "/dashboards/pipeline",
    icon: TrendingUp,
    group: "Dashboards",
  },
  {
    id: "performance",
    label: "Sales Performance",
    href: "/dashboards/performance",
    icon: Gauge,
    group: "Dashboards",
  },
  {
    id: "initiatives",
    label: "Sales Initiatives",
    href: "/initiatives",
    icon: Layers,
    group: "Sales",
  },
  {
    id: "activities",
    label: "Activities",
    href: "/activities",
    icon: CalendarCheck,
    group: "Sales",
  },
  {
    id: "tasks",
    label: "Tasks",
    href: "/tasks",
    icon: ClipboardList,
    group: "Sales",
  },
  {
    id: "accounts",
    label: "Accounts",
    href: "/accounts",
    icon: Building2,
    group: "Customers",
  },
  {
    id: "contacts",
    label: "Contacts",
    href: "/contacts",
    icon: Contact,
    group: "Customers",
  },
  {
    id: "orders",
    label: "Customer Orders",
    href: "/orders",
    icon: Receipt,
    group: "Customers",
  },
  {
    id: "targets",
    label: "Sales Targets",
    href: "/targets",
    icon: Target,
    group: "Plan & report",
  },
  {
    id: "reports",
    label: "Reports",
    href: "/reports",
    icon: FileSpreadsheet,
    group: "Plan & report",
  },
  {
    id: "notifications",
    label: "Notifications",
    href: "/notifications",
    icon: Bell,
    group: "Plan & report",
  },
  {
    id: "structure",
    label: "Sales Structure",
    href: "/sales-structure",
    icon: Network,
    group: "Setup",
  },
  {
    id: "admin",
    label: "Administration",
    href: "/admin",
    icon: Settings,
    group: "Setup",
    roles: ["ADMIN"],
  },
  {
    id: "users",
    label: "Users",
    href: "/users",
    icon: Users,
    group: "Setup",
    roles: ["ADMIN"],
  },
];

// Groups whose entries show their icon in the sidebar; the others are plain indented links.
export const ICON_GROUPS: ReadonlySet<string> = new Set(["Dashboards"]);

export function menuForRole(role: RoleCode | undefined): MenuEntry[] {
  if (!role) return [];
  return MENU.filter((entry) => !entry.roles || entry.roles.includes(role));
}

/** Entries grouped in declaration order, for the sidebar's section headings. */
export function groupedMenuForRole(
  role: RoleCode | undefined,
): { group: string; entries: MenuEntry[] }[] {
  const groups: { group: string; entries: MenuEntry[] }[] = [];
  for (const entry of menuForRole(role)) {
    const last = groups[groups.length - 1];
    if (last && last.group === entry.group) last.entries.push(entry);
    else groups.push({ group: entry.group, entries: [entry] });
  }
  return groups;
}
