"use client";

import * as React from "react";
import { Plus, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { StatusBadge } from "@/components/forms/status-badge";
import { PageBanner } from "@/components/shell/page-banner";
import { PageBreadcrumb } from "@/components/shell/page-breadcrumb";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { type User, useRoles, useUsers } from "@/lib/api/users";
import { formatDayMonYear } from "@/lib/format-date";
import { roleDisplayName } from "@/lib/role-labels";
import { useRole } from "@/stores/session";
import { UserFormDrawer } from "./user-form-drawer";

const PAGE_SIZE = 20;

// Admin screen for the user directory: who can sign in and with which role.
// There is no delete: deactivate instead, so history (owners, audit) keeps its
// referent. The server enforces the Admin gate; this check only avoids showing
// a screen whose every write would 403.
export function UsersView() {
  const role = useRole();

  const [search, setSearch] = React.useState("");
  const [roleCode, setRoleCode] = React.useState("");
  const [active, setActive] = React.useState<"true" | "false" | "">("");
  const [skip, setSkip] = React.useState(0);
  const [drawer, setDrawer] = React.useState<{ open: boolean; user: User | null }>({ open: false, user: null });

  const debouncedSearch = useDebouncedValue(search, 300);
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
    { key: "full_name", label: "Name" },
    { key: "ldap_username", label: "Username" },
    { key: "email", label: "Email" },
    { key: "role_id", label: "Role", render: (u) => roleName(u.role_id) },
    { key: "is_active", label: "Status", render: (u) => <StatusBadge value={u.is_active ? "Active" : "Inactive"} /> },
    { key: "password_set", label: "Password", render: (u) => (u.password_set ? "Set" : "Not set") },
    {
      key: "last_login_at",
      label: "Last sign-in",
      render: (u) => (u.last_login_at ? formatDayMonYear(u.last_login_at) : "Never"),
    },
  ];

  if (role !== "ADMIN") {
    return (
      <main className="flex-1 bg-slate-50 p-8">
        <p className="mx-auto max-w-6xl py-12 text-center text-slate-500">
          Only an Admin can manage users.
        </p>
      </main>
    );
  }

  const filtered = !!debouncedSearch || !!roleCode || !!active;

  return (
    <main className="flex-1 bg-slate-50 p-8">
      <div className="mx-auto max-w-6xl">
        <PageBreadcrumb items={[{ label: "Users" }]} />
        <div className="mt-3 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-slate-900">Users</h1>
          <Button onClick={() => setDrawer({ open: true, user: null })}>
            <Plus className="size-4" />
            New user
          </Button>
        </div>
        <PageBanner />

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <div className="relative w-72">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
            <Input
              aria-label="Search users"
              placeholder="Search name, email or username…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSkip(0);
              }}
              className="h-11 pl-9"
            />
          </div>
          <NativeSelect
            aria-label="Filter by role"
            value={roleCode}
            onChange={(e) => {
              setRoleCode(e.target.value);
              setSkip(0);
            }}
            className="w-44"
          >
            <option value="">All roles</option>
            {roles.data?.map((r) => (
              <option key={r.id} value={r.code}>
                {roleDisplayName(r)}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Filter by status"
            value={active}
            onChange={(e) => {
              setActive(e.target.value as "true" | "false" | "");
              setSkip(0);
            }}
            className="w-40"
          >
            <option value="">Any status</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </NativeSelect>
        </div>

        <div className="mt-4">
          {query.isError ? (
            <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
          ) : query.isPending ? (
            <p className="py-12 text-center text-slate-500">Loading users…</p>
          ) : users.length === 0 && !filtered ? (
            <EmptyState>No users yet. Add the first one.</EmptyState>
          ) : (
            <>
              <RegisterTable
                items={users}
                columns={columns}
                emptyLabel="No users match your filters."
                onEdit={(user) => setDrawer({ open: true, user })}
              />
              <PaginationBar skip={skip} limit={PAGE_SIZE} total={query.data?.total ?? 0} onPageChange={setSkip} />
            </>
          )}
        </div>
      </div>

      <UserFormDrawer
        open={drawer.open}
        user={drawer.user}
        onClose={() => setDrawer((d) => ({ ...d, open: false }))}
      />
    </main>
  );
}
