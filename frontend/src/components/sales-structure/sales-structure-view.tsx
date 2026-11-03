"use client";

import * as React from "react";
import { History, Pencil, Plus, Trash2 } from "lucide-react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { Section } from "@/components/initiatives/initiative-form-drawer";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Card, LoadingState, PageShell, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ApiError } from "@/lib/api/client";
import { useUsers } from "@/lib/api/users";
import {
  useDeleteClassificationValue,
  useSalesStructure,
  useSaveClassification,
  useSaveClassificationValue,
  useSaveGeography,
  useSaveRegion,
  useSaveTeam,
  type Classification,
  type ClassificationValue,
  type Geography,
  type Region,
  type SalesStructure,
  type SalesTeam,
} from "@/lib/api/sales-structure";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";

type Tab = "teams" | "geographies" | "regions" | "classifications";
type Editing =
  | { kind: "team"; row: SalesTeam | null }
  | { kind: "geography"; row: Geography | null }
  | { kind: "region"; row: Region | null }
  | { kind: "classification"; row: Classification | null }
  | null;

/** Sales Structure Management. Readable by everyone; Administrators maintain it.
 *  Team membership and Head assignments never restrict where anyone may sell. */
export function SalesStructureView() {
  const structure = useSalesStructure();
  const admin = useRole() === "ADMIN";
  const [tab, setTab] = React.useState<Tab>("teams");
  const [editing, setEditing] = React.useState<Editing>(null);
  const [historyOf, setHistoryOf] = React.useState<{ type: string; id: string; label: string } | null>(null);
  if (structure.isPending) return <ScreenState><LoadingState /></ScreenState>;
  if (structure.isError) return <ScreenState><QueryErrorState error={structure.error} onRetry={() => structure.refetch()} /></ScreenState>;
  const s = structure.data;
  const addLabel = { teams: "New sales team", geographies: "New geography", regions: "New region", classifications: "New classification" }[tab];
  const addKind = ({ teams: "team", geographies: "geography", regions: "region", classifications: "classification" } as const)[tab];

  return (
    <PageShell
      crumbs={[{ label: "Setup" }, { label: "Sales Structure" }]}
      title="Sales Structure"
      subtitle="Flat sales teams with one Team Manager, geographies and regions with Heads, and the business classifications used across CRM."
      actions={admin ? <Button onClick={() => setEditing({ kind: addKind, row: null } as Editing)}><Plus className="size-4" /> {addLabel}</Button> : undefined}
    >
      <Tabs<Tab>
        tabs={[
          { id: "teams", label: "Sales Teams", count: s.teams.length },
          { id: "geographies", label: "Geographies", count: s.geographies.length },
          { id: "regions", label: "Regions", count: s.regions.length },
          { id: "classifications", label: "Sales Classifications", count: s.classifications.length },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "teams" ? (
        <Table
          head={["Code", "Team", "Team Manager", "Members", "Status"]}
          rows={s.teams.map((t) => ({ id: t.id, cells: [t.code, t.name, t.manager_name, t.member_names.join(", ") || "—", <StatusBadge key="s" value={t.is_active ? "Active" : "Inactive"} />], edit: () => setEditing({ kind: "team", row: t }), history: () => setHistoryOf({ type: "sales_team", id: t.id, label: t.name }) }))}
          admin={admin}
        />
      ) : null}
      {tab === "geographies" ? (
        <Table
          head={["Code", "Geography", "Geography Head", "Regions", "Status"]}
          rows={s.geographies.map((g) => ({ id: g.id, cells: [g.code, g.name, g.head_name || "—", s.regions.filter((r) => r.geography_id === g.id).map((r) => r.name).join(", ") || "—", <StatusBadge key="s" value={g.is_active ? "Active" : "Inactive"} />], edit: () => setEditing({ kind: "geography", row: g }), history: () => setHistoryOf({ type: "geography", id: g.id, label: g.name }) }))}
          admin={admin}
        />
      ) : null}
      {tab === "regions" ? (
        <Table
          head={["Code", "Region", "Geography", "Region Head", "Status"]}
          rows={s.regions.map((r) => ({ id: r.id, cells: [r.code, r.name, s.geographies.find((g) => g.id === r.geography_id)?.name ?? "—", r.head_name || "—", <StatusBadge key="s" value={r.is_active ? "Active" : "Inactive"} />], edit: () => setEditing({ kind: "region", row: r }), history: () => setHistoryOf({ type: "region", id: r.id, label: r.name }) }))}
          admin={admin}
        />
      ) : null}
      {tab === "classifications" ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {s.classifications.map((c) => (
            <ClassificationCard key={c.id} c={c} structure={s} admin={admin} onEdit={() => setEditing({ kind: "classification", row: c })} />
          ))}
        </div>
      ) : null}

      {editing?.kind === "team" ? <TeamDrawer row={editing.row} onClose={() => setEditing(null)} /> : null}
      {editing?.kind === "geography" ? <GeoDrawer kind="geography" row={editing.row} structure={s} onClose={() => setEditing(null)} /> : null}
      {editing?.kind === "region" ? <GeoDrawer kind="region" row={editing.row} structure={s} onClose={() => setEditing(null)} /> : null}
      {editing?.kind === "classification" ? <ClassificationDrawer row={editing.row} structure={s} onClose={() => setEditing(null)} /> : null}
      <Sheet open={!!historyOf} onOpenChange={(o) => (o ? undefined : setHistoryOf(null))}>
        <SheetContent className="lg:w-[40%]">
          <SheetHeader><SheetTitle>History · {historyOf?.label}</SheetTitle></SheetHeader>
          <div className="overflow-y-auto px-6 py-4">{historyOf ? <HistoryPanel entityType={historyOf.type} entityId={historyOf.id} admin /> : null}</div>
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}

function Table({ head, rows, admin }: { head: string[]; rows: { id: string; cells: React.ReactNode[]; edit: () => void; history: () => void }[]; admin: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-table-border bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
            {head.map((h) => <th key={h} className="px-3 py-3">{h}</th>)}
            {admin ? <th className="px-3 py-3 text-right">Actions</th> : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-table-divider">
          {rows.length === 0 ? <tr><td colSpan={head.length + 1} className="px-3 py-6 text-center text-slate-500">Nothing configured yet.</td></tr> : null}
          {rows.map((r) => (
            <tr key={r.id}>
              {r.cells.map((c, i) => <td key={i} className="px-3 py-2.5">{c}</td>)}
              {admin ? (
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  <Button variant="ghost" size="sm" aria-label="Edit" onClick={r.edit}><Pencil className="size-4" /></Button>
                  <Button variant="ghost" size="sm" aria-label="History" onClick={r.history}><History className="size-4" /></Button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useSave() {
  const banner = usePageBanner();
  return (onClose: () => void, ok: string) => ({
    onSuccess: () => { banner.showSuccess(ok); onClose(); },
    onError: (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save."),
  });
}

function DrawerFrame({ title, description, onClose, onSubmit, pending, children }: { title: string; description?: string; onClose: () => void; onSubmit: () => void; pending: boolean; children: React.ReactNode }) {
  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent className="lg:w-[40%]">
        <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} className="flex min-h-0 flex-1 flex-col">
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            {description ? <SheetDescription>{description}</SheetDescription> : null}
          </SheetHeader>
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">{children}</div>
          <SheetFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? <ButtonSpinner /> : null}Save</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function TeamDrawer({ row, onClose }: { row: SalesTeam | null; onClose: () => void }) {
  const save = useSaveTeam();
  const callbacks = useSave();
  const users = useUsers({ skip: 0, limit: 200, active: "true" });
  const [d, setD] = React.useState({ code: row?.code ?? "", name: row?.name ?? "", manager_id: row?.manager_id ?? null, description: row?.description ?? "", is_active: row?.is_active ?? true, member_ids: row?.member_ids ?? [] });
  const options = (users.data?.items ?? []).map((u) => ({ value: u.id, label: u.full_name }));
  return (
    <DrawerFrame
      title={row ? `Edit ${row.name}` : "New sales team"}
      description="Flat structure, one Team Manager. A salesperson may belong to several teams; removing someone never changes existing initiatives."
      onClose={onClose}
      pending={save.isPending}
      onSubmit={() => save.mutate({ id: row?.id, ...d, manager_id: d.manager_id ?? undefined, description: d.description || null }, callbacks(onClose, "Sales team saved."))}
    >
      <Section title="Team">
        <Field label="Sales Team Code" htmlFor="team-code" required><Input id="team-code" className="h-11" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} /></Field>
        <Field label="Sales Team Name" htmlFor="team-name" required><Input id="team-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <Field label="Team Manager" required><ResourcePicker value={d.manager_id} onChange={(id) => setD({ ...d, manager_id: id })} initialLabel={row?.manager_name} /></Field>
        <Field label="Status"><label className="flex h-11 items-center gap-2 text-sm"><Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active</label></Field>
        <Field label="Description" htmlFor="team-desc" className="col-span-2"><Input id="team-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
        <Field label="Members" className="col-span-2"><MultiSelectChecklist options={options} value={d.member_ids} onChange={(ids) => setD({ ...d, member_ids: ids })} emptyLabel="No active users." /></Field>
      </Section>
    </DrawerFrame>
  );
}

function GeoDrawer({ kind, row, structure, onClose }: { kind: "geography" | "region"; row: Geography | Region | null; structure: SalesStructure; onClose: () => void }) {
  const saveGeo = useSaveGeography();
  const saveRegion = useSaveRegion();
  const callbacks = useSave();
  const [d, setD] = React.useState({
    code: row?.code ?? "", name: row?.name ?? "", head_id: row?.head_id ?? null, description: row?.description ?? "",
    is_active: row?.is_active ?? true, geography_id: (row as Region | null)?.geography_id ?? structure.geographies[0]?.id ?? "",
  });
  const label = kind === "geography" ? "Geography" : "Region";
  const submit = () => {
    const base = { id: row?.id, code: d.code, name: d.name, head_id: d.head_id ?? undefined, description: d.description || null, is_active: d.is_active };
    if (kind === "geography") saveGeo.mutate(base, callbacks(onClose, "Geography saved."));
    else saveRegion.mutate({ ...base, geography_id: d.geography_id }, callbacks(onClose, "Region saved."));
  };
  return (
    <DrawerFrame title={row ? `Edit ${row.name}` : `New ${label.toLowerCase()}`} description={`Head changes are audited. A ${label} Head sees every initiative in it.`} onClose={onClose} pending={saveGeo.isPending || saveRegion.isPending} onSubmit={submit}>
      <Section title={label}>
        <Field label={`${label} Code`} htmlFor="geo-code" required><Input id="geo-code" className="h-11" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} /></Field>
        <Field label={`${label} Name`} htmlFor="geo-name" required><Input id="geo-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        {kind === "region" ? (
          <Field label="Geography" htmlFor="geo-parent" required>
            <NativeSelect id="geo-parent" value={d.geography_id} onChange={(e) => setD({ ...d, geography_id: e.target.value })}>
              {structure.geographies.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </NativeSelect>
          </Field>
        ) : null}
        <Field label={`${label} Head`} required><ResourcePicker value={d.head_id} onChange={(id) => setD({ ...d, head_id: id })} initialLabel={row?.head_name || undefined} /></Field>
        <Field label="Status"><label className="flex h-11 items-center gap-2 text-sm"><Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active</label></Field>
        <Field label="Description" htmlFor="geo-desc" className="col-span-2"><Input id="geo-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
      </Section>
    </DrawerFrame>
  );
}

function ClassificationDrawer({ row, structure, onClose }: { row: Classification | null; structure: SalesStructure; onClose: () => void }) {
  const save = useSaveClassification();
  const callbacks = useSave();
  const [d, setD] = React.useState({ code: row?.code ?? "", name: row?.name ?? "", description: row?.description ?? "", is_mandatory: row?.is_mandatory ?? false, depends_on_id: row?.depends_on_id ?? "", is_active: row?.is_active ?? true });
  return (
    <DrawerFrame
      title={row ? `Edit ${row.name}` : "New classification"}
      description="New classifications appear in Sales Initiative forms, filters, targets and reports without code changes."
      onClose={onClose}
      pending={save.isPending}
      onSubmit={() => save.mutate({ id: row?.id, ...d, description: d.description || null, depends_on_id: d.depends_on_id || null }, callbacks(onClose, "Classification saved."))}
    >
      <Section title="Classification">
        <Field label="Classification Code" htmlFor="cls-code" required><Input id="cls-code" className="h-11" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} /></Field>
        <Field label="Classification Name" htmlFor="cls-name" required><Input id="cls-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <Field label="Values filtered by" htmlFor="cls-dep" hint="e.g. Offering depends on Practice.">
          <NativeSelect id="cls-dep" value={d.depends_on_id} onChange={(e) => setD({ ...d, depends_on_id: e.target.value })}>
            <option value="">No relationship</option>
            {structure.classifications.filter((c) => c.id !== row?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Options">
          <div className="flex flex-col gap-1 text-sm">
            <label className="flex items-center gap-2"><Checkbox checked={d.is_mandatory} onCheckedChange={(v) => setD({ ...d, is_mandatory: v === true })} /> Mandatory on Sales Initiatives</label>
            <label className="flex items-center gap-2"><Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active</label>
          </div>
        </Field>
        <Field label="Description" htmlFor="cls-desc" className="col-span-2"><Input id="cls-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
      </Section>
    </DrawerFrame>
  );
}

function ClassificationCard({ c, structure, admin, onEdit }: { c: Classification; structure: SalesStructure; admin: boolean; onEdit: () => void }) {
  const save = useSaveClassificationValue();
  const remove = useDeleteClassificationValue();
  const banner = usePageBanner();
  const parent = structure.classifications.find((x) => x.id === c.depends_on_id);
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const run = (p: Promise<unknown>, ok: string) => p.then(() => banner.showSuccess(ok), (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save."));
  const parentName = (ids: string[]) => ids.map((id) => parent?.values.find((v) => v.id === id)?.name).filter(Boolean).join(", ");

  return (
    <Card
      title={<span className="flex items-center gap-2">{c.name} <span className="font-mono text-xs text-slate-400">{c.code}</span> {c.is_mandatory ? <StatusBadge value="Mandatory" /> : null} {!c.is_active ? <StatusBadge value="Inactive" /> : null}</span>}
      subtitle={[c.description, parent ? `Values filtered by ${parent.name}` : null].filter(Boolean).join(" · ")}
      actions={admin ? <Button variant="ghost" size="sm" aria-label="Edit classification" onClick={onEdit}><Pencil className="size-4" /></Button> : undefined}
    >
      <ul className="space-y-1.5">
        {c.values.map((v: ClassificationValue) => (
          <li key={v.id} className="flex items-center gap-2 text-sm">
            <span className="w-24 font-mono text-xs text-slate-500">{v.code}</span>
            {admin ? (
              <Input aria-label="Value name" className="h-8 flex-1" defaultValue={v.name} onBlur={(e) => e.target.value.trim() && e.target.value !== v.name && run(save.mutateAsync({ id: v.id, classificationId: c.id, name: e.target.value.trim() }), "Renamed.")} />
            ) : (
              <span className={v.is_active ? "flex-1" : "flex-1 text-slate-400"}>{v.name}</span>
            )}
            {parent ? (
              admin ? (
                <NativeSelect aria-label={`${parent.name} link`} wrapperClassName="w-44" value={v.parent_value_ids[0] ?? ""} onChange={(e) => run(save.mutateAsync({ id: v.id, classificationId: c.id, parent_value_ids: e.target.value ? [e.target.value] : [] }), "Relationship saved.")}>
                  <option value="">Any {parent.name}</option>
                  {parent.values.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </NativeSelect>
              ) : (
                <span className="text-xs text-slate-500">{parentName(v.parent_value_ids) || `Any ${parent.name}`}</span>
              )
            ) : null}
            {admin ? (
              <>
                <label className="flex items-center gap-1 text-xs"><Checkbox checked={v.is_active} onCheckedChange={(x) => run(save.mutateAsync({ id: v.id, classificationId: c.id, is_active: x === true }), "Saved.")} /> Active</label>
                <Button variant="ghost" size="sm" aria-label="Delete value" onClick={() => run(remove.mutateAsync(v.id), "Value deleted.")}><Trash2 className="size-3.5" /></Button>
              </>
            ) : null}
          </li>
        ))}
        {c.values.length === 0 ? <li className="text-sm text-slate-500">No values yet.</li> : null}
      </ul>
      {admin ? (
        <form
          className="mt-3 flex gap-2 border-t border-slate-100 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim() && name.trim()) run(save.mutateAsync({ classificationId: c.id, code: code.trim(), name: name.trim() }).then(() => { setCode(""); setName(""); }), "Value added.");
          }}
        >
          <Input aria-label="Value code" className="h-9 w-28" placeholder="Code" value={code} onChange={(e) => setCode(e.target.value)} />
          <Input aria-label="Value name" className="h-9 flex-1" placeholder="Value name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" size="sm" className="h-9" disabled={!code.trim() || !name.trim()}><Plus className="size-3.5" /> Add</Button>
        </form>
      ) : null}
      <p className="mt-2 text-xs text-slate-400">Values used by records cannot be deleted; deactivate them instead.</p>
    </Card>
  );
}
