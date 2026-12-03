"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";

import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadCount,
  type AppNotification,
} from "@/lib/api/notifications";
import { cn, timeAgo } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** Sidebar entry "Notifications" (the redesign has no top header): bell, label and unread count; on the icon
 *  rail only the bell with a dot. Opens the unread popover beside the sidebar. */
export function NotificationsBell({ rail = false }: { rail?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const { data: count } = useUnreadCount();
  // The bell popup is an unread-only view — once "Mark all read" (or a row
  // click) clears them, the list empties to the "all caught up" state. The
  // full read + unread history lives on the /notifications page.
  const { data: page } = useNotifications({ unreadOnly: true, limit: 10 });
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  const unread = count?.unread ?? 0;
  const items = page?.items ?? [];

  const onRowClick = (n: AppNotification) => {
    if (n.read_at === null) markRead.mutate(n.id);
    setOpen(false);
    if (n.link) router.push(n.link);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}
          className={cn(
            "relative flex w-full items-center gap-2.5 rounded-control px-3 py-2.5 text-sm text-nav-fg transition-colors hover:bg-nav-hover data-[state=open]:bg-nav-hover",
            rail && "justify-center px-0",
          )}
        >
          <Bell className="size-4 shrink-0" />
          {rail ? null : <span className="truncate">Notifications</span>}
          {unread > 0 ? (
            rail ? (
              <span aria-hidden className="absolute top-2 left-1/2 ml-1 size-2 rounded-full bg-forecast-commit" />
            ) : (
              <span className="ml-auto inline-grid h-5 min-w-5 place-items-center rounded-full bg-forecast-commit px-[5px] text-2xs leading-none font-semibold text-white tabular-nums">
                {unread > 99 ? "99+" : unread}
              </span>
            )
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={24} className="w-96 max-w-[calc(100vw-2rem)] p-0">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <span className="text-sm font-bold text-ink">Notifications</span>
          <button
            type="button"
            onClick={() => markAll.mutate()}
            disabled={unread === 0 || markAll.isPending}
            className="text-xs font-semibold text-link hover:underline disabled:text-field-placeholder disabled:no-underline"
          >
            Mark all read
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-muted">You&apos;re all caught up.</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => onRowClick(n)}
                    className={cn(
                      "flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-subtle",
                      n.read_at === null && "bg-blue-50/40"
                    )}
                  >
                    <span
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        n.read_at === null ? "bg-link" : "bg-transparent"
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink">{n.title}</span>
                      {n.body ? (
                        <span className="mt-0.5 block truncate text-xs text-ink-muted">{n.body}</span>
                      ) : null}
                      <span className="mt-1 block text-2xs font-medium text-field-placeholder">
                        {timeAgo(n.created_at)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-line px-4 py-2.5 text-right">
          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="text-xs font-semibold text-link hover:underline"
          >
            See all &rarr;
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
