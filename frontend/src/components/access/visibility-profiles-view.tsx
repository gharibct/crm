"use client";

import * as React from "react";
import { ChevronDown, Globe2, Layers, Plus, Search } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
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
import { type VisibilityProfile, useSaveVisibilityProfile, useVisibilityProfiles } from "@/lib/api/access";
import { type Classification, type SalesStructure, useSalesStructure } from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";
import { useCan } from "@/stores/session";

import { Chip, EditAction, Facts, NotPermitted } from "./access-shared";

/** Data Visibility Profiles (docs/user-access-data-visibility.md, section 7): one mechanism for Sales Users and
 *  Corporate Teams. Additional visibility is read-only and cumulative over every Sales Structure dimension:
 *  geography (with its regions) and region, and each classification (SBU, Practice, Service Offerings, Products,
 *  Vertical, and any added later), each with an "All" option; or all sales data. Designed by dev
 *  (docs/UI_REDESIGN.md): the detail shows one tile per dimension, the drawer one collapsible row per dimension. */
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

// --- Dimensions ------------------------------------------------------------------------------------

/** One grantable dimension, as the detail tiles and the drawer rows show it. */
type Dimension = { key: string; name: string; kind: "place" | "class"; classification?: Classification };

/** Geography & region first, then the classifications in Sales Structure order. Inactive classifications show only
 *  while a profile still grants them. */
function dimensionsOf(structure: SalesStructure, keep: (c: Classification) => boolean): Dimension[] {
  const classes = [...structure.classifications]
    .filter((c) => c.is_active || keep(c))
    .sort((a, b) => a.sort_order - b.sort_order);
  return [
    { key: "place", name: "Geography & region", kind: "place" },
    ...classes.map((c) => ({ key: c.code, name: c.name, kind: "class" as const, classification: c })),
  ];
}

const lower = (s: string) => s.toLowerCase();

/** What a profile grants in one dimension: "all", the chosen names, or nothing. */
function grantedIn(p: VisibilityProfile, d: Dimension): { all: boolean; names: string[] } {
  if (d.kind === "place") {
    const geoIds = new Set(p.geographies.map((g) => g.id));
    // Regions inside a granted geography are already covered: list them once, under the geography.
    const regions = p.regions.filter((r) => !r.geography_id || !geoIds.has(r.geography_id));
    return { all: p.all_geographies, names: [...p.geographies.map((g) => `${g.name} (all regions)`), ...regions.map((r) => r.name)] };
  }
  const code = d.classification!.code;
  return {
    all: p.all_value_classifications.includes(code),
    names: p.values.filter((v) => v.classification_code === code).map((v) => v.value_name),
  };
}

function summaryOf(p: VisibilityProfile, structure: SalesStructure): string {
  if (p.all_data) return "All sales data";
  const parts = dimensionsOf(structure, () => true).flatMap((d) => {
    const g = grantedIn(p, d);
    if (g.all) return [`All ${lower(d.name)}`];
    return g.names.length ? [`${d.name}: ${g.names.length}`] : [];
  });
  return parts.length ? parts.join(" · ") : "None (hierarchy only)";
}

// --- Detail ----------------------------------------------------------------------------------------

const TILE_CHIPS = 8;

