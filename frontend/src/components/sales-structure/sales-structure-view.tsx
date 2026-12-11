"use client";

import * as React from "react";
import { History, Pencil, Plus, X } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { Section } from "@/components/forms/form-section";
import { HistoryPanel } from "@/components/shared/history-panel";
import { PillTabs } from "@/components/shared/glass-kit";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  CLASSIFICATION_LEVELS,
  useSalesStructure,
  useSaveClassification,
  useSaveGeography,
  useSaveRegion,
  type Classification,
  type ClassificationLevel,
  type Geography,
  type Region,
  type RegionApprover,
  type SalesStructure,
} from "@/lib/api/sales-structure";
import { ClassificationPanel } from "./classification-panel";
import { FormDrawer, useDrawerSave } from "@/components/forms/form-drawer";
import { useUsersByIds } from "@/lib/api/users";
import { useCan } from "@/stores/session";

type Tab = "geographies" | "regions" | "classifications";
type Status = "" | "active" | "inactive";
type Editing =
  | { kind: "geography"; row: Geography | null }
  | { kind: "region"; row: Region | null }
  | { kind: "classification"; row: Classification | null }
  | null;

/** Sales Structure Management. Readable by everyone; sales_structure.edit maintains it. Who sees which records
 *  comes from the reporting hierarchy and visibility profiles, not from geographies; nothing here restricts selling. */
