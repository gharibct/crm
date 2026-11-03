"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useTaskSummary } from "@/lib/api/engagement";
import {
  ICON_GROUPS,
  groupedMenuForRole,
  type MenuEntry,
} from "@/lib/menu-config";
import { cn } from "@/lib/utils";
import { useRole } from "@/stores/session";

// Dark teal sidebar: an uppercase label per menu-config group, then its links. Every
// colour is a theme token (app/theme.css, --color-nav-*), so the palette is changed there.

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function TaskBadge({ id, active }: { id: string; active: boolean }) {
  const tasks = useTaskSummary();
  if (id !== "tasks") return null;
  const myOpen = tasks.data?.my_open ?? 0;
  const myOverdue = tasks.data?.my_overdue ?? 0;
  if (myOpen <= 0) return null;
  return (
    <span
      title={`${myOpen} open, ${myOverdue} overdue`}
      className={cn(
        "ml-auto rounded-full px-2 text-[11px] font-semibold tabular-nums",
        myOverdue
          ? "bg-nav-badge text-nav-fg"
          : active
            ? "bg-nav-active-fg/15"
            : "bg-nav-fg/20 text-nav-fg",
      )}
    >
      {myOpen}
    </span>
  );
}

// Entries of an icon group (Dashboards) show their icon; the others are indented to the
// same text column, so every label lines up.
function NavLink({
  entry,
  active,
  withIcon,
}: {
  entry: MenuEntry;
  active: boolean;
  withIcon: boolean;
}) {
  const Icon = entry.icon;
  return (
    <Link
      href={entry.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-3 text-sm transition-colors",
        withIcon ? "py-2.5" : "py-2 pl-[38px]",
        active
          ? "bg-nav-active font-semibold text-nav-active-fg"
          : "text-nav-fg/90 hover:bg-nav-hover hover:text-nav-fg",
      )}
    >
      {withIcon ? <Icon className="size-4 shrink-0" /> : null}
      <span className="truncate">{entry.label}</span>
      <TaskBadge id={entry.id} active={active} />
    </Link>
  );
}

export function AppSidebar() {
  const pathname = usePathname();
  const role = useRole();

  return (
    <aside className="w-60 shrink-0 overflow-y-auto bg-nav-bg px-3 py-5">
      <nav aria-label="Main" className="flex flex-col gap-0.5">
        {groupedMenuForRole(role).map(({ group, entries }, i) => (
          <div key={group} className="flex flex-col gap-0.5">
            <div
              className={cn(
                "px-3 pb-1.5 text-[11px] tracking-[.08em] text-nav-section uppercase",
                i ? "pt-[18px]" : "pt-1",
              )}
            >
              {group}
            </div>
            {entries.map((entry) => (
              <NavLink
                key={entry.id}
                entry={entry}
                active={isActive(pathname, entry.href)}
                withIcon={ICON_GROUPS.has(group)}
              />
            ))}
          </div>
        ))}
      </nav>
    </aside>
  );
}
