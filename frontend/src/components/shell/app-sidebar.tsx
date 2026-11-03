"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useTaskSummary } from "@/lib/api/engagement";
import { groupedMenuForRole } from "@/lib/menu-config";
import { cn } from "@/lib/utils";
import { useRole } from "@/stores/session";

// Role-filtered menu driven by lib/menu-config.ts, in its named groups.
export function AppSidebar() {
  const pathname = usePathname();
  const role = useRole();
  const tasks = useTaskSummary();
  const myOpen = tasks.data?.my_open ?? 0;
  const myOverdue = tasks.data?.my_overdue ?? 0;

  return (
    <nav aria-label="Main" className="w-60 shrink-0 overflow-y-auto border-r border-slate-200 bg-white p-3">
      {groupedMenuForRole(role).map(({ group, entries }) => (
        <div key={group} className="mb-3">
          <p className="px-3 pb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">{group}</p>
          <ul className="space-y-0.5">
            {entries.map(({ id, label, href, icon: Icon }) => {
              const active = pathname === href || pathname.startsWith(`${href}/`);
              return (
                <li key={id}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
                      active
                        ? "bg-[#E8F2FC] text-[#205889]"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{label}</span>
                    {id === "tasks" && myOpen > 0 ? (
                      <span
                        title={`${myOpen} open, ${myOverdue} overdue`}
                        className={cn(
                          "rounded-full px-2 text-[11px] tabular-nums",
                          myOverdue ? "bg-red-600 text-white" : "bg-slate-100 text-slate-600"
                        )}
                      >
                        {myOpen}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