export function SalesStructureView() {
  const structure = useSalesStructure();
  const admin = useCan("sales_structure.edit");
  const [tab, setTab] = React.useState<Tab>("geographies");
  const [editing, setEditing] = React.useState<Editing>(null);
  const [historyOf, setHistoryOf] = React.useState<{ type: string; id: string; label: string } | null>(null);
  // The screen opens on active records only; inactive ones stay one Status choice away.
  const [status, setStatus] = React.useState<Status>("active");
  const shown = (r: { is_active: boolean }) => !status || (status === "active") === r.is_active;
  if (structure.isPending) return <ScreenState><LoadingState /></ScreenState>;
  if (structure.isError) return <ScreenState><QueryErrorState error={structure.error} onRetry={() => structure.refetch()} /></ScreenState>;
  const s = structure.data;
  const addLabel = { geographies: "New geography", regions: "New region", classifications: "New classification" }[tab];
  const addKind = ({ geographies: "geography", regions: "region", classifications: "classification" } as const)[tab];

  return (
    <PageShell
      crumbs={[{ label: "Setup" }, { label: "Sales Structure" }]}
      title="Sales Structure"
      subtitle="Geographies and regions, and the business classifications (What We Sell) used across CRM."
      actions={admin ? <Button onClick={() => setEditing({ kind: addKind, row: null } as Editing)}><Plus className="size-4" /> {addLabel}</Button> : undefined}
    >
      <PillTabs<Tab>
        label="Structure areas"
        className="mb-4"
        tabs={[
          { key: "geographies", label: "Geographies", count: s.geographies.length },
          { key: "regions", label: "Regions", count: s.regions.length },
          { key: "classifications", label: "Sales Classifications", count: s.classifications.length },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab !== "classifications" ? (
        <div className="mb-3 flex justify-end gap-2">
          {tab === "geographies" ? (
            <ExportButton
              title="Geographies"
              columns={[
                { header: "Code", value: (g: Geography) => g.code },
                { header: "Geography", value: (g) => g.name },
                { header: "Regions", value: (g) => regionNames(s, g.id) },
                { header: "Status", value: (g) => (g.is_active ? "Active" : "Inactive") },
              ]}
              rows={() => s.geographies.filter(shown)}
            />
          ) : (
            <ExportButton
              title="Regions"
              columns={[
                { header: "Code", value: (r: Region) => r.code },
                { header: "Region", value: (r) => r.name },
                { header: "Account approvers", value: (r) => approverNames(r) },
                { header: "Geography", value: (r) => s.geographies.find((g) => g.id === r.geography_id)?.name },
                { header: "Status", value: (r) => (r.is_active ? "Active" : "Inactive") },
              ]}
              rows={() => s.regions.filter(shown)}
            />
          )}
          <NativeSelect aria-label="Status" wrapperClassName="w-36" value={status} onChange={(e) => setStatus(e.target.value as Status)}>
            <option value="">Status [All]</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </NativeSelect>
        </div>
      ) : null}
      {tab === "geographies" ? (
        <Table
          head={["Code", "Geography", "Regions", "Status"]}
          rows={s.geographies.filter(shown).map((g) => ({ id: g.id, cells: [g.code, g.name, regionNames(s, g.id) || "—", <StatusBadge key="s" value={g.is_active ? "Active" : "Inactive"} />], edit: () => setEditing({ kind: "geography", row: g }), history: () => setHistoryOf({ type: "geography", id: g.id, label: g.name }) }))}
          admin={admin}
        />
      ) : null}
      {tab === "regions" ? (
        <Table
          head={["Code", "Region", "Geography", "Account approvers", "Status"]}
          rows={s.regions.filter(shown).map((r) => ({ id: r.id, cells: [r.code, r.name, s.geographies.find((g) => g.id === r.geography_id)?.name ?? "—", approverNames(r) || "None: Administrator approves", <StatusBadge key="s" value={r.is_active ? "Active" : "Inactive"} />], edit: () => setEditing({ kind: "region", row: r }), history: () => setHistoryOf({ type: "region", id: r.id, label: r.name }) }))}
          admin={admin}
        />
      ) : null}
      {tab === "classifications" ? (
        <ClassificationPanel structure={s} admin={admin} onEdit={(c) => setEditing({ kind: "classification", row: c })} />
      ) : null}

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

const approverNames = (r: Region) => r.approvers.map((a) => (a.is_active ? a.full_name : `${a.full_name} (inactive)`)).join(", ");

const regionNames = (s: SalesStructure, geographyId: string) =>
  s.regions.filter((r) => r.geography_id === geographyId && r.is_active).map((r) => r.name).join(", ");

function Table({ head, rows, admin }: { head: string[]; rows: { id: string; cells: React.ReactNode[]; edit: () => void; history: () => void }[]; admin: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-table-border bg-surface">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            {head.map((h) => <th key={h} className="px-3 py-3">{h}</th>)}
            {admin ? <th className="px-3 py-3 text-right">Actions</th> : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-table-divider">
          {rows.length === 0 ? <tr><td colSpan={head.length + 1} className="px-3 py-6 text-center text-ink-muted">Nothing configured yet.</td></tr> : null}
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

function GeoDrawer({ kind, row, structure, onClose }: { kind: "geography" | "region"; row: Geography | Region | null; structure: SalesStructure; onClose: () => void }) {
  const saveGeo = useSaveGeography();
  const saveRegion = useSaveRegion();
  const callbacks = useDrawerSave();
  const [d, setD] = React.useState({
    code: row?.code ?? "", name: row?.name ?? "", description: row?.description ?? "",
    is_active: row?.is_active ?? true, geography_id: (row as Region | null)?.geography_id ?? structure.geographies[0]?.id ?? "",
  });
  // Account approvers of the region (decision 2026-12-11): any active user, one or more; none = Administrator.
  const [approvers, setApprovers] = React.useState<RegionApprover[]>((row as Region | null)?.approvers ?? []);
  const [adding, setAdding] = React.useState<string | null>(null);
  const addApprover = (id: string | null) => {
    setAdding(null);
    if (id && !approvers.some((a) => a.user_id === id)) setApprovers([...approvers, { user_id: id, full_name: "", is_active: true }]);
  };
  const label = kind === "geography" ? "Geography" : "Region";
  const submit = () => {
    const base = { id: row?.id, code: d.code, name: d.name, description: d.description || null, is_active: d.is_active };
    if (kind === "geography") saveGeo.mutate(base, callbacks(onClose, "Geography saved."));
    else saveRegion.mutate({ ...base, geography_id: d.geography_id, approver_ids: approvers.map((a) => a.user_id) }, callbacks(onClose, "Region saved."));
  };
  return (
    <FormDrawer title={row ? `Edit ${row.name}` : `New ${label.toLowerCase()}`} description="Changes are audited." onClose={onClose} pending={saveGeo.isPending || saveRegion.isPending} onSubmit={submit}>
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
        <Field label="Status"><label className="flex h-11 items-center gap-2 text-sm"><Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active</label></Field>
        <Field label="Description" htmlFor="geo-desc" className="col-span-2"><Input id="geo-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
      </Section>
      {kind === "region" ? (
        <Section title="Account approvers" note="They approve, send back and manage this region's accounts. With none, an Administrator approves.">
          <Field label="Add an approver" className="col-span-2">
            <ResourcePicker value={adding} onChange={addApprover} placeholder="Search people…" />
          </Field>
          <div className="col-span-2 flex flex-wrap gap-1.5">
            {approvers.length === 0 ? <p className="text-sm text-ink-muted">No approvers.</p> : null}
            {approvers.map((a) => (
              <span key={a.user_id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft py-1 pr-1 pl-2.5 text-xs font-medium text-brand">
                <ApproverName approver={a} />
                <button
                  type="button"
                  aria-label="Remove approver"
                  className="grid size-5 place-items-center rounded-full hover:bg-brand-wash"
                  onClick={() => setApprovers(approvers.filter((x) => x.user_id !== a.user_id))}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        </Section>
      ) : null}
    </FormDrawer>
  );
}

/** A just-added approver has no name yet: look it up. */
function ApproverName({ approver: a }: { approver: RegionApprover }) {
  const users = useUsersByIds(a.full_name ? [] : [a.user_id]);
  const name = a.full_name || users.data?.[0]?.full_name || "…";
  return <>{a.is_active ? name : `${name} (inactive)`}</>;
}

function ClassificationDrawer({ row, structure, onClose }: { row: Classification | null; structure: SalesStructure; onClose: () => void }) {
  const save = useSaveClassification();
  const callbacks = useDrawerSave();
  const [d, setD] = React.useState({ code: row?.code ?? "", name: row?.name ?? "", description: row?.description ?? "", is_mandatory: row?.is_mandatory ?? false, depends_on_id: row?.depends_on_id ?? "", is_active: row?.is_active ?? true, capture_level: row?.capture_level ?? ("Header" as ClassificationLevel), type_options: row?.type_options ?? "" });
  const builtIn = !!row?.is_system;
  return (
    <FormDrawer
      title={row ? `Edit ${row.name}` : "New classification"}
      description="New classifications appear in Opportunity forms, filters, targets and reports without code changes."
      onClose={onClose}
      pending={save.isPending}
      onSubmit={() => save.mutate({ id: row?.id, ...d, description: d.description || null, depends_on_id: d.depends_on_id || null, type_options: d.type_options.trim() || null }, callbacks(onClose, "Classification saved."))}
    >
      <Section title="Classification">
        <Field label="Classification Code" htmlFor="cls-code" required><Input id="cls-code" className="h-11" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} /></Field>
        <Field label="Classification Name" htmlFor="cls-name" required><Input id="cls-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <Field label="Values filtered by" htmlFor="cls-dep" hint="Optional: limits this classification's values by the chosen parent value.">
          <NativeSelect id="cls-dep" value={d.depends_on_id} onChange={(e) => setD({ ...d, depends_on_id: e.target.value })}>
            <option value="">No relationship</option>
            {structure.classifications.filter((c) => c.id !== row?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </Field>
        <Field
          label="Captured on"
          htmlFor="cls-level"
          hint={builtIn ? "Always on the opportunity line: it has its own field there." : "Header: once per opportunity. Opportunity Line Item: on each line, so values can differ line by line."}
        >
          <NativeSelect id="cls-level" value={builtIn ? "Opportunity Line Item" : d.capture_level} disabled={builtIn} onChange={(e) => setD({ ...d, capture_level: e.target.value as ClassificationLevel })}>
            {CLASSIFICATION_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Type values" htmlFor="cls-types" hint="Optional, comma separated, e.g. IP, 3rd Party. When set, every value needs a Type (chosen in this screen only).">
          <Input id="cls-types" className="h-11" placeholder="IP, 3rd Party" value={d.type_options} onChange={(e) => setD({ ...d, type_options: e.target.value })} />
        </Field>
        <Field label="Options">
          <div className="flex flex-col gap-1 text-sm">
            <label className="flex items-center gap-2"><Checkbox checked={d.is_mandatory} onCheckedChange={(v) => setD({ ...d, is_mandatory: v === true })} /> Mandatory on Opportunities</label>
            <label className="flex items-center gap-2"><Checkbox checked={d.is_active} onCheckedChange={(v) => setD({ ...d, is_active: v === true })} /> Active</label>
          </div>
        </Field>
        <Field label="Description" htmlFor="cls-desc" className="col-span-2"><Input id="cls-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
      </Section>
    </FormDrawer>
  );
}
