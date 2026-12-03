"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { FormDrawer, useDrawerSave, useRequired } from "@/components/forms/form-drawer";
import { Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { StatusBadge } from "@/components/forms/status-badge";
import { ListDetail } from "@/components/shared/list-detail";
import { Card, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  VISIBILITY_CLASSIFICATIONS,
  type VisibilityProfile,
  useSaveVisibilityProfile,
  useVisibilityProfiles,
} from "@/lib/api/access";
import { type SalesStructure, useSalesStructure } from "@/lib/api/sales-structure";
import { useCan } from "@/stores/session";

import { Chip, EditAction, Facts, NotPermitted } from "./access-shared";

/** Data Visibility Profiles (docs/user-access-data-visibility.md, section 7): one mechanism for Sales Users and
 *  Corporate Teams. Additional visibility is read-only and lists Service Offerings / Products from What We Sell
 *  (Sales Structure classifications), all values of one of them (values added later included), or all sales data.
 *  Designed by dev (docs/UI_REDESIGN.md). */
export function VisibilityProfilesView() {
  const canManage = useCan("admin.visibility_profiles");
  const profiles = useVisibilityProfiles(canManage);
  const structure = useSalesStructure();
  const [selected, setSelected] = React.useState("");
  const [editing, setEditing] = React.useState<VisibilityProfile | "new" | null>(null);

  if (!canManage) return <NotPermitted what="data visibility profiles" />;
  if (profiles.isPending || structure.isPending) return <ScreenState><LoadingState /></ScreenState>;
  if (profiles.isError) return <ScreenState><QueryErrorState error={profiles.error} onRetry={() => profiles.refetch()} /></ScreenState>;
  if (structure.isError) return <ScreenState><QueryErrorState error={structure.error} onRetry={() => structure.refetch()} /></ScreenState>;
  const current = profiles.data.find((p) => p.id === selected) ?? profiles.data[0];

  return (
    <PageShell
      crumbs={[{ label: "Administration" }, { label: "Data Visibility Profiles" }]}
      title="Data Visibility Profiles"
      subtitle="Extra, read-only visibility for Sales Users (it also reaches every manager above them) and Corporate Teams."
      actions={<Button onClick={() => setEditing("new")}><Plus className="size-4" /> New profile</Button>}
    >
      {!current ? (
        <EmptyState>No profiles yet. Create one, then assign it to a Sales User or a Corporate Team.</EmptyState>
      ) : (
        <ListDetail
          label="Data visibility profiles"
          items={profiles.data.map((p) => ({ id: p.id, label: p.name, meta: p.is_active ? p.code : `${p.code} · Inactive` }))}
          selectedId={current.id}
          onSelect={setSelected}
        >
          <ProfileDetail profile={current} structure={structure.data} onEdit={() => setEditing(current)} />
        </ListDetail>
      )}
      {editing ? <ProfileDrawer profile={editing === "new" ? null : editing} structure={structure.data} onClose={() => setEditing(null)} /> : null}
    </PageShell>
  );
}

function grantSummary(p: VisibilityProfile, classNames: Map<string, string>): string {
  if (p.all_data) return "All sales data";
  const parts = p.all_value_classifications.map((c) => `All ${(classNames.get(c) ?? c).toLowerCase()}`);
  const singles = p.values.filter((v) => !p.all_value_classifications.includes(v.classification_code)).length;
  if (singles) parts.push(`${singles} value${singles === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" · ") : "None";
}

function ProfileDetail({ profile: p, structure, onEdit }: { profile: VisibilityProfile; structure: SalesStructure; onEdit: () => void }) {
  const classNames = new Map(structure.classifications.map((c) => [c.code, c.name]));
  const byClass = new Map<string, string[]>();
  for (const code of p.all_value_classifications) byClass.set(classNames.get(code) ?? code, [`All ${(classNames.get(code) ?? code).toLowerCase()}`]);
  for (const v of p.values) {
    if (p.all_value_classifications.includes(v.classification_code)) continue;
    byClass.set(v.classification_name, [...(byClass.get(v.classification_name) ?? []), v.value_name]);
  }
  return (
    <div className="flex flex-col gap-4">
      <Card title={p.name} subtitle={p.description ?? undefined} actions={<EditAction label={p.name} onClick={onEdit} />}>
        <Facts
          rows={[
            ["Visibility code", p.code],
            ["Hierarchy visibility", p.hierarchy_visibility ? "Yes" : "No"],
            ["Additional visibility", grantSummary(p, classNames)],
            ["Used by", `${p.user_count} Sales User${p.user_count === 1 ? "" : "s"} · ${p.team_count} Corporate Team${p.team_count === 1 ? "" : "s"}`],
            ["Status", <StatusBadge key="s" value={p.is_active ? "Active" : "Inactive"} />],
          ]}
        />
      </Card>
      <Card title="Additional visibility" subtitle="Read-only: records carrying these values become visible; they never become editable.">
        {p.all_data ? (
          <p className="text-sm text-ink">All sales records{p.values.length ? " (the values below are covered too)" : ""}.</p>
        ) : null}
        {byClass.size === 0 && !p.all_data ? <EmptyState>No additional visibility: hierarchy only.</EmptyState> : null}
        <div className="flex flex-col gap-3">
          {[...byClass.entries()].map(([cls, names]) => (
            <div key={cls}>
              <p className="mb-1.5 text-xs font-semibold text-ink-muted">{cls}</p>
              <div className="flex flex-wrap gap-1.5">{names.map((n) => <Chip key={n}>{n}</Chip>)}</div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function ProfileDrawer({ profile, structure, onClose }: { profile: VisibilityProfile | null; structure: SalesStructure; onClose: () => void }) {
  const save = useSaveVisibilityProfile();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const [d, setD] = React.useState({
    code: profile?.code ?? "",
    name: profile?.name ?? "",
    description: profile?.description ?? "",
    hierarchy_visibility: profile?.hierarchy_visibility ?? false,
    all_data: profile?.all_data ?? false,
    is_active: profile?.is_active ?? true,
    value_ids: profile?.values.map((v) => v.value_id) ?? [],
    all_value_classifications: profile?.all_value_classifications ?? [],
  });
  const chosen = new Set(d.value_ids);
  const classes = structure.classifications.filter((c) => (VISIBILITY_CLASSIFICATIONS as readonly string[]).includes(c.code));
  const whole = new Set(d.all_value_classifications);
  // Single values of a classification granted in full are redundant: they are not saved.
  const wholeValueIds = new Set(classes.filter((c) => whole.has(c.code)).flatMap((c) => c.values.map((v) => v.id)));
  const submit = () => {
    if (!check({ "dv-code": d.code.trim() ? undefined : "Enter a code.", "dv-name": d.name.trim() ? undefined : "Enter a name." })) return;
    const value_ids = d.value_ids.filter((v) => !wholeValueIds.has(v));
    save.mutate(
      { id: profile?.id, body: { ...d, value_ids, code: d.code.trim(), name: d.name.trim(), description: d.description.trim() || null } },
      callbacks(onClose, profile ? "Profile saved." : "Profile created."),
    );
  };
  return (
    <FormDrawer
      title={profile ? `Edit ${profile.name}` : "New data visibility profile"}
      description="Saving updates every holder's visibility at once. Every change is audited."
      onClose={onClose}
      pending={save.isPending}
      onSubmit={submit}
    >
      <Section title="Profile">
        <Field label="Visibility code" htmlFor="dv-code" required error={errors["dv-code"]}>
          <Input id="dv-code" className="h-11" placeholder="DV001" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} />
        </Field>
        <Field label="Profile name" htmlFor="dv-name" required error={errors["dv-name"]}>
          <Input id="dv-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        <Field label="Description" htmlFor="dv-desc" className="col-span-2">
          <Input id="dv-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
        <Field label="Hierarchy visibility" hint="For Sales User profiles. Not applicable to Corporate Teams.">
          <label className="flex h-11 items-center gap-2 text-sm">
            <Checkbox checked={d.hierarchy_visibility} onCheckedChange={(v) => setD({ ...d, hierarchy_visibility: v === true })} /> Yes
          </label>
        </Field>
        <Field label="Status">
          <label className="flex h-11 items-center gap-2 text-sm">
            <Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active
          </label>
        </Field>
      </Section>
      <Section title="Additional visibility" note="Read-only visibility of records carrying these values (an opportunity line's offering or product, a lead's offering).">
        <Field label="All sales data" hint="Only when explicitly authorized." className="col-span-2">
          <label className="flex h-11 items-center gap-2 text-sm">
            <Checkbox checked={d.all_data} onCheckedChange={(v) => setD({ ...d, all_data: v === true })} /> Every sales record
          </label>
        </Field>
        {classes.map((c) => {
          const options = c.values.filter((v) => v.is_active || chosen.has(v.id)).map((v) => ({ value: v.id, label: v.name }));
          const ids = new Set(options.map((o) => o.value));
          const all = whole.has(c.code);
          return (
            <Field key={c.id} label={c.name} className="col-span-2">
              <label className="mb-2 flex items-center gap-2 text-sm text-ink">
                <Checkbox
                  checked={all}
                  onCheckedChange={(v) =>
                    setD({
                      ...d,
                      all_value_classifications: v === true ? [...d.all_value_classifications, c.code] : d.all_value_classifications.filter((x) => x !== c.code),
                    })
                  }
                />
                All {c.name.toLowerCase()}
                <span className="text-ink-muted">(including ones added later)</span>
              </label>
              <MultiSelectChecklist
                options={options}
                value={all ? [...ids] : d.value_ids.filter((v) => ids.has(v))}
                onChange={(next) => setD({ ...d, value_ids: [...d.value_ids.filter((v) => !ids.has(v)), ...next] })}
                emptyLabel={`No ${c.name.toLowerCase()} configured in Sales Structure.`}
                disabled={all}
              />
            </Field>
          );
        })}
      </Section>
    </FormDrawer>
  );
}
