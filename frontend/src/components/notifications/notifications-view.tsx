"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { PaginationBar } from "@/components/forms/pagination-bar";
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadCount,
  type AppNotification,
} from "@/lib/api/notifications";
import { cn, timeAgo } from "@/lib/utils";

const PAGE_SIZE = 20;

export function NotificationsView() {
  const router = useRouter();
  const [unreadOnly, setUnreadOnly] = React.useState(false);
  const [skip, setSkip] = React.useState(0);

  const { data: count } = useUnreadCount();
  const list = useNotifications({ unreadOnly, skip, limit: PAGE_SIZE });
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  const unread = count?.unread ?? 0;
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  const setFilter = (next: boolean) => {
    setUnreadOnly(next);
    setSkip(0);
  };

  const onRowClick = (n: AppNotification) => {
    if (n.read_at === null) markRead.mutate(n.id);
    if (n.link) router.push(n.link);
  };

  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-ink">Notifications</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {unread > 0 ? `${unread} unread` : "All caught up"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => markAll.mutate()}
          disabled={unread === 0 || markAll.isPending}
          className="text-sm font-semibold text-link hover:underline disabled:text-field-placeholder disabled:no-underline"
        >
          Mark all read
        </button>
      </div>

      <div className="mb-4 inline-flex rounded-lg border border-line bg-surface p-0.5 text-sm font-semibold">
        {[
          { label: "All", value: false },
          { label: "Unread", value: true },
        ].map((tab) => (
          <button
            key={tab.label}
            type="button"
            onClick={() => setFilter(tab.value)}
            className={cn(
              "rounded-md px-4 py-1.5",
              unreadOnly === tab.value ? "bg-link text-white" : "text-ink-body hover:bg-surface-subtle"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
        {list.isLoading ? (
          <p className="px-5 py-12 text-center text-sm text-ink-muted">Loading…</p>
        ) : items.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-ink-muted">
            {unreadOnly ? "No unread notifications." : "No notifications yet."}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line-soft">
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => onRowClick(n)}
                    className={cn(
                      "flex w-full items-start gap-3 px-5 py-4 text-left hover:bg-surface-subtle",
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
                        <span className="mt-0.5 block text-sm text-ink-muted">{n.body}</span>
                      ) : null}
                      <span className="mt-1 block text-xs font-medium text-field-placeholder">
                        {timeAgo(n.created_at)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {total > PAGE_SIZE ? (
              <PaginationBar skip={skip} limit={PAGE_SIZE} total={total} onPageChange={setSkip} />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
