"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { FormDrawer, useDrawerSave, useRequired } from "@/components/forms/form-drawer";
import { Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { ListDetail } from "@/components/shared/list-detail";
import { Card, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  type CorporateTeam,
  type TeamMember,
  type VisibilityProfile,
  useCorporateTeams,
  useSaveCorporateTeam,
  useVisibilityProfiles,
} from "@/lib/api/access";
import { useUsersByIds } from "@/lib/api/users";
import { useCan } from "@/stores/session";

import { Chip, EditAction, Facts, NotPermitted } from "./access-shared";

const NEW_MEMBER = "";

/** Corporate Teams (docs/user-access-data-visibility.md, section 6): they exist only to give Corporate Users data
 *  visibility through a Data Visibility Profile. No hierarchy, head, targets or ownership; a user may be in several
 *  teams and gets their combined, read-only visibility. Designed by dev (docs/UI_REDESIGN.md). */
export function CorporateTeamsView() {
  const canManage = useCan("admin.corporate_teams");
  const teams = useCorporateTeams();
  const profiles = useVisibilityProfiles(canManage);
  const [selected, setSelected] = React.useState("");
  const [editing, setEditing] = React.useState<CorporateTeam | "new" | null>(null);

  if (!canManage) return <NotPermitted what="corporate teams" />;
  if (teams.isPending || profiles.isPending) return <ScreenState><LoadingState /></ScreenState>;
  if (teams.isError) return <ScreenState><QueryErrorState error={teams.error} onRetry={() => teams.refetch()} /></ScreenState>;
  if (profiles.isError) return <ScreenState><QueryErrorState error={profiles.error} onRetry={() => profiles.refetch()} /></ScreenState>;
  const current = teams.data.find((t) => t.id === selected) ?? teams.data[0];

  return (
    <PageShell
      crumbs={[{ label: "Administration" }, { label: "Corporate Teams" }]}
      title="Corporate Teams"
      subtitle="Give Corporate Users read-only visibility of sales data through the team's Data Visibility Profile."
      actions={<Button onClick={() => setEditing("new")}><Plus className="size-4" /> New team</Button>}
    >
      {!current ? (
        <EmptyState>No Corporate Teams yet. A Corporate User without a team sees no sales data.</EmptyState>
      ) : (
        <ListDetail
          label="Corporate teams"
          items={teams.data.map((t) => ({ id: t.id, label: t.name, meta: t.is_active ? t.visibility_profile_name || "No profile" : "Inactive", count: t.members.length }))}
          selectedId={current.id}
          onSelect={setSelected}
        >
          <TeamDetail team={current} onEdit={() => setEditing(current)} />
        </ListDetail>
      )}
      {editing ? <TeamDrawer team={editing === "new" ? null : editing} profiles={profiles.data} onClose={() => setEditing(null)} /> : null}
    </PageShell>
  );
}

function TeamDetail({ team: t, onEdit }: { team: CorporateTeam; onEdit: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <Card title={t.name} subtitle={t.description ?? undefined} actions={<EditAction label={t.name} onClick={onEdit} />}>
        <Facts
          rows={[
            ["Team code", t.code],
            ["Data visibility profile", t.visibility_profile_name || "None (grants nothing)"],
            ["Status", <StatusBadge key="s" value={t.is_active ? "Active" : "Inactive"} />],
          ]}
        />
      </Card>
      <Card title="Team members" subtitle="Corporate Users only. Each member gets the profile's visibility, combined with their other teams.">
        {t.members.length === 0 ? (
          <EmptyState>No members yet.</EmptyState>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {t.members.map((m) => <Chip key={m.user_id} muted={!m.is_active}>{m.is_active ? m.full_name : `${m.full_name} (inactive)`}</Chip>)}
          </div>
        )}
      </Card>
    </div>
  );
}

function TeamDrawer({ team, profiles, onClose }: { team: CorporateTeam | null; profiles: VisibilityProfile[]; onClose: () => void }) {
  const save = useSaveCorporateTeam();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const [d, setD] = React.useState({
    code: team?.code ?? "",
    name: team?.name ?? "",
    description: team?.description ?? "",
    visibility_profile_id: team?.visibility_profile_id ?? "",
    is_active: team?.is_active ?? true,
  });
  const [members, setMembers] = React.useState<TeamMember[]>(team?.members ?? []);
  const [adding, setAdding] = React.useState<string | null>(null);
  // Hierarchy visibility does not apply to teams; the server refuses such a profile (HIERARCHY_PROFILE).
  const choices = profiles.filter((p) => !p.hierarchy_visibility && (p.is_active || p.id === team?.visibility_profile_id));
  const add = (id: string | null, name?: string) => {
    setAdding(null);
    if (!id || members.some((m) => m.user_id === id)) return;
    setMembers([...members, { user_id: id, full_name: name ?? NEW_MEMBER, is_active: true }]);
  };
  const submit = () => {
    if (!check({ "ct-code": d.code.trim() ? undefined : "Enter a code.", "ct-name": d.name.trim() ? undefined : "Enter a name." })) return;
    save.mutate(
      {
        id: team?.id,
        body: {
          code: d.code.trim(), name: d.name.trim(), description: d.description.trim() || null,
          visibility_profile_id: d.visibility_profile_id || null, is_active: d.is_active, member_ids: members.map((m) => m.user_id),
        },
      },
      callbacks(onClose, team ? "Corporate Team saved." : "Corporate Team created."),
    );
  };
  return (
    <FormDrawer
      title={team ? `Edit ${team.name}` : "New corporate team"}
      description="Membership and profile changes apply immediately. Every change is audited."
      onClose={onClose}
      pending={save.isPending}
      onSubmit={submit}
    >
      <Section title="Team">
        <Field label="Team code" htmlFor="ct-code" required error={errors["ct-code"]}>
          <Input id="ct-code" className="h-11" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} />
        </Field>
        <Field label="Team name" htmlFor="ct-name" required error={errors["ct-name"]}>
          <Input id="ct-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        <Field label="Data visibility profile" htmlFor="ct-profile">
          <NativeSelect id="ct-profile" value={d.visibility_profile_id} onChange={(e) => setD({ ...d, visibility_profile_id: e.target.value })}>
            <option value="">None</option>
            {choices.map((p) => <option key={p.id} value={p.id}>{`${p.code} · ${p.name}`}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Status">
          <label className="flex h-11 items-center gap-2 text-sm">
            <Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active
          </label>
        </Field>
        <Field label="Description" htmlFor="ct-desc" className="col-span-2">
          <Input id="ct-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
      </Section>
      <Section title="Team members" note="Only Corporate Users can join; set a user's type in User Management.">
        <Field label="Add a member" className="col-span-2">
          <ResourcePicker value={adding} onChange={(id) => add(id)} userType="CORPORATE" placeholder="Search Corporate Users…" />
        </Field>
        <div className="col-span-2 flex flex-wrap gap-1.5">
          {members.length === 0 ? <p className="text-sm text-ink-muted">No members.</p> : null}
          {members.map((m) => (
            <span key={m.user_id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft py-1 pr-1 pl-2.5 text-xs font-medium text-brand">
              <MemberName member={m} />
              <button
                type="button"
                aria-label={`Remove ${m.full_name}`}
                className="grid size-5 place-items-center rounded-full hover:bg-brand-wash"
                onClick={() => setMembers(members.filter((x) => x.user_id !== m.user_id))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      </Section>
    </FormDrawer>
  );
}

/** A member picked in this drawer only has an id until saved: resolve their name for display. */
function MemberName({ member }: { member: TeamMember }) {
  const unresolved = member.full_name === NEW_MEMBER;
  const users = useUsersByIds(unresolved ? [member.user_id] : []);
  return <>{unresolved ? (users.data?.[0]?.full_name ?? "…") : member.full_name}</>;
}