function ProfileDetail({ profile: p, structure, onEdit }: { profile: VisibilityProfile; structure: SalesStructure; onEdit: () => void }) {
  const dims = dimensionsOf(structure, (c) => p.all_value_classifications.includes(c.code) || p.values.some((v) => v.classification_code === c.code));
  return (
    <div className="flex flex-col gap-4">
      <Card title={p.name} subtitle={p.description ?? undefined} actions={<EditAction label={p.name} onClick={onEdit} />}>
        <Facts
          rows={[
            ["Visibility code", p.code],
            ["Hierarchy visibility", p.hierarchy_visibility ? "Yes" : "No"],
            ["Additional visibility", summaryOf(p, structure)],
            ["Used by", `${p.user_count} Sales User${p.user_count === 1 ? "" : "s"} · ${p.team_count} Corporate Team${p.team_count === 1 ? "" : "s"}`],
            ["Status", <StatusBadge key="s" value={p.is_active ? "Active" : "Inactive"} />],
          ]}
        />
      </Card>
      <Card
        title="Data access"
        subtitle="Read-only and cumulative: a record carrying any value granted below becomes visible; it never becomes editable."
      >
        {p.all_data ? (
          <p className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-sm font-medium text-brand">
            All sales data: every lead and opportunity, whatever the dimensions below.
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {dims.map((d) => {
            const g = grantedIn(p, d);
            const none = !g.all && g.names.length === 0;
            return (
              <section key={d.key} className={cn("rounded-card border border-line-soft p-3", none && "opacity-70")}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                    {d.kind === "place" ? <Globe2 className="size-4 text-ink-muted" aria-hidden /> : <Layers className="size-4 text-ink-muted" aria-hidden />}
                    {d.name}
                  </h4>
                  <span className="text-xs text-ink-muted">{g.all ? "All" : none ? "None" : `${g.names.length} selected`}</span>
                </div>
                {g.all ? (
                  <Chip>All {lower(d.name)} (incl. added later)</Chip>
                ) : none ? (
                  <p className="text-xs text-ink-muted">Not granted.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {g.names.slice(0, TILE_CHIPS).map((n) => <Chip key={n}>{n}</Chip>)}
                    {g.names.length > TILE_CHIPS ? <Chip muted>+{g.names.length - TILE_CHIPS} more</Chip> : null}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

// --- Drawer ----------------------------------------------------------------------------------------

type Draft = {
  code: string;
  name: string;
  description: string;
  hierarchy_visibility: boolean;
  all_data: boolean;
  is_active: boolean;
  value_ids: string[];
  all_value_classifications: string[];
  all_geographies: boolean;
  geography_ids: string[];
  region_ids: string[];
};

function draftOf(profile: VisibilityProfile | null): Draft {
  return {
    code: profile?.code ?? "",
    name: profile?.name ?? "",
    description: profile?.description ?? "",
    hierarchy_visibility: profile?.hierarchy_visibility ?? false,
    all_data: profile?.all_data ?? false,
    is_active: profile?.is_active ?? true,
    value_ids: profile?.values.map((v) => v.value_id) ?? [],
    all_value_classifications: profile?.all_value_classifications ?? [],
    all_geographies: profile?.all_geographies ?? false,
    geography_ids: profile?.geographies.map((g) => g.id) ?? [],
    region_ids: profile?.regions.map((r) => r.id) ?? [],
  };
}

function ProfileDrawer({ profile, structure, onClose }: { profile: VisibilityProfile | null; structure: SalesStructure; onClose: () => void }) {
  const save = useSaveVisibilityProfile();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const [d, setD] = React.useState<Draft>(() => draftOf(profile));
  const [open, setOpen] = React.useState<string | null>(null);
  const dims = dimensionsOf(structure, (c) => d.all_value_classifications.includes(c.code) || c.values.some((v) => d.value_ids.includes(v.id)));

  const submit = () => {
    if (!check({ "dv-code": d.code.trim() ? undefined : "Enter a code.", "dv-name": d.name.trim() ? undefined : "Enter a name." })) return;
    // Picks made redundant by an "All" (or by their geography) are not saved.
    const wholeClasses = new Set(d.all_value_classifications);
    const covered = new Set(structure.classifications.filter((c) => wholeClasses.has(c.code)).flatMap((c) => c.values.map((v) => v.id)));
    const geos = new Set(d.geography_ids);
    const coveredRegions = new Set(structure.regions.filter((r) => geos.has(r.geography_id)).map((r) => r.id));
    const body = {
      ...d,
      code: d.code.trim(),
      name: d.name.trim(),
      description: d.description.trim() || null,
      value_ids: d.value_ids.filter((v) => !covered.has(v)),
      geography_ids: d.all_geographies ? [] : d.geography_ids,
      region_ids: d.all_geographies ? [] : d.region_ids.filter((r) => !coveredRegions.has(r)),
    };
    save.mutate({ id: profile?.id, body }, callbacks(onClose, profile ? "Profile saved." : "Profile created."));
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

      <section>
        <div className="mb-3">
          <h3 className="text-sm font-bold text-ink">Data access</h3>
          <p className="text-xs text-ink-muted">
            Read-only and cumulative: records carrying any value granted here become visible. Open a dimension to pick
            values, or tick All to cover every value, including ones added later.
          </p>
        </div>
        <label className="mb-3 flex items-start gap-2.5 rounded-card border border-line-soft p-3 text-sm">
          <Checkbox className="mt-0.5" checked={d.all_data} onCheckedChange={(v) => setD({ ...d, all_data: v === true })} />
          <span>
            <span className="font-semibold text-ink">All sales data</span>
            <span className="block text-xs text-ink-muted">Every lead and opportunity. Only when explicitly authorized; the dimensions below are then covered.</span>
          </span>
        </label>
        <div className="flex flex-col divide-y divide-line-soft rounded-card border border-line-soft">
          {dims.map((dim) => (
            <DimensionRow
              key={dim.key}
              dim={dim}
              structure={structure}
              draft={d}
              setDraft={setD}
              expanded={open === dim.key}
              onToggle={() => setOpen(open === dim.key ? null : dim.key)}
              locked={d.all_data}
            />
          ))}
        </div>
      </section>
    </FormDrawer>
  );
}

function badgeFor(dim: Dimension, d: Draft, structure: SalesStructure): string {
  if (dim.kind === "place") {
    if (d.all_geographies) return "All";
    const geos = new Set(d.geography_ids);
    const regions = d.region_ids.filter((r) => !geos.has(structure.regions.find((x) => x.id === r)?.geography_id ?? "")).length;
    const n = d.geography_ids.length + regions;
    return n ? `${n} selected` : "None";
  }
  const c = dim.classification!;
  if (d.all_value_classifications.includes(c.code)) return "All";
  const ids = new Set(c.values.map((v) => v.id));
  const n = d.value_ids.filter((v) => ids.has(v)).length;
  return n ? `${n} selected` : "None";
}

function DimensionRow({
  dim,
  structure,
  draft: d,
  setDraft,
  expanded,
  onToggle,
  locked,
}: {
  dim: Dimension;
  structure: SalesStructure;
  draft: Draft;
  setDraft: (d: Draft) => void;
  expanded: boolean;
  onToggle: () => void;
  locked: boolean;
}) {
  const [term, setTerm] = React.useState("");
  const badge = locked ? "Covered" : badgeFor(dim, d, structure);
  const bodyId = `dv-dim-${dim.key}`;
  const all = dim.kind === "place" ? d.all_geographies : d.all_value_classifications.includes(dim.classification!.code);
  const setAll = (on: boolean) =>
    dim.kind === "place"
      ? setDraft({ ...d, all_geographies: on })
      : setDraft({
          ...d,
          all_value_classifications: on
            ? [...d.all_value_classifications, dim.classification!.code]
            : d.all_value_classifications.filter((x) => x !== dim.classification!.code),
        });

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={bodyId}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-nav-hover"
      >
        {dim.kind === "place" ? <Globe2 className="size-4 text-ink-muted" aria-hidden /> : <Layers className="size-4 text-ink-muted" aria-hidden />}
        <span className="flex-1 text-sm font-medium text-ink">{dim.name}</span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs",
            badge === "None" ? "bg-surface-subtle text-ink-muted" : "bg-brand-soft font-medium text-brand"
          )}
        >
          {badge}
        </span>
        <ChevronDown className={cn("size-4 text-ink-muted transition-transform", expanded && "rotate-180")} aria-hidden />
      </button>
      {expanded ? (
        <div id={bodyId} className="flex flex-col gap-2 px-3 pb-3">
          <label className={cn("flex items-center gap-2 text-sm text-ink", locked && "opacity-60")}>
            <Checkbox checked={all || locked} disabled={locked} onCheckedChange={(v) => setAll(v === true)} />
            All {lower(dim.name)}
            <span className="text-ink-muted">(including ones added later)</span>
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-field-icon" aria-hidden />
            <Input
              aria-label={`Search ${lower(dim.name)}`}
              placeholder={`Search ${lower(dim.name)}…`}
              className="h-9 pl-9"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              disabled={all || locked}
            />
          </div>
          {dim.kind === "place" ? (
            <PlaceList structure={structure} draft={d} setDraft={setDraft} term={term} disabled={all || locked} />
          ) : (
            <ValueList classification={dim.classification!} draft={d} setDraft={setDraft} term={term} disabled={all || locked} />
          )}
        </div>
      ) : null}
    </div>
  );
}

const LIST = "flex max-h-64 flex-col gap-0.5 overflow-y-auto rounded-control border border-field-border bg-surface p-1.5";

function CheckRow({
  checked,
  disabled,
  onChange,
  children,
  indent = false,
  note,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  children: React.ReactNode;
  indent?: boolean;
  note?: string;
}) {
  return (
    <label className={cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm", indent && "ml-6", disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:bg-surface-subtle")}>
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} />
      <span className="flex-1 text-ink">{children}</span>
      {note ? <span className="text-xs text-ink-muted">{note}</span> : null}
    </label>
  );
}

/** Select visible / Clear for the filtered list, so long lists are quick to set. */
function BulkActions({ onSelect, onClear, disabled }: { onSelect: () => void; onClear: () => void; disabled: boolean }) {
  return (
    <div className="flex gap-3 text-xs">
      <button type="button" className="font-medium text-brand hover:underline disabled:opacity-50" onClick={onSelect} disabled={disabled}>
        Select shown
      </button>
      <button type="button" className="font-medium text-brand hover:underline disabled:opacity-50" onClick={onClear} disabled={disabled}>
        Clear
      </button>
    </div>
  );
}

function ValueList({ classification: c, draft: d, setDraft, term, disabled }: { classification: Classification; draft: Draft; setDraft: (d: Draft) => void; term: string; disabled: boolean }) {
  const chosen = new Set(d.value_ids);
  const shown = c.values
    .filter((v) => v.is_active || chosen.has(v.id))
    .filter((v) => !term.trim() || lower(v.name).includes(lower(term.trim())));
  const set = (ids: string[], on: boolean) => {
    const next = new Set(d.value_ids);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setDraft({ ...d, value_ids: [...next] });
  };
  return (
    <>
      <BulkActions disabled={disabled || shown.length === 0} onSelect={() => set(shown.map((v) => v.id), true)} onClear={() => set(shown.map((v) => v.id), false)} />
      <div className={LIST}>
        {shown.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-field-placeholder italic">{term ? "No match." : `No ${lower(c.name)} configured in Sales Structure.`}</p>
        ) : (
          shown.map((v) => (
            <CheckRow key={v.id} checked={disabled || chosen.has(v.id)} disabled={disabled} onChange={(on) => set([v.id], on)} note={v.is_active ? undefined : "Inactive"}>
              {v.name}
            </CheckRow>
          ))
        )}
      </div>
    </>
  );
}

/** Geographies with their regions underneath. Ticking a geography covers (and locks) its regions. */
function PlaceList({ structure, draft: d, setDraft, term, disabled }: { structure: SalesStructure; draft: Draft; setDraft: (d: Draft) => void; term: string; disabled: boolean }) {
  const geos = new Set(d.geography_ids);
  const regions = new Set(d.region_ids);
  const q = lower(term.trim());
  const groups = structure.geographies
    .filter((g) => g.is_active || geos.has(g.id))
    .map((g) => {
      const own = structure.regions.filter((r) => r.geography_id === g.id && (r.is_active || regions.has(r.id)));
      const geoMatch = !q || lower(g.name).includes(q);
      return { g, regions: geoMatch ? own : own.filter((r) => lower(r.name).includes(q)), show: geoMatch || own.some((r) => lower(r.name).includes(q)) };
    })
    .filter((x) => x.show);
  const toggle = (key: "geography_ids" | "region_ids", ids: string[], on: boolean) => {
    const next = new Set(d[key]);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setDraft({ ...d, [key]: [...next] });
  };
  return (
    <>
      <BulkActions
        disabled={disabled || groups.length === 0}
        onSelect={() => toggle("geography_ids", groups.map((x) => x.g.id), true)}
        onClear={() => setDraft({ ...d, geography_ids: d.geography_ids.filter((id) => !groups.some((x) => x.g.id === id)), region_ids: d.region_ids.filter((id) => !groups.some((x) => x.regions.some((r) => r.id === id))) })}
      />
      <div className={LIST}>
        {groups.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-field-placeholder italic">{term ? "No match." : "No geographies configured in Sales Structure."}</p>
        ) : (
          groups.map(({ g, regions: rs }) => (
            <div key={g.id}>
              <CheckRow checked={disabled || geos.has(g.id)} disabled={disabled} onChange={(on) => toggle("geography_ids", [g.id], on)} note={g.is_active ? "All regions" : "Inactive"}>
                <span className="font-medium">{g.name}</span>
              </CheckRow>
              {rs.map((r) => (
                <CheckRow
                  key={r.id}
                  indent
                  checked={disabled || geos.has(g.id) || regions.has(r.id)}
                  disabled={disabled || geos.has(g.id)}
                  onChange={(on) => toggle("region_ids", [r.id], on)}
                  note={r.is_active ? undefined : "Inactive"}
                >
                  {r.name}
                </CheckRow>
              ))}
            </div>
          ))
        )}
      </div>
    </>
  );
}
