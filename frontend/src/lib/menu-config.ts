import {
  ArrowRightLeft,
  Building2,
  ChartColumnBig,
  ChartPie,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  Contact,
  Eye,
  FileSpreadsheet,
  Gauge,
  GitBranch,
  Grid3x3,
  History,
  Home,
  Layers,
  Magnet,
  Network,
  Receipt,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

import { HOME_ROUTE } from "@/lib/app-config";

// Single source for sidebar entries. Add an entry here when you add a screen. An entry shows when the user's role
// has its `permission` (backend/app/core/permissions.py; roles are configured in Role Management), so the menu by role
// is configuration, not code. The route guard on the backend is the real authorization: hiding an entry is a courtesy.
export type MenuEntry = {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  group: string;
  permission: string;
  /** Left out of the sidebar for everyone; the screen itself stays reachable by its address. */
  hidden?: boolean;
};

export const MENU: readonly MenuEntry[] = [
  {
    id: "home",
    label: "Home",
    href: HOME_ROUTE,
    icon: Home,
    group: "Dashboards",
    permission: "home.view",
  },
  {
    // Ask CRMpulse (docs/AI_ASSISTANT.md): the sidebar also hides it unless useAssistantAvailable() (the server and
    // Administration switches), see app-sidebar.tsx.
    id: "assistant",
    label: "Ask CRMpulse",
    href: "/assistant",
    icon: Sparkles,
    group: "Dashboards",
    permission: "assistant.ask",
  },
  {
    // Weekly review (docs/AI_AGENTS.md): the sidebar also hides it unless useReviewAvailable().
    id: "weekly-review",
    label: "Weekly review",
    href: "/weekly-review",
    icon: ClipboardCheck,
    group: "Dashboards",
    permission: "agent.review",
  },
  // Two analysis groups (decision 2026-12-11): the same three pages, by whole deal value (Sales) or by revenue rows
  // (Revenue). Labels carry the measure (Sales Pipeline, Revenue Performance, ...) so a page reads unambiguously out of
  // its group too. The Funnel Matrix is hidden from both groups (user decision 2026-12-11); its routes stay reachable.
  {
    id: "sales-pipeline",
    label: "Sales Pipeline",
    href: "/sales/pipeline",
    icon: TrendingUp,
    group: "Sales Analysis",
    permission: "pipeline.view",
  },
  {
    id: "sales-performance",
    label: "Sales Performance",
    href: "/sales/performance",
    icon: Gauge,
    group: "Sales Analysis",
    permission: "performance.view",
  },
  {
    id: "sales-funnel-matrix",
    label: "Funnel Matrix",
    href: "/sales/funnel-matrix",
    icon: Grid3x3,
    group: "Sales Analysis",
    permission: "performance.view",
    hidden: true, // user decision 2026-12-11
  },
  {
    id: "revenue-pipeline",
    label: "Revenue Pipeline",
    href: "/revenue/pipeline",
    icon: TrendingUp,
    group: "Revenue Analysis",
    permission: "pipeline.view",
  },
  {
    id: "revenue-performance",
    label: "Revenue Performance",
    href: "/revenue/performance",
    icon: Gauge,
    group: "Revenue Analysis",
    permission: "performance.view",
  },
  {
    id: "revenue-funnel-matrix",
    label: "Funnel Matrix",
    href: "/revenue/funnel-matrix",
    icon: Grid3x3,
    group: "Revenue Analysis",
    permission: "performance.view",
    hidden: true, // user decision 2026-12-11
  },
  {
    // Slice and dice for every role, over their own visibility (decision 2026-12-11).
    id: "analysis",
    label: "Sales Insights",
    href: "/analysis",
    icon: ChartColumnBig,
    group: "Insights",
    permission: "analysis.view",
  },
  {
    // Sales Insights' sibling for leads: the number of leads by created date (decision 2026-12-11).
    id: "lead-insights",
    label: "Lead Insights",
    href: "/lead-insights",
    icon: ChartPie,
    group: "Insights",
    permission: "lead_analysis.view",
  },
  {
    id: "leads",
    label: "Leads",
    href: "/leads",
    icon: Magnet,
    group: "Sales",
    permission: "lead.view",
  },
  {
    id: "opportunities",
    label: "Opportunities",
    href: "/opportunities",
    icon: Layers,
    group: "Sales",
    permission: "opportunity.view",
  },
  {
    id: "activities",
    label: "Activities",
    href: "/activities",
    icon: CalendarCheck,
    group: "Sales",
    permission: "activity.view",
    hidden: true, // user decision 2026-12-08
  },
  {
    id: "tasks",
    label: "Tasks",
    href: "/tasks",
    icon: ClipboardList,
    group: "Sales",
    permission: "task.view",
  },
  {
    id: "accounts",
    label: "Accounts",
    href: "/accounts",
    icon: Building2,
    group: "Customers",
    permission: "account.view",
  },
  {
    id: "contacts",
    label: "Contacts",
    href: "/contacts",
    icon: Contact,
    group: "Customers",
    permission: "contact.view",
  },
  {
    id: "orders",
    label: "Customer Orders",
    href: "/orders",
    icon: Receipt,
    group: "Customers",
    permission: "order.view",
  },
  {
    id: "targets",
    label: "Sales Targets",
    href: "/targets",
    icon: Target,
    group: "Plan & report",
    permission: "target.view",
  },
  {
    id: "reports",
    label: "Reports",
    href: "/reports",
    icon: FileSpreadsheet,
    group: "Plan & report",
    permission: "report.view",
  },
  {
    id: "structure",
    label: "Sales Structure",
    href: "/sales-structure",
    icon: Network,
    group: "Setup",
    permission: "sales_structure.view",
  },
  {
    id: "admin",
    label: "Administration",
    href: "/admin",
    icon: Settings,
    group: "Setup",
    permission: "admin.config",
  },
  {
    id: "users",
    label: "User Management",
    href: "/users",
    icon: Users,
    group: "Administration",
    permission: "admin.users",
  },
  {
    id: "access-history",
    label: "User Access History",
    href: "/access-history",
    icon: History,
    group: "Administration",
    permission: "admin.users",
  },
  {
    id: "roles",
    label: "Role Management",
    href: "/roles",
    icon: ShieldCheck,
    group: "Administration",
    permission: "admin.roles",
  },
  {
    id: "sales-organizations",
    label: "Sales Organization",
    href: "/sales-organizations",
    icon: GitBranch,
    group: "Administration",
    permission: "admin.sales_org",
  },
  {
    id: "corporate-teams",
    label: "Corporate Teams",
    href: "/corporate-teams",
    icon: UsersRound,
    group: "Administration",
    permission: "admin.corporate_teams",
  },
  {
    id: "visibility-profiles",
    label: "Data Visibility Profiles",
    href: "/visibility-profiles",
    icon: Eye,
    group: "Administration",
    permission: "admin.visibility_profiles",
  },
  {
    id: "ownership-transfer",
    label: "Bulk Ownership Transfer",
    href: "/ownership-transfer",
    icon: ArrowRightLeft,
    group: "Administration",
    permission: "ownership.bulk_transfer",
  },
];

export function menuFor(permissions: readonly string[]): MenuEntry[] {
  return MENU.filter((entry) => !entry.hidden && permissions.includes(entry.permission));
}

/** Landing page after sign-in: the app home when the menu has it, else the first entry. */
export function homeRouteFor(permissions: readonly string[]): string {
  const menu = menuFor(permissions);
  return menu.some((e) => e.href === HOME_ROUTE) ? HOME_ROUTE : (menu[0]?.href ?? HOME_ROUTE);
}

/** Entries grouped in declaration order, for the sidebar's section headings. */
export function groupedMenuFor(permissions: readonly string[]): { group: string; entries: MenuEntry[] }[] {
  const groups: { group: string; entries: MenuEntry[] }[] = [];
  for (const entry of menuFor(permissions)) {
    const last = groups[groups.length - 1];
    if (last && last.group === entry.group) last.entries.push(entry);
    else groups.push({ group: entry.group, entries: [entry] });
  }
  return groups;
}
