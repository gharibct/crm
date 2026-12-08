"use client";

import * as React from "react";

import { EmptyState } from "@/components/forms/empty-state";
import { ExportButton, GRID_EXPORT_BAR_PX, GridExportBar } from "@/components/forms/export-button";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { Empty, Pager, Person } from "@/components/shared/glass-kit";
import { KpiRow, KpiTile, LoadingState, PageShell, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import {
  ACCESS_ACTIVITY_LABELS,
  ACCESS_EVENT_LABELS,
  SIGN_IN_METHOD_LABELS,
  type AccessActivity,
  type AccessEvent,
  type AccessEventRow,
  type UserAccess,
  fetchAllAccessEvents,
  fetchAllUserAccess,
  useAccessEvents,
  useAccessSummary,
  useUserAccess,
} from "@/lib/api/access-history";
import { useRoles } from "@/lib/api/users";
import { formatDateTime, formatTimeAgo, isoDaysFromToday } from "@/lib/format-date";
import type { ExportColumn } from "@/lib/export";
import { roleDisplayName } from "@/lib/role-labels";
import { useCan } from "@/stores/session";

type TabId = "users" | "log";
type Period = "1" | "7" | "30" | "90" | "";
const PERIOD_LABELS: Record<Exclude<Period, "">, string> = { "1": "Today", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days" };

/** User Access History (Administration; docs/REQUIREMENTS.md): who has used the application, when they last did,
 *  and every sign-in, sign-out and Work as. Same permission as User Management. Designed by dev (docs/UI_REDESIGN.md). */
export function AccessHistoryView() {
  const canView = useCan("admin.users");
  const [tab, setTab] = React.useState<TabId>("users");
  const [activity, setActivity] = React.useState<AccessActivity | "">("");
  const [logUser, setLogUser] = React.useState<{ id: string; name: string } | null>(null);
  const summary = useAccessSummary();

  if (!canView) {
    return (
      <PageShell crumbs={[{ label: "Administration" }, { label: "User Access History" }]} title="User Access History">
        <EmptyState>Your role can&apos;t view user access.</EmptyState>
      </PageShell>
    );
  }

  const s = summary.data;
  const tile = (a: AccessActivity) => () => {
    setActivity(a);
    setTab("users");
  };

  return (
    <PageShell
      crumbs={[{ label: "Administration" }, { label: "User Access History" }]}
      title="User Access History"
      subtitle="Who has used the application and when: last time active, sign-ins, sign-outs and Work as sessions."
    >
      <KpiRow>
        <KpiTile tone="green" label="Active today" value={s?.active_day ?? "–"} sub={s ? `of ${s.active_users} active users, last 24 hours` : undefined} onClick={tile("day")} />
        <KpiTile tone="blue" label="Last 7 days" value={s?.active_week ?? "–"} sub="active users who used it" onClick={tile("week")} />
        <KpiTile tone="violet" label="Last 30 days" value={s?.active_month ?? "–"} sub="active users who used it" onClick={tile("month")} />
        <KpiTile tone="amber" label="Never signed in" value={s?.never_signed_in ?? "–"} sub="active users" onClick={tile("never")} />
      </KpiRow>

      <Tabs<TabId>
        tabs={[
          { id: "users", label: "Last access by user" },
          { id: "log", label: "Sign-in log" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "users" ? (
        <UsersTab
          activity={activity}
          onActivity={setActivity}
          onOpenLog={(u) => {
            setLogUser({ id: u.id, name: u.full_name });
            setTab("log");
          }}
        />
      ) : (
        <LogTab user={logUser} onUser={setLogUser} />
      )}
    </PageShell>
  );
}

function lastActive(u: UserAccess): string | null {
  return u.last_seen_at ?? u.last_login_at;
}

const USER_EXPORT_COLUMNS: ExportColumn<UserAccess>[] = [
  { header: "Name", value: (u) => u.full_name },
  { header: "Email", value: (u) => u.email },
  { header: "Username", value: (u) => u.ldap_username },
  { header: "Role", value: (u) => u.role_name },
  { header: "Status", value: (u) => (u.is_active ? "Active" : "Inactive") },
  {
    header: "Last active",
    value: (u) => {
      const t = lastActive(u);
      return t ? formatDateTime(t) : "Never";
    },
  },
  { header: "Last sign-in", value: (u) => (u.last_login_at ? formatDateTime(u.last_login_at) : "Never") },
  { header: "Sign-ins (30 days)", value: (u) => u.sign_ins_30d },
];

function UsersTab({
  activity,
  onActivity,
  onOpenLog,
}: {
  activity: AccessActivity | "";
  onActivity: (a: AccessActivity | "") => void;
  onOpenLog: (u: UserAccess) => void;
}) {
  const [search, setSearch] = React.useState("");
  const [roleCode, setRoleCode] = React.useState("");
  const [active, setActive] = React.useState<"true" | "false" | "">("true");
  const [skip, setSkip] = React.useState(0);
  const debounced = useDebouncedValue(search, 300);
  const limit = useFitPageSize(60, { extra: GRID_EXPORT_BAR_PX });
  const roles = useRoles();
  const query = useUserAccess({ search: debounced, roleCode, active, activity, skip, limit });
  const items = query.data?.items ?? [];

  const filtered = !!debounced || !!roleCode || active !== "true" || !!activity;
  const reset = () => {
    setSearch("");
    setRoleCode("");
    setActive("true");
    onActivity("");
    setSkip(0);
  };
  const at = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setSkip(0);
  };

  const columns: RegisterColumn<UserAccess>[] = [
    { key: "full_name", label: "Name", render: (u) => <Person name={u.full_name} sub={u.email} /> },
    { key: "role_name", label: "Role" },
    { key: "is_active", label: "Status", render: (u) => <StatusBadge value={u.is_active ? "Active" : "Inactive"} /> },
    {
      key: "last_seen_at",
      label: "Last active",
      render: (u) => {
        const t = lastActive(u);
        return t ? <span title={formatDateTime(t)}>{formatTimeAgo(t)}</span> : <span className="text-ink-muted">Never</span>;
      },
    },
    { key: "last_login_at", label: "Last sign-in", render: (u) => (u.last_login_at ? formatDateTime(u.last_login_at) : "Never") },
    { key: "sign_ins_30d", label: "Sign-ins (30 days)", align: "right", render: (u) => <span className="tabular-nums">{u.sign_ins_30d}</span> },
  ];

  return (
    <>
      <FilterToolbar
        active={filtered}
        onReset={reset}
        actions={
          <ExportButton
            title="Last access by user"
            columns={USER_EXPORT_COLUMNS}
            rows={() => fetchAllUserAccess({ search: debounced, roleCode, active, activity })}
            disabled={!query.data?.total}
          />
        }
      >
        <SearchFilter aria-label="Search users" placeholder="Search name, username or email…" value={search} onChange={(e) => at(setSearch)(e.target.value)} />
        <SelectFilter width="lg" aria-label="Activity filter" value={activity} onChange={(e) => at(onActivity)(e.target.value as AccessActivity | "")}>
          <option value="">Activity [All]</option>
          {(Object.keys(ACCESS_ACTIVITY_LABELS) as AccessActivity[]).map((a) => (
            <option key={a} value={a}>
              {ACCESS_ACTIVITY_LABELS[a]}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter width="lg" aria-label="Role filter" value={roleCode} onChange={(e) => at(setRoleCode)(e.target.value)}>
          <option value="">Role [All]</option>
          {roles.data?.map((r) => (
            <option key={r.id} value={r.code}>
              {roleDisplayName(r)}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Status filter" value={active} onChange={(e) => at(setActive)(e.target.value as "true" | "false" | "")}>
          <option value="">Status [All]</option>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </SelectFilter>
      </FilterToolbar>

      <Panel label="Last access by user">
        {query.isError ? (
          <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.isPending ? (
          <LoadingState label="Loading users…" />
        ) : items.length === 0 ? (
          <Empty title="No users match">
            <button type="button" onClick={reset} className="font-medium text-link hover:underline">
              Clear filters
            </button>
          </Empty>
        ) : (
          <>
            <GridExportBar
              title="Last access by user"
              columns={USER_EXPORT_COLUMNS}
              rows={() => fetchAllUserAccess({ search: debounced, roleCode, active, activity })}
            />
            <RegisterTable
              className="rounded-none border-0"
              items={items}
              columns={columns}
              emptyLabel="No users match your filters."
              onRowClick={onOpenLog}
            />
            <p className="px-4 pt-2 text-xs text-ink-muted">Select a user to see their sign-in log.</p>
            <Pager skip={skip} limit={limit} total={query.data?.total ?? 0} onPage={setSkip} />
          </>
        )}
      </Panel>
    </>
  );
}

function LogTab({ user, onUser }: { user: { id: string; name: string } | null; onUser: (u: { id: string; name: string } | null) => void }) {
  const [event, setEvent] = React.useState<AccessEvent | "">("");
  const [period, setPeriod] = React.useState<Period>("30");
  const [skip, setSkip] = React.useState(0);
  const limit = useFitPageSize(60, { extra: GRID_EXPORT_BAR_PX });
  // Today = from local midnight; n days = today and the n-1 days before.
  const from = period ? isoDaysFromToday(1 - Number(period)) : "";
  const query = useAccessEvents({ userId: user?.id ?? null, event, from, to: "", skip, limit });
  const items = query.data?.items ?? [];

  const filtered = !!user || !!event || period !== "30";
  const reset = () => {
    onUser(null);
    setEvent("");
    setPeriod("30");
    setSkip(0);
  };

  const detail = (e: AccessEventRow) => {
    if (!e.detail) return "";
    if (e.event === "sign_in") return SIGN_IN_METHOD_LABELS[e.detail] ?? e.detail;
    if (e.event.startsWith("work_as")) return `As ${e.detail}`;
    return e.detail;
  };
  const columns: RegisterColumn<AccessEventRow>[] = [
    { key: "at", label: "When", render: (e) => <span className="whitespace-nowrap">{formatDateTime(e.at)}</span> },
    { key: "user_name", label: "User", render: (e) => <Person name={e.user_name} /> },
    { key: "event", label: "Event", render: (e) => ACCESS_EVENT_LABELS[e.event] },
    { key: "detail", label: "Details", render: (e) => detail(e) || <span className="text-ink-muted">–</span> },
  ];

  const eventColumns: ExportColumn<AccessEventRow>[] = [
    { header: "When", value: (e) => formatDateTime(e.at) },
    { header: "User", value: (e) => e.user_name },
    { header: "Event", value: (e) => ACCESS_EVENT_LABELS[e.event] },
    { header: "Details", value: detail },
  ];

  return (
    <>
      <FilterToolbar
        active={filtered}
        onReset={reset}
        actions={
          <ExportButton
            title="Sign-in log"
            columns={eventColumns}
            rows={() => fetchAllAccessEvents({ userId: user?.id ?? null, event, from, to: "" })}
            disabled={!query.data?.total}
          />
        }
      >
        <div className="w-64">
          <ResourcePicker
            className="h-10 text-sm"
            value={user?.id ?? null}
            initialLabel={user?.name}
            activeOnly={false}
            placeholder="User [All]"
            onChange={(id) => {
              onUser(id ? { id, name: "" } : null);
              setSkip(0);
            }}
          />
        </div>
        <SelectFilter width="lg" aria-label="Event filter" value={event} onChange={(e) => { setEvent(e.target.value as AccessEvent | ""); setSkip(0); }}>
          <option value="">Event [All]</option>
          {(Object.keys(ACCESS_EVENT_LABELS) as AccessEvent[]).map((k) => (
            <option key={k} value={k}>
              {ACCESS_EVENT_LABELS[k]}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Period filter" value={period} onChange={(e) => { setPeriod(e.target.value as Period); setSkip(0); }}>
          {(Object.keys(PERIOD_LABELS) as Exclude<Period, "">[]).map((p) => (
            <option key={p} value={p}>
              {PERIOD_LABELS[p]}
            </option>
          ))}
          <option value="">All time</option>
        </SelectFilter>
      </FilterToolbar>

      <Panel label="Sign-in log">
        {query.isError ? (
          <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.isPending ? (
          <LoadingState label="Loading the sign-in log…" />
        ) : items.length === 0 ? (
          <Empty title="Nothing in this period">
            {filtered ? (
              <button type="button" onClick={reset} className="font-medium text-link hover:underline">
                Clear filters
              </button>
            ) : (
              "No one has signed in during the last 30 days."
            )}
          </Empty>
        ) : (
          <>
            <GridExportBar
              title="Sign-in log"
              columns={eventColumns}
              rows={() => fetchAllAccessEvents({ userId: user?.id ?? null, event, from, to: "" })}
            />
            <RegisterTable className="rounded-none border-0" items={items} columns={columns} emptyLabel="Nothing in this period." />
            <Pager skip={skip} limit={limit} total={query.data?.total ?? 0} onPage={setSkip} />
          </>
        )}
      </Panel>
    </>
  );
}

function Panel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section
      aria-label={label}
      className="mt-4 overflow-hidden rounded-card border border-glass-line bg-glass-card pb-3.5 shadow-card backdrop-blur-[var(--blur-card)]"
    >
      {children}
    </section>
  );
}
