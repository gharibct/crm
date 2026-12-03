"use client";

import * as React from "react";
import { Check, Minus, Plus } from "lucide-react";

import { FormDrawer, useDrawerSave, useRequired } from "@/components/forms/form-drawer";
import { Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { StatusBadge } from "@/components/forms/status-badge";
import { ListDetail } from "@/components/shared/list-detail";
import { Card, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { type PermissionGroup, type RoleDetail, usePermissionCatalog, useRoleDetail, useSaveRole } from "@/lib/api/roles";
import { useRoles } from "@/lib/api/users";
import { cn } from "@/lib/utils";
import { useCan, useSession } from "@/stores/session";

import { EditAction, Facts, NotPermitted } from "./access-shared";

/** Role Management (docs/user-access-data-visibility.md, section 3): roles are configuration and decide functional
 *  access only (menu entries, screens, actions). Which records a user sees comes from the reporting hierarchy,
 *  Data Visibility Profiles and Corporate Teams. List + detail; add / edit in the right drawer. Designed by dev
 *  (docs/UI_REDESIGN.md). */
export function RolesView() {
  const canManage = useCan("admin.roles");
  const roles = useRoles();
  const catalog = usePermissionCatalog();
  const [selected, setSelected] = React.useState<string>("");
  const [editing, setEditing] = React.useState<RoleDetail | "new" | null>(null);
  const roleId = selected || roles.data?.[0]?.id || "";
  const detail = useRoleDetail(canManage ? roleId : null);

  if (!canManage) return <NotPermitted what="roles" />;
  if (roles.isPending || catalog.isPending) return <ScreenState><LoadingState /></ScreenState>;
  if (roles.isError) return <ScreenState><QueryErrorState error={roles.error} onRetry={() => roles.refetch()} /></ScreenState>;
  if (catalog.isError) return <ScreenState><QueryErrorState error={catalog.error} onRetry={() => catalog.refetch()} /></ScreenState>;

  return (
    <PageShell
      crumbs={[{ label: "Administration" }, { label: "Role Management" }]}
      title="Role Management"
      subtitle="What each role may do: menu entries, screens and actions. Which records a user sees is set by the reporting hierarchy, Data Visibility Profiles and Corporate Teams."
      actions={<Button onClick={() => setEditing("new")}><Plus className="size-4" /> New role</Button>}
    >
      <ListDetail
        label="Roles"
        items={roles.data.map((r) => ({ id: r.id, label: r.name, meta: r.is_active ? r.code : `${r.code} · Inactive` }))}
        selectedId={roleId}
        onSelect={setSelected}
      >
        {detail.isPending ? (
          <LoadingState />
        ) : detail.isError ? (
          <QueryErrorState error={detail.error} onRetry={() => detail.refetch()} />
        ) : (
          <RoleCard role={detail.data} catalog={catalog.data} onEdit={() => setEditing(detail.data)} />
        )}
      </ListDetail>
      {editing ? (
        <RoleDrawer role={editing === "new" ? null : editing} catalog={catalog.data} onClose={() => setEditing(null)} onCreated={setSelected} />
      ) : null}
    </PageShell>
  );
}

function RoleCard({ role, catalog, onEdit }: { role: RoleDetail; catalog: PermissionGroup[]; onEdit: () => void }) {
  const granted = new Set(role.permissions);
  return (
    <div className="flex flex-col gap-4">
      <Card title={role.name} subtitle={role.description ?? undefined} actions={<EditAction label={role.name} onClick={onEdit} />}>
        <Facts
          rows={[
            ["Code", role.code],
            ["Status", <StatusBadge key="s" value={role.is_active ? "Active" : "Inactive"} />],
            ["Users", String(role.user_count)],
            ["Permissions", `${role.permissions.length} granted`],
          ]}
        />
      </Card>
      <Card title="Permissions" subtitle="Grouped by screen. A screen's View permission also shows its menu entry." bodyClassName="p-0">
        <ul className="divide-y divide-line-soft">
          {catalog.map((g) => (
            <li key={g.key} className="grid gap-2 px-5 py-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
              <span className="text-sm font-semibold text-ink">{g.label}</span>
              <span className="flex flex-wrap gap-x-4 gap-y-1.5">
                {g.permissions.map((p) => {
                  const on = granted.has(p.code);
                  return (
                    <span key={p.code} className={cn("inline-flex items-center gap-1 text-sm", on ? "text-ink" : "text-ink-muted")}>
                      {on ? <Check className="size-3.5 text-success" aria-label="Granted" /> : <Minus className="size-3.5" aria-label="Not granted" />}
                      {p.label}
                    </span>
                  );
                })}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function RoleDrawer({
  role,
  catalog,
  onClose,
  onCreated,
}: {
  role: RoleDetail | null;
  catalog: PermissionGroup[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const save = useSaveRole();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const mine = useSession((s) => s.user?.role.id) === role?.id;
  const [d, setD] = React.useState({
    code: role?.code ?? "",
    name: role?.name ?? "",
    description: role?.description ?? "",
    is_active: role?.is_active ?? true,
    permissions: new Set(role?.permissions ?? []),
  });
  const toggle = (code: string, on: boolean) => {
    const next = new Set(d.permissions);
    if (on) next.add(code);
    else next.delete(code);
    setD({ ...d, permissions: next });
  };
  const toggleGroup = (g: PermissionGroup, on: boolean) => {
    const next = new Set(d.permissions);
    for (const p of g.permissions) {
      if (on) next.add(p.code);
      else next.delete(p.code);
    }
    setD({ ...d, permissions: next });
  };
  const submit = () => {
    if (!check({ "role-code": role || d.code.trim() ? undefined : "Enter a code.", "role-name": d.name.trim() ? undefined : "Enter a name." })) return;
    const body = {
      ...(role ? {} : { code: d.code.trim() }),
      name: d.name.trim(),
      description: d.description.trim() || null,
      is_active: d.is_active,
      permissions: [...d.permissions],
    };
    const done = callbacks(onClose, role ? "Role saved." : "Role created.");
    save.mutate({ id: role?.id, body }, { ...done, onSuccess: (saved) => { onCreated(saved.id); done.onSuccess(); } });
  };
  return (
    <FormDrawer
      title={role ? `Edit ${role.name}` : "New role"}
      description="Permissions decide what the role may do. Changes apply at the users' next page load; the server checks every request."
      onClose={onClose}
      pending={save.isPending}
      onSubmit={submit}
    >
      <Section title="Role">
        <Field label="Code" htmlFor="role-code" required={!role} hint={role ? "A stable key: it can't change." : "Letters, digits and underscores."} error={errors["role-code"]}>
          <Input id="role-code" className="h-11" value={d.code} disabled={!!role} onChange={(e) => setD({ ...d, code: e.target.value })} />
        </Field>
        <Field label="Name" htmlFor="role-name" required error={errors["role-name"]}>
          <Input id="role-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        <Field label="Description" htmlFor="role-desc" className="col-span-2">
          <Input id="role-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
        <Field label="Status" hint={mine ? "Your own role stays active." : undefined}>
          <label className="flex h-11 items-center gap-2 text-sm">
            <Checkbox checked={d.is_active} disabled={mine} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active
          </label>
        </Field>
      </Section>
      <Section title="Permissions">
        <div className="col-span-2 flex flex-col divide-y divide-line-soft rounded-lg border border-field-border">
          {catalog.map((g) => {
            const all = g.permissions.every((p) => d.permissions.has(p.code));
            return (
              <fieldset key={g.key} className="px-3 py-2.5">
                <legend className="sr-only">{g.label}</legend>
                <label className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Checkbox checked={all} onCheckedChange={(v) => toggleGroup(g, v === true)} aria-label={`All of ${g.label}`} />
                  {g.label}
                </label>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 pl-6">
                  {g.permissions.map((p) => {
                    // Whoever manages roles keeps Role Management on their own role (the server refuses otherwise).
                    const locked = mine && p.code === "admin.roles";
                    return (
                      <label key={p.code} className="flex items-center gap-1.5 text-sm text-ink-body">
                        <Checkbox checked={d.permissions.has(p.code)} disabled={locked} onCheckedChange={(v) => toggle(p.code, v === true)} />
                        {p.label}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </div>
      </Section>
    </FormDrawer>
  );
}
