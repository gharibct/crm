"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect } from "react";

import { AssistantLauncher } from "@/components/assistant/assistant-launcher";
import { NotificationsBell } from "@/components/shell/notifications-bell";
import { ProfileMenu } from "@/components/shell/profile-menu";
import { WorkAs } from "@/components/shell/work-as";
import { useAssistantAvailable } from "@/hooks/use-assistant-available";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useReviewAvailable } from "@/hooks/use-review-available";
import { APP_NAME } from "@/lib/app-config";

import { useTaskSummary } from "@/lib/api/engagement";
import { groupedMenuFor, homeRouteFor, type MenuEntry } from "@/lib/menu-config";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/stores/session";
import { useUi } from "@/stores/ui";

// Glass sidebar (redesign): app name and collapse toggle on top, a sentence-case label per menu-config group with
// its links (Work as above them for the Administrator), and Notifications and the user at the foot (no top header).
// Three widths: full (240), icon rail (collapsed by choice, or forced at <=1100px), and a drawer
// behind the phone bar's menu button (<=768px). Every colour is a theme token (--color-nav-*).

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// My open tasks (UX DESIGN.md 2026-11-23): a blue circle beside Tasks; on the icon rail it sits on the icon's
// corner. The overdue count is in its label only.
function TaskBadge({ id, rail }: { id: string; rail: boolean }) {
  const tasks = useTaskSummary();
  if (id !== "tasks") return null;
  const myOpen = tasks.data?.my_open ?? 0;
  const myOverdue = tasks.data?.my_overdue ?? 0;
  if (myOpen <= 0) return null;
  return (
    <span
      aria-label={`${myOpen} open, ${myOverdue} overdue`}
      className={cn(
        "inline-grid place-items-center rounded-full bg-forecast-commit font-semibold text-white tabular-nums",
        rail ? "absolute top-1 left-1/2 ml-1 h-4 min-w-4 px-1 text-2xs leading-none" : "ml-auto h-5 min-w-5 px-[5px] text-2xs leading-none",
      )}
    >
      {myOpen}
    </span>
  );
}

function NavLink({
  entry,
  active,
  collapsed,
  onNavigate,
}: {
  entry: MenuEntry;
  active: boolean;
  collapsed: boolean;
  onNavigate: () => void;
}) {
  const Icon = entry.icon;
  return (
    <Link
      href={entry.href}
      aria-current={active ? "page" : undefined}
      aria-label={entry.label}
      title={collapsed ? entry.label : undefined}
      onClick={onNavigate}
      className={cn(
        "relative flex items-center gap-2.5 rounded-control px-3 py-2.5 text-sm transition-colors",
        collapsed && "justify-center px-0",
        active
          ? "bg-nav-active font-semibold text-nav-active-fg"
          : "text-nav-fg hover:bg-nav-hover",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className={cn("truncate", collapsed && "sr-only")}>{entry.label}</span>
      <TaskBadge id={entry.id} rail={collapsed} />
    </Link>
  );
}

export function AppSidebar() {
  const pathname = usePathname();
  const permissions = usePermissions();
  const collapsed = useUi((s) => s.sidebarCollapsed);
  const toggle = useUi((s) => s.toggleSidebar);
  const mobileOpen = useUi((s) => s.mobileNavOpen);
  const setMobileOpen = useUi((s) => s.setMobileNavOpen);
  // Ask CRMpulse shows only when every switch allows it (docs/AI_ASSISTANT.md 9.2); menu-config stays the source.
  const assistant = useAssistantAvailable().available;
  const review = useReviewAvailable();
  const groups = groupedMenuFor(permissions)
    .map((g) => ({ ...g, entries: g.entries.filter((e) => (e.id !== "assistant" || assistant) && (e.id !== "weekly-review" || review)) }))
    .filter((g) => g.entries.length);

  // Esc closes the phone drawer.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen, setMobileOpen]);

  // Icon rail: by choice, or forced between 769 and 1100px. On phones the drawer is always full width.
  const midWidth = useMediaQuery("(min-width: 769px) and (max-width: 1100px)");
  const wide = useMediaQuery("(min-width: 769px)");
  const rail = wide && (collapsed || midWidth);

  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-ink/30 md:hidden"
        />
      ) : null}
      <aside
        id="app-sidebar"
        className={cn(
          "z-40 flex shrink-0 flex-col overflow-y-auto border-r border-glass-line bg-glass-side px-3 py-4 backdrop-blur-[var(--blur-side)]",
          // phone: fixed drawer under the 56px phone bar; md+: full-height column that stays put while the page
          // scrolls (it scrolls on its own when the menu is taller than the window). No top header (redesign).
          "fixed top-14 bottom-0 left-0 w-60 -translate-x-full transition-transform md:sticky md:top-0 md:h-dvh md:translate-x-0 md:self-start",
          mobileOpen && "translate-x-0",
          rail && "md:w-16 md:px-2",
        )}
      >
        {/* Top: app name and the collapse toggle (the toggle only where the rail is a choice, >1100px). */}
        <div className={cn("hidden items-center gap-1.5 pb-3.5 md:flex", rail && "justify-center")}>
          {/* On the forced rail (769-1100px, no toggle) the app icon alone keeps the top from being empty. */}
          {rail && collapsed ? null : (
            <Link
              href={homeRouteFor(permissions)}
              aria-label={APP_NAME}
              className={cn("flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1", rail && "flex-none justify-center px-0")}
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-control bg-brand text-white">
                <LayoutGrid className="size-3.5" />
              </span>
              {rail ? null : <span className="truncate text-lg font-bold tracking-tight text-brand">{APP_NAME}</span>}
            </Link>
          )}
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden size-8 shrink-0 place-items-center rounded-control text-ink-muted hover:bg-nav-hover hover:text-ink min-[1101px]:grid"
          >
            {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
          </button>
        </div>

        {/* Work as (Administrator only) sits above the menu it changes (user decision 2026-11-23). */}
        <WorkAs rail={rail} />

        <nav aria-label="Main" className="flex flex-col gap-0.5">
          {groups.map(({ group, entries }, i) => (
            <div key={group} className={cn("flex flex-col gap-0.5", rail && i && "mt-2")}>
              {/* Sentence-case group label, as in the redesign ("Plan & report"). */}
              <div className={cn("px-2.5 pb-1 text-xs font-medium text-ink-muted", i ? "pt-3" : "pt-0", rail && "hidden")}>
                {group}
              </div>
              {entries.map((entry) => (
                <NavLink
                  key={entry.id}
                  entry={entry}
                  active={isActive(pathname, entry.href)}
                  collapsed={rail}
                  onNavigate={() => setMobileOpen(false)}
                />
              ))}
            </div>
          ))}
        </nav>

        {/* Foot: Notifications and the user, as in the redesign's sidebar. */}
        <div className="mt-auto flex flex-col gap-0.5 border-t border-line pt-2.5">
          <AssistantLauncher rail={rail} />
          <NotificationsBell rail={rail} />
          <ProfileMenu trigger="row" rail={rail} />
        </div>
      </aside>
    </>
  );
}
