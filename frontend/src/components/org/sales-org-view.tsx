"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, Pencil, Plus, Power } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { Field } from "@/components/forms/form-primitives";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { Card, InfoList, LoadingState, PageShell, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ApiError } from "@/lib/api/client";
import { unitPathLabel, useOrgUnits, useSetAssignments, useUpdateOrgUnit, type OrgUnit } from "@/lib/api/org";
import { useRoles, useUsers, type User } from "@/lib/api/users";
import { roleDisplayName } from "@/lib/role-labels";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";
import { OrgUnitDrawer, type OrgDrawerState } from "./org-unit-drawer";

// Users eligible to manage / be members of a unit. The org is small enough to
// load one page of active users; the backend still validates every id.
function usePeople() {
  const users = useUsers({ active: "true", skip: 0, limit: 200 });
  const roles = useRoles();
  return React.useMemo(() => {
    const code = (u: User) => roles.data?.find((r) => r.id === u.role_id)?.code;
    const all = users.data?.items ?? [];
    return {
      all,
      roleName: (u: User) => {
        const r = roles.data?.find((x) => x.id === u.role_id);
        return r ? roleDisplayName(r) : "";
      },
      managers: all.filter((u) => ["SALES_MANAGER", "SALES_HEAD", "ADMIN"].includes(code(u) ?? "")),
      sellers: all.filter((u) => ["SALESPERSON", "SALES_MANAGER"].includes(code(u) ?? "")),
      isPending: users.isPending || roles.isPending,
    };
  }, [users.data, users.isPending, roles.data, roles.isPending]);
}

type Tab = "tree" | "users";

