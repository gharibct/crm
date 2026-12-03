"use client";

import * as React from "react";
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Crown,
  Eye,
  Info,
  Network,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { FormDrawer, useDrawerSave, useRequired } from "@/components/forms/form-drawer";
import { Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { initialsOf, plural } from "@/components/shared/glass-kit";
import { ListDetail } from "@/components/shared/list-detail";
import { Card, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  type HierarchyNode,
  type SalesOrganization,
  type SalesOrganizationDetail,
  useOrgMember,
  useSalesOrganization,
  useSalesOrganizations,
  useSaveSalesOrganization,
  useVisibilityProfiles,
} from "@/lib/api/access";
import { ApiError } from "@/lib/api/client";
import { usePageBanner } from "@/stores/page-banner";
import { cn } from "@/lib/utils";
import { useCan } from "@/stores/session";

import { Chip, EditAction, Facts, NotPermitted } from "./access-shared";

/** Sales Organization (docs/user-access-data-visibility.md, section 4): independent sales boundaries, each with one
 *  Sales Head and its own reporting hierarchy of any depth. This screen sets the organization and its head and edits
 *  the hierarchy in place: add unclassified users or Sales Users of other organizations, change a member's reporting
 *  manager and Data Visibility Profile, remove a member (they become unclassified). User Management edits the same
 *  fields. Designed by dev (docs/UI_REDESIGN.md). */
export function SalesOrganizationsView() {
  const canManage = useCan("admin.sales_org");
  const orgs = useSalesOrganizations(canManage);
  const [selected, setSelected] = React.useState("");
  const [editing, setEditing] = React.useState<SalesOrganization | "new" | null>(null);
  const orgId = selected || orgs.data?.[0]?.id || "";
  const detail = useSalesOrganization(orgId || null);

  if (!canManage) return <NotPermitted what="sales organizations" />;
  if (orgs.isPending) return <ScreenState><LoadingState /></ScreenState>;
  if (orgs.isError) return <ScreenState><QueryErrorState error={orgs.error} onRetry={() => orgs.refetch()} /></ScreenState>;

  return (
    <PageShell
      crumbs={[{ label: "Administration" }, { label: "Sales Organization" }]}
      title="Sales Organization"
      subtitle="Each organization has one Sales Head and its own reporting hierarchy. Users see their own and their reportees' records."
      actions={<Button onClick={() => setEditing("new")}><Plus className="size-4" /> New organization</Button>}
    >
      {orgs.data.length === 0 ? (
        <EmptyState>No sales organization yet. Create one, pick its Sales Head, then place Sales Users in it from User Management.</EmptyState>
      ) : (
        <ListDetail
          label="Sales organizations"
          items={orgs.data.map((o) => ({ id: o.id, label: o.name, meta: o.is_active ? o.head_name || "No Sales Head" : "Inactive", count: o.member_count }))}
          selectedId={orgId}
          onSelect={setSelected}
        >
          {detail.isPending ? (
            <LoadingState />
          ) : detail.isError ? (
            <QueryErrorState error={detail.error} onRetry={() => detail.refetch()} />
          ) : (
            <OrgDetail key={detail.data.id} org={detail.data} onEdit={() => setEditing(detail.data)} />
          )}
        </ListDetail>
      )}
      {editing ? <OrgDrawer org={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </PageShell>
  );
}

function OrgDetail({ org, onEdit }: { org: SalesOrganizationDetail; onEdit: () => void }) {
  const children = React.useMemo(() => {
    const map = new Map<string | null, HierarchyNode[]>();
    const ids = new Set(org.members.map((m) => m.user_id));
    for (const m of org.members) {
      // Anyone whose manager is outside the list (should not happen) is shown at the top level.
      const parent = m.reports_to_id && ids.has(m.reports_to_id) ? m.reports_to_id : null;
      map.set(parent, [...(map.get(parent) ?? []), m]);
    }
    for (const list of map.values()) list.sort((a, b) => a.full_name.localeCompare(b.full_name));
    return map;
  }, [org.members]);
  // Whole-team size under each manager and the tree depth, for the row badges and the summary strip.
  const { teamSize, levels } = React.useMemo(() => {
    const size = new Map<string, number>();
    let deepest = 0;
    const walk = (id: string, depth: number): number => {
      deepest = Math.max(deepest, depth);
      const total = (children.get(id) ?? []).reduce((n, k) => n + 1 + walk(k.user_id, depth + 1), 0);
      size.set(id, total);
      return total;
    };
    for (const r of children.get(null) ?? []) walk(r.user_id, 1);
    return { teamSize: size, levels: deepest };
  }, [children]);
  const roots = children.get(null) ?? [];
  const head = roots.find((m) => m.user_id === org.head_user_id);
  const ordered = head ? [head, ...roots.filter((m) => m !== head)] : roots;
  const managers = [...children.keys()].filter((k): k is string => k !== null);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set());
  const [drawer, setDrawer] = React.useState<MemberDrawerMode | null>(null);
  const [removing, setRemoving] = React.useState<HierarchyNode | null>(null);
  const actions: MemberActions = {
    headId: org.head_user_id,
    orgActive: org.is_active,
    childrenOf: children,
    teamSize,
    collapsed,
    onToggle: (id) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    onAddReportee: (node) => setDrawer({ under: node }),
    onEdit: (node) => setDrawer({ edit: node }),
    onRemove: setRemoving,
  };
  return (
    <div className="flex flex-col gap-4">
      <Card
        title={
          <span className="flex flex-wrap items-center gap-2">
            Reporting hierarchy
            {/* Kept visible outside the popup: it explains why adding users is disabled. */}
            {!org.is_active ? <StatusBadge value="Inactive" /> : null}
          </span>
        }
        subtitle="Add users, change who they report to and their data visibility, or remove them from the hierarchy."
        actions={
          <span className="flex flex-wrap items-center justify-end gap-2">
            <OrgInfoPopover org={org} onEdit={onEdit} />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDrawer({ under: null })}
              disabled={!org.is_active}
              title={org.is_active ? undefined : "Activate the organization to add users."}
            >
              <Plus className="size-3.5" /> Add user
            </Button>
          </span>
        }
      >
        {ordered.length === 0 ? (
          <EmptyState>No Sales Users in this organization yet. Set its Sales Head, then add users under them.</EmptyState>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Stat icon={<Users className="size-3.5" />} label={plural(org.members.length, "person", "people")} />
              <Stat icon={<Network className="size-3.5" />} label={plural(levels, "level")} />
              <Stat icon={<UserPlus className="size-3.5" />} label={plural(managers.length, "manager")} />
              {managers.length ? (
                <span className="ml-auto flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setCollapsed(new Set())}>
                    <ChevronsUpDown className="size-3.5" /> Expand all
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setCollapsed(new Set(managers))}>
                    <ChevronsDownUp className="size-3.5" /> Collapse all
                  </Button>
                </span>
              ) : null}
            </div>
            <ul role="tree" aria-label={`${org.name} reporting hierarchy`} className="flex flex-col gap-2">
              {ordered.map((m) => (
                <TreeNode key={m.user_id} node={m} actions={actions} />
              ))}
            </ul>
          </div>
        )}
      </Card>
      {drawer ? <MemberDrawer org={org} mode={drawer} onClose={() => setDrawer(null)} /> : null}
      <RemoveMemberDialog orgId={org.id} member={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

/** The organization's details (code, Sales Head, size, status) and its Edit action, in a popup from the
 *  hierarchy card so the tree gets the whole detail area. */
function OrgInfoPopover({ org, onEdit }: { org: SalesOrganizationDetail; onEdit: () => void }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="sm" aria-label={`${org.name} details`}>
          <Info className="size-3.5" /> Organization details
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,380px)] p-0">
        <div className="flex items-start justify-between gap-3 border-b border-line-soft px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-md font-semibold text-ink">{org.name}</h3>
            {org.description ? <p className="text-xs text-ink-muted">{org.description}</p> : null}
          </div>
          <EditAction
            label={org.name}
            onClick={() => {
              setOpen(false);
              onEdit();
            }}
          />
        </div>
        <div className="p-4">
          <Facts
            rows={[
              ["Code", org.code],
              ["Sales Head", org.head_name || "Not set"],
              ["Sales Users", String(org.member_count)],
              ["Status", <StatusBadge key="s" value={org.is_active ? "Active" : "Inactive"} />],
            ]}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Stat({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-surface-subtle px-2.5 py-1 font-medium text-ink-body">
      <span className="text-highlight">{icon}</span>
      {label}
    </span>
  );
}

/** Edit a member, or add a user under a manager (null: the manager is picked in the drawer). */
type MemberDrawerMode = { edit: HierarchyNode } | { under: HierarchyNode | null };

type MemberActions = {
  headId: string | null;
  orgActive: boolean;
  childrenOf: Map<string | null, HierarchyNode[]>;
  teamSize: Map<string, number>;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onAddReportee: (node: HierarchyNode) => void;
  onEdit: (node: HierarchyNode) => void;
  onRemove: (node: HierarchyNode) => void;
};

/** One person in the org tree: a card row (expand toggle, initials avatar, name, title, chips, actions) with the
 *  reportees nested below, joined by connector lines that drop from the manager's avatar. The connector offsets
 *  (avatar centre 62px from the row edge: border + p-2 + toggle + gap + half avatar; row centre 38px below the item top) follow the row's fixed padding and
 *  sizes (p-2, toggle size-6, gap-2, avatar size-11, pt-2 between items): change them together. */
function TreeNode({ node, actions, nested = false }: { node: HierarchyNode; actions: MemberActions; nested?: boolean }) {
  const { headId, orgActive, childrenOf, teamSize, collapsed, onToggle, onAddReportee, onEdit, onRemove } = actions;
  const kids = childrenOf.get(node.user_id) ?? [];
  const isHead = node.user_id === headId;
  const open = kids.length > 0 && !collapsed.has(node.user_id);
  const team = teamSize.get(node.user_id) ?? 0;
  // Same rules the server applies to a new reportee's manager.
  const addBlocked = !orgActive
    ? "Activate the organization to add users."
    : !node.is_active
      ? "An inactive user can't take new reportees."
      : undefined;
  // Removal would leave a gap in the hierarchy; the server refuses it too.
  const removeBlocked = isHead
    ? "The Sales Head can't be removed: assign another Sales Head first."
    : kids.length
      ? "Move this user's reportees to another manager first."
      : undefined;
  return (
    <li
      role="treeitem"
      aria-expanded={kids.length ? open : undefined}
      aria-selected={false}
      className={cn(
        nested &&
          "relative pl-6 pt-2 before:absolute before:left-0 before:top-0 before:h-full before:w-px before:bg-brand-border last:before:h-[38px] after:absolute after:left-0 after:top-[38px] after:h-px after:w-6 after:bg-brand-border",
      )}
    >
      <div
        className={cn(
          "group flex flex-wrap items-center gap-2 rounded-card border p-2 pr-3 transition-colors",
          isHead
            ? "border-brand-border bg-tint shadow-card"
            : node.is_active
              ? "border-line bg-surface hover:border-brand-border hover:bg-brand-wash"
              : "border-line bg-surface-subtle",
        )}
      >
        {kids.length ? (
          <button
            type="button"
            onClick={() => onToggle(node.user_id)}
            className="grid size-6 flex-none place-items-center rounded-control text-ink-muted hover:bg-brand-soft hover:text-brand"
            aria-label={`${open ? "Collapse" : "Expand"} ${node.full_name}'s team`}
          >
            <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
          </button>
        ) : (
          <span className="size-6 flex-none" aria-hidden />
        )}
        <span
          aria-hidden
          className={cn(
            "relative grid size-11 flex-none place-items-center rounded-full text-sm font-semibold",
            isHead ? "bg-brand text-surface" : node.is_active ? "bg-brand-soft text-brand" : "bg-line-soft text-ink-muted",
          )}
        >
          {initialsOf(node.full_name)}
          {isHead ? (
            <Crown className="absolute -right-1 -top-1 size-[18px] rounded-full bg-surface p-0.5 text-highlight shadow-pop" />
          ) : null}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={node.is_active ? "truncate text-sm font-semibold text-ink" : "truncate text-sm text-ink-muted line-through"}>
              {node.full_name}
            </span>
            {isHead ? <Chip>Sales Head</Chip> : null}
            {!node.is_active ? <StatusBadge value="Inactive" /> : null}
          </div>
          {/* Job title only; a user without one shows nothing (no fallback to the role name). */}
          <div className="mt-0.5 min-h-4 truncate text-xs text-ink-muted">{node.job_title}</div>
        </div>
        {node.visibility_profile_name ? (
          <span
            className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface-subtle px-2.5 py-1 text-xs text-ink-body"
            title="Data Visibility Profile"
          >
            <Eye className="size-3.5 text-highlight" /> {node.visibility_profile_name}
          </span>
        ) : null}
        {kids.length ? (
          <span
            className="inline-flex items-center gap-1 rounded-pill bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand"
            title={`${plural(kids.length, "direct report")}; ${team} in the whole team`}
          >
            <Users className="size-3.5" /> {kids.length}
            {team > kids.length ? <span className="font-normal text-ink-muted">/ {team}</span> : null}
          </span>
        ) : null}
        <span className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onAddReportee(node)}
            disabled={!!addBlocked}
            title={addBlocked ?? `Add a user reporting to ${node.full_name}`}
            aria-label={`Add reportee to ${node.full_name}`}
          >
            <UserPlus className="size-3.5" /> Add reportee
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onEdit(node)} aria-label={`Edit ${node.full_name}`} title="Edit">
            <Pencil className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onRemove(node)}
            disabled={!!removeBlocked}
            title={removeBlocked ?? `Remove ${node.full_name} from the hierarchy`}
            aria-label={`Remove ${node.full_name}`}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </span>
      </div>
      {open ? (
        <ul role="group" className="ml-[62px]">
          {kids.map((k) => (
            <TreeNode key={k.user_id} node={k} actions={actions} nested />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function OrgDrawer({ org, onClose }: { org: SalesOrganization | null; onClose: () => void }) {
  const save = useSaveSalesOrganization();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const [d, setD] = React.useState({
    code: org?.code ?? "",
    name: org?.name ?? "",
    description: org?.description ?? "",
    head_user_id: org?.head_user_id ?? null,
    is_active: org?.is_active ?? true,
  });
  const submit = () => {
    if (!check({ "org-code": d.code.trim() ? undefined : "Enter a code.", "org-name": d.name.trim() ? undefined : "Enter a name." })) return;
    save.mutate(
      { id: org?.id, body: { ...d, code: d.code.trim(), name: d.name.trim(), description: d.description.trim() || null } },
      callbacks(onClose, org ? "Sales Organization saved." : "Sales Organization created."),
    );
  };
  return (
    <FormDrawer
      title={org ? `Edit ${org.name}` : "New sales organization"}
      description="Changing the Sales Head makes the previous head report to the new one. Every change is audited."
      onClose={onClose}
      pending={save.isPending}
      onSubmit={submit}
    >
      <Section title="Organization">
        <Field label="Code" htmlFor="org-code" required error={errors["org-code"]}>
          <Input id="org-code" className="h-11" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} />
        </Field>
        <Field label="Name" htmlFor="org-name" required error={errors["org-name"]}>
          <Input id="org-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        <Field label="Sales Head" hint="The top of the hierarchy; they become a Sales User of this organization with no reporting manager." className="col-span-2">
          <ResourcePicker value={d.head_user_id} onChange={(id) => setD({ ...d, head_user_id: id })} initialLabel={org?.head_name || undefined} />
        </Field>
        <Field label="Description" htmlFor="org-desc" className="col-span-2">
          <Input id="org-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
        <Field label="Status" hint="An inactive organization gives its users only their own records.">
          <label className="flex h-11 items-center gap-2 text-sm">
            <Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active
          </label>
        </Field>
      </Section>
    </FormDrawer>
  );
}

/** Add a user to the hierarchy or change a member's reporting manager and Data Visibility Profile. "Add reportee"
 *  on a row opens the add form with that person already set as the reporting manager (still changeable). */
function MemberDrawer({
  org,
  mode,
  onClose,
}: {
  org: SalesOrganizationDetail;
  mode: MemberDrawerMode;
  onClose: () => void;
}) {
  const { add, update } = useOrgMember(org.id);
  const profiles = useVisibilityProfiles();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const member = "edit" in mode ? mode.edit : null;
  const under = "under" in mode ? mode.under : null;
  const isHead = !!member && member.user_id === org.head_user_id;
  const initialManagerId = member ? member.reports_to_id : (under?.user_id ?? null);
  const managerName = org.members.find((m) => m.user_id === initialManagerId)?.full_name;
  const [d, setD] = React.useState({
    user_id: null as string | null,
    reports_to_id: initialManagerId,
    visibility_profile_id: member?.visibility_profile_id ?? "",
  });

  const submit = () => {
    const ok = check({
      "member-user": member || d.user_id ? undefined : "Select the user to add.",
      "member-manager": isHead || d.reports_to_id ? undefined : "Select who they report to.",
    });
    if (!ok) return;
    const body = { reports_to_id: isHead ? null : d.reports_to_id, visibility_profile_id: d.visibility_profile_id || null };
    if (member) {
      update.mutate({ userId: member.user_id, body }, callbacks(onClose, `${member.full_name} updated.`));
    } else if (d.user_id) {
      add.mutate({ user_id: d.user_id, ...body }, callbacks(onClose, `User added to ${org.name}.`));
    }
  };

  return (
    <FormDrawer
      title={member ? `Edit ${member.full_name}` : under ? `Add reportee to ${under.full_name}` : `Add user to ${org.name}`}
      description="The user becomes a Sales User of this organization. Data visibility changes at once; every change is audited."
      onClose={onClose}
      pending={add.isPending || update.isPending}
      onSubmit={submit}
    >
      <Section title="Hierarchy">
        {member ? null : (
          <Field
            label="User"
            htmlFor="member-user"
            required
            error={errors["member-user"]}
            hint="Users not yet classified, or Sales Users of another organization. Corporate Users are changed in User Management."
            className="col-span-2"
          >
            <ResourcePicker
              id="member-user"
              value={d.user_id}
              onChange={(id) => setD({ ...d, user_id: id })}
              hierarchyCandidateFor={org.id}
            />
          </Field>
        )}
        <Field
          label="Reports to"
          htmlFor="member-manager"
          required={!isHead}
          error={errors["member-manager"]}
          hint={isHead ? "The Sales Head has no reporting manager." : "A Sales User of this organization."}
          className="col-span-2"
        >
          <ResourcePicker
            id="member-manager"
            value={isHead ? null : d.reports_to_id}
            onChange={(id) => setD({ ...d, reports_to_id: id })}
            salesOrgId={org.id}
            initialLabel={managerName}
            disabled={isHead}
            placeholder={isHead ? "None" : undefined}
          />
        </Field>
        <Field
          label="Data visibility profile"
          htmlFor="member-profile"
          hint="Optional read-only visibility beyond the user's own hierarchy."
          className="col-span-2"
        >
          <NativeSelect
            id="member-profile"
            value={d.visibility_profile_id}
            onChange={(e) => setD({ ...d, visibility_profile_id: e.target.value })}
          >
            <option value="">None</option>
            {(profiles.data ?? []).filter((p) => p.is_active || p.id === d.visibility_profile_id).map((p) => (
              <option key={p.id} value={p.id}>{`${p.code} · ${p.name}`}</option>
            ))}
          </NativeSelect>
        </Field>
      </Section>
    </FormDrawer>
  );
}

function RemoveMemberDialog({ orgId, member, onClose }: { orgId: string; member: HierarchyNode | null; onClose: () => void }) {
  const { remove } = useOrgMember(orgId);
  const banner = usePageBanner();
  return (
    <ConfirmationDialog
      open={!!member}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Remove from hierarchy"
      message={
        member ? (
          <>
            Remove <strong>{member.full_name}</strong> from this organization? They become not classified and see only
            their own records until they are placed again. Their Data Visibility Profile is cleared.
          </>
        ) : null
      }
      confirmLabel="Remove"
      confirmVariant="destructive"
      confirmDisabled={remove.isPending}
      onConfirm={() => {
        if (!member) return;
        remove.mutate(member.user_id, {
          onSuccess: () => {
            banner.showSuccess(`${member.full_name} removed from the hierarchy.`);
            onClose();
          },
          onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not remove the user."),
        });
      }}
    />
  );
}
