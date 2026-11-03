import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarCheck,
  ClipboardList,
  Contact,
  Home,
  Lightbulb,
  Network,
  Settings,
  Target,
  TrendingUp,
  UserPlus,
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
  { id: "dashboard", label: "Home", href: "/dashboard", icon: Home, group: "Overview" },
  { id: "pipeline", label: "Sales Pipeline", href: "/pipeline", icon: TrendingUp, group: "Overview" },
  { id: "opportunities", label: "Opportunities", href: "/opportunities", icon: Briefcase, group: "Sell" },
  { id: "leads", label: "Leads", href: "/leads", icon: UserPlus, group: "Sell" },
  { id: "interests", label: "Sales Interests", href: "/interests", icon: Lightbulb, group: "Sell" },
  { id: "accounts", label: "Accounts", href: "/accounts", icon: Building2, group: "Customers" },
  { id: "contacts", label: "Contacts", href: "/contacts", icon: Contact, group: "Customers" },
  { id: "activities", label: "Activities", href: "/activities", icon: CalendarCheck, group: "Engage" },
  { id: "tasks", label: "Tasks", href: "/tasks", icon: ClipboardList, group: "Engage" },
  { id: "planning", label: "Sales Business Planning", href: "/planning", icon: Target, group: "Plan & analyse" },
  { id: "reports", label: "Reports", href: "/reports", icon: BarChart3, group: "Plan & analyse" },
  { id: "notifications", label: "Notifications", href: "/notifications", icon: Bell, group: "Plan & analyse" },
  { id: "org", label: "Sales Organization", href: "/org", icon: Network, group: "Setup" },
  { id: "admin", label: "Administration", href: "/admin", icon: Settings, group: "Setup", roles: ["ADMIN"] },
  { id: "users", label: "Users", href: "/users", icon: Users, group: "Setup", roles: ["ADMIN"] },
];

export function menuForRole(role: RoleCode | undefined): MenuEntry[] {
  if (!role) return [];
  return MENU.filter((entry) => !entry.roles || entry.roles.includes(role));
}

/** Entries grouped in declaration order, for the sidebar's section headings. */
export function groupedMenuForRole(role: RoleCode | undefined): { group: string; entries: MenuEntry[] }[] {
  const groups: { group: string; entries: MenuEntry[] }[] = [];
  for (const entry of menuForRole(role)) {
    const last = groups[groups.length - 1];
    if (last && last.group === entry.group) last.entries.push(entry);
    else groups.push({ group: entry.group, entries: [entry] });
  }
  return groups;
}