export function SalesOrgView() {
  const role = useRole();
  const isAdmin = role === "ADMIN";
  const [tab, setTab] = React.useState<Tab>("tree");
  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Sales Organization" }]}
      title="Sales Organization"
      subtitle="Units of any depth, their managers and salespeople. Salespeople may belong to several units and can sell anywhere."
    >
      {!isAdmin ? <p className="mb-4 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">Read-only: only Administrators change the organization.</p> : null}
      <Tabs<Tab>
        tabs={[
          { id: "tree", label: "Hierarchy" },
          { id: "users", label: "User assignments" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "tree" ? <Hierarchy isAdmin={isAdmin} /> : <Assignments isAdmin={isAdmin} />}
    </PageShell>
  );
}

function Hierarchy({ isAdmin }: { isAdmin: boolean }) {
  const units = useOrgUnits();
  const people = usePeople();
  const [selected, setSelected] = React.useState<string | null>(null);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
  const [showInactive, setShowInactive] = React.useState(false);
  const [drawer, setDrawer] = React.useState<OrgDrawerState>({ open: false, unit: null });
  const [toggling, setToggling] = React.useState<OrgUnit | null>(null);
  const update = useUpdateOrgUnit();
  const banner = usePageBanner();

  if (units.isError) return <QueryErrorState error={units.error} onRetry={() => units.refetch()} />;
  if (units.isPending) return <LoadingState />;
  const all = units.data;
  const visible = all.filter((u) => showInactive || u.is_active);
  const roots = visible.filter((u) => !u.parent_id || !all.some((p) => p.id === u.parent_id));
  const unit = all.find((u) => u.id === selected) ?? roots[0];
  const name = (id: string) => people.all.find((u) => u.id === id)?.full_name ?? "…";

  const renderNode = (u: OrgUnit, depth: number): React.ReactNode => {
    const children = visible.filter((c) => c.parent_id === u.id);
    const open = !collapsed.has(u.id);
    return (
      <div key={u.id}>
        <div
          className={cn("flex items-center gap-1 rounded-lg py-1.5 pr-2 text-sm", unit?.id === u.id ? "bg-[#E8F2FC] text-[#1a4a7a]" : "hover:bg-slate-50", !u.is_active && "opacity-50")}
          style={{ paddingLeft: depth * 18 + 4 }}
        >
          <button
            type="button"
            aria-label={open ? "Collapse" : "Expand"}
            className={cn("rounded p-0.5 text-slate-400", !children.length && "invisible")}
            onClick={() => setCollapsed((s) => (s.has(u.id) ? new Set([...s].filter((x) => x !== u.id)) : new Set([...s, u.id])))}
          >
            {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
          <button type="button" className="flex flex-1 items-center gap-2 text-left" onClick={() => setSelected(u.id)}>
            <span className="font-semibold">{u.name}</span>
            <span className="text-xs text-slate-400">{u.code}</span>
            <span className="ml-auto text-xs text-slate-400">{u.member_ids.length} members</span>
          </button>
        </div>
        {open ? children.map((c) => renderNode(c, depth + 1)) : null}
      </div>
    );
  };

  const confirmToggle = () => {
    const target = toggling;
    setToggling(null);
    if (!target) return;
    update.mutate(
      { id: target.id, is_active: !target.is_active },
      {
        onSuccess: () => banner.showSuccess(`${target.name} ${target.is_active ? "deactivated" : "reactivated"}.`),
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not change the unit."),
      }
    );
  };

  return (
    <div className="grid gap-6 xl:grid-cols-12">
      <Card
        className="xl:col-span-5"
        title="Hierarchy"
        actions={
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <Checkbox checked={showInactive} onCheckedChange={(v) => setShowInactive(v === true)} /> Inactive
            </label>
            <Button size="sm" disabled={!isAdmin} onClick={() => setDrawer({ open: true, unit: null, parentId: null })}>
              <Plus className="size-3.5" /> Root unit
            </Button>
          </div>
        }
      >
        {roots.length ? roots.map((r) => renderNode(r, 0)) : <EmptyState>No units yet.</EmptyState>}
      </Card>
      <div className="xl:col-span-7">
        {unit ? (
          <Card
            title={
              <span className="flex items-center gap-2 text-base">
                {unit.name}
                {!unit.is_active ? <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">Inactive</span> : null}
              </span>
            }
            subtitle={unitPathLabel(all, unit.id)}
            actions={
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" disabled={!isAdmin || !unit.is_active} onClick={() => setDrawer({ open: true, unit: null, parentId: unit.id })}>
                  <Plus className="size-3.5" /> Sub-unit
                </Button>
                <Button size="sm" variant="outline" disabled={!isAdmin} onClick={() => setDrawer({ open: true, unit })}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
                <Button size="sm" variant={unit.is_active ? "destructive" : "outline"} disabled={!isAdmin} onClick={() => setToggling(unit)}>
                  <Power className="size-3.5" /> {unit.is_active ? "Deactivate" : "Reactivate"}
                </Button>
              </div>
            }
          >
            <InfoList
              rows={[
                ["Code", unit.code],
                ["Description", unit.description],
                ["Managers", unit.manager_ids.map(name).join(", ")],
                ["Sub-units", all.filter((c) => c.parent_id === unit.id).map((c) => c.name).join(", ")],
              ]}
            />
            <h3 className="mt-6 mb-2 text-sm font-bold text-slate-900">Members</h3>
            {unit.member_ids.length ? (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {unit.member_ids.map((id) => {
                  const u = people.all.find((x) => x.id === id);
                  return (
                    <li key={id} className="flex justify-between px-3 py-2 text-sm">
                      <span className="font-semibold">{u?.full_name ?? "…"}</span>
                      <span className="text-slate-500">{u?.job_title ?? (u ? people.roleName(u) : "")}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState>No members.</EmptyState>
            )}
          </Card>
        ) : null}
      </div>
      <OrgUnitDrawer
        state={drawer}
        managers={people.managers}
        members={people.sellers}
        onClose={() => setDrawer({ open: false, unit: null })}
        onSaved={(u) => setSelected(u.id)}
      />
      <ConfirmationDialog
        open={toggling !== null}
        onOpenChange={(open) => !open && setToggling(null)}
        title={toggling?.is_active ? "Deactivate unit?" : "Reactivate unit?"}
        message={
          toggling?.is_active
            ? `${toggling.name} will no longer be offered for new opportunities and targets; existing records keep it. Child units must be deactivated first.`
            : `${toggling?.name ?? ""} will be available again.`
        }
        confirmLabel={toggling?.is_active ? "Deactivate" : "Reactivate"}
        confirmVariant={toggling?.is_active ? "destructive" : "default"}
        onConfirm={confirmToggle}
      />
    </div>
  );
}

function Assignments({ isAdmin }: { isAdmin: boolean }) {
  const units = useOrgUnits();
  const people = usePeople();
  const [editing, setEditing] = React.useState<User | null>(null);
  if (units.isError) return <QueryErrorState error={units.error} onRetry={() => units.refetch()} />;
  if (units.isPending || people.isPending) return <LoadingState />;
  const all = units.data;
  const relevant = people.all.filter((u) => people.managers.includes(u) || people.sellers.includes(u));
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-[#D0D9E2] bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#8EBBE0] bg-[#D6E9F8] text-left text-xs font-bold tracking-wide text-[#205889] uppercase">
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Member of</th>
              <th className="px-4 py-3">Manages</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E9EE]">
            {relevant.map((u) => (
              <tr key={u.id} className="bg-white even:bg-[#F8FAFB]">
                <td className="px-4 py-3">
                  <div className="font-semibold">{u.full_name}</div>
                  <div className="text-xs text-slate-500">{u.job_title}</div>
                </td>
                <td className="px-4 py-3">{people.roleName(u)}</td>
                <td className="px-4 py-3">{all.filter((x) => x.member_ids.includes(u.id)).map((x) => unitPathLabel(all, x.id)).join("; ") || "—"}</td>
                <td className="px-4 py-3">{all.filter((x) => x.manager_ids.includes(u.id)).map((x) => unitPathLabel(all, x.id)).join("; ") || "—"}</td>
                <td className="px-4 py-3 text-right">
                  <Button size="sm" variant="outline" disabled={!isAdmin} onClick={() => setEditing(u)}>
                    Assign
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Sheet open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent>{editing ? <AssignmentForm user={editing} units={all} onClose={() => setEditing(null)} /> : null}</SheetContent>
      </Sheet>
    </>
  );
}

function AssignmentForm({ user, units, onClose }: { user: User; units: OrgUnit[]; onClose: () => void }) {
  const [member, setMember] = React.useState(units.filter((u) => u.member_ids.includes(user.id)).map((u) => u.id));
  const [managed, setManaged] = React.useState(units.filter((u) => u.manager_ids.includes(user.id)).map((u) => u.id));
  const save = useSetAssignments();
  const banner = usePageBanner();
  const options = units.filter((u) => u.is_active).map((u) => ({ value: u.id, label: unitPathLabel(units, u.id) }));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>Assignments – {user.full_name}</SheetTitle>
        <SheetDescription>A person may be a member of several units.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <Field label="Member of">
          <MultiSelectChecklist options={options} value={member} onChange={setMember} emptyLabel="No active units." />
        </Field>
        <Field label="Manages">
          <MultiSelectChecklist options={options} value={managed} onChange={setManaged} emptyLabel="No active units." />
        </Field>
      </div>
      <SheetFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              { userId: user.id, member_unit_ids: member, managed_unit_ids: managed },
              {
                onSuccess: () => (banner.showSuccess(`Assignments updated for ${user.full_name}.`), onClose()),
                onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save the assignments."),
              }
            )
          }
        >
          Save
        </Button>
      </SheetFooter>
    </div>
  );
}
