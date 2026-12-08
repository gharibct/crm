"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/forms/empty-state";
import { ExportButton, GRID_EXPORT_BAR_PX, GridExportBar } from "@/components/forms/export-button";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { StatusBadge } from "@/components/forms/status-badge";
import { Empty, Pager, Person } from "@/components/shared/glass-kit";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { USER_TYPE_LABELS, fetchAllUsers, type User, useRoles, useUsers } from "@/lib/api/users";
import type { ExportColumn } from "@/lib/export";
import { formatDateTime, formatDayMonYear } from "@/lib/format-date";
import { roleDisplayName } from "@/lib/role-labels";
import { useCan } from "@/stores/session";
import { UserFormDrawer } from "./user-form-drawer";


// User Management: who can sign in, with which role, and how their data visibility is established.
// There is no delete: deactivate instead, so history (owners, audit) keeps its
// referent. The server enforces the Admin gate; this check only avoids showing
// a screen whose every write would 403.
export function UsersView() {
  const canAdminister = useCan("admin.users");

  const [search, setSearch] = React.useState("");
  const [roleCode, setRoleCode] = React.useState("");
  // Opens on Active users (decision 2026-11-23: the imported users are inactive); Reset returns here.
  const [active, setActive] = React.useState<"true" | "false" | "">("true");
  const [skip, setSkip] = React.useState(0);
  const [drawer, setDrawer] = React.useState<{ open: boolean; user: User | null }>({ open: false, user: null });

  const debouncedSearch = useDebouncedValue(search, 300);
  const PAGE_SIZE = useFitPageSize(60, { extra: GRID_EXPORT_BAR_PX });
  const query = useUsers({ search: debouncedSearch, roleCode, active, skip, limit: PAGE_SIZE });
  const roles = useRoles();

  const users = React.useMemo(() => query.data?.items ?? [], [query.data]);
  const roleName = React.useCallback(
    (id: string) => {
      const r = roles.data?.find((x) => x.id === id);
      return r ? roleDisplayName(r) : "—";
    },
    [roles.data],
  );

  const columns: RegisterColumn<User>[] = [
    { key: "full_name", label: "Name", render: (u) => <Person name={u.full_name} sub={u.email} /> },
    { key: "ldap_username", label: "Username" },
    { key: "role_id", label: "Role", render: (u) => roleName(u.role_id) },
    { key: "user_type", label: "User type", render: (u) => (u.user_type ? USER_TYPE_LABELS[u.user_type] : "Not classified") },
    { key: "is_active", label: "Status", render: (u) => <StatusBadge value={u.is_active ? "Active" : "Inactive"} /> },
    { key: "password_set", label: "Password", render: (u) => (u.password_set ? "Set" : "Not set") },
    {
      key: "last_login_at",
      label: "Last sign-in",
      render: (u) => (u.last_login_at ? formatDayMonYear(u.last_login_at) : "Never"),
    },
  ];

  const exportColumns: ExportColumn<User>[] = [
    { header: "Name", value: (u) => u.full_name },
    { header: "Email", value: (u) => u.email },
    { header: "Username", value: (u) => u.ldap_username },
    { header: "Job title", value: (u) => u.job_title },
    { header: "Role", value: (u) => roleName(u.role_id) },
    { header: "User type", value: (u) => (u.user_type ? USER_TYPE_LABELS[u.user_type] : "Not classified") },
    { header: "Status", value: (u) => (u.is_active ? "Active" : "Inactive") },
    { header: "Password", value: (u) => (u.password_set ? "Set" : "Not set") },
    { header: "Last sign-in", value: (u) => (u.last_login_at ? formatDateTime(u.last_login_at) : "Never") },
  ];

  if (!canAdminister) {
    return (
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        <p className="mx-auto max-w-[1400px] py-12 text-center text-ink-muted">
          Your role can&apos;t manage users.
        </p>
      </main>
    );
  }

  const filtered = !!debouncedSearch || !!roleCode || active !== "true";
  const resetFilters = () => {
    setSearch("");
    setRoleCode("");
    setActive("true");
    setSkip(0);
  };

  return (
    <PageShell
      crumbs={[{ label: "Administration" }, { label: "User Management" }]}
      title="User Management"
      subtitle="Who can sign in, with which role. Reporting lines and data visibility are set on Sales Organization, Corporate Teams and Data Visibility Profiles."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ExportButton
            size="lg"
            title="Users"
            columns={exportColumns}
            rows={() => fetchAllUsers({ search: debouncedSearch, roleCode, active })}
            disabled={!query.data?.total}
          />
          <Button size="lg" onClick={() => setDrawer({ open: true, user: null })}>
            <Plus className="size-4" /> Add user
          </Button>
        </div>
      }
    >
      <FilterToolbar active={filtered} onReset={resetFilters}>
        <SearchFilter
          aria-label="Search users"
          placeholder="Search name, username or email…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSkip(0);
          }}
        />
        <SelectFilter
          width="lg"
          aria-label="Role filter"
          value={roleCode}
          onChange={(e) => {
            setRoleCode(e.target.value);
            setSkip(0);
          }}
        >
          <option value="">Role [All]</option>
          {roles.data?.map((r) => (
            <option key={r.id} value={r.code}>
              {roleDisplayName(r)}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter
          aria-label="Active filter"
          value={active}
          onChange={(e) => {
            setActive(e.target.value as "true" | "false" | "");
            setSkip(0);
          }}
        >
          <option value="">Status [All]</option>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </SelectFilter>
      </FilterToolbar>

      <section aria-label="Users" className="mt-4 overflow-hidden rounded-card border border-glass-line bg-glass-card pb-3.5 shadow-card backdrop-blur-[var(--blur-card)]">
        {query.isError ? (
          <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.isPending ? (
          <LoadingState label="Loading users…" />
        ) : users.length === 0 && !filtered ? (
          <EmptyState>No users yet. Add the first one.</EmptyState>
        ) : users.length === 0 ? (
          <Empty title="No users match">
            <button type="button" onClick={resetFilters} className="font-medium text-link hover:underline">
              Clear filters
            </button>
          </Empty>
        ) : (
          <>
            <GridExportBar title="Users" columns={exportColumns} rows={() => fetchAllUsers({ search: debouncedSearch, roleCode, active })} />
            <RegisterTable
              className="rounded-none border-0"
              items={users}
              columns={columns}
              emptyLabel="No users match your filters."
              onEdit={(user) => setDrawer({ open: true, user })}
            />
            <Pager skip={skip} limit={PAGE_SIZE} total={query.data?.total ?? 0} onPage={setSkip} />
          </>
        )}
      </section>

      <UserFormDrawer
        open={drawer.open}
        user={drawer.user}
        onClose={() => setDrawer((d) => ({ ...d, open: false }))}
      />
    </PageShell>
  );
}
