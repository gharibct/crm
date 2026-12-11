"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Search } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { FormDrawer, useDrawerSave, useRequired } from "@/components/forms/form-drawer";
import { Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { PagedGrid } from "@/components/forms/paged-grid";
import { StatusBadge } from "@/components/forms/status-badge";
import { ListDetail } from "@/components/shared/list-detail";
import { PillTabs } from "@/components/shared/glass-kit";
import { Card, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import {
  LOOKUP_CATEGORIES,
  LOOKUP_LABELS,
  MAIN_STATUSES,
  lookupLabel,
  lookupsOf,
  stagesOf,
  useConfig,
  useCreateCurrency,
  useCreateFinancialYear,
  useCreateLookup,
  useCreateSubStage,
  useReorderSubStages,
  useUpdateCurrency,
  useUpdateFinancialYear,
  useUpdateLookup,
  useUpdateSettings,
  useUpdateSubStage,
  type ConfigBundle,
  type Currency,
  type FinancialYear,
  type FunnelCode,
  type Lookup,
  type LookupCategory,
  type MainStatus,
  type SubStage,
} from "@/lib/api/config";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

/** Administration & Configuration, laid out like Sales Classifications (decision 2026-11-23): list + detail
 *  where there are several groups (sub-stages by Main Status, configurable lists by category), read-only
 *  paginated grids that never scroll, and every add / edit in a right drawer. Designed by dev
 *  (docs/UI_REDESIGN.md). */
type Tab = "stages" | "lists" | "years" | "settings";
const OPEN_FUNNEL_CODES: FunnelCode[] = ["L3", "L2", "L1"];
// The filter toolbar inside a card (search + status + add): 65px, passed to PagedGrid as `extra`.
const TOOLBAR_PX = 65;

export function AdminView() {
  const config = useConfig();
  const [tab, setTab] = React.useState<Tab>("stages");
  if (config.isError)
    return (
      <ScreenState>
        <QueryErrorState error={config.error} onRetry={() => config.refetch()} />
      </ScreenState>
    );
  if (config.isPending)
    return (
      <ScreenState>
        <LoadingState />
      </ScreenState>
    );
  const cfg = config.data;
  return (
    <PageShell
      crumbs={[{ label: "Setup" }, { label: "Administration" }]}
      title="Administration & Configuration"
      subtitle="Changes apply immediately to forms, filters and reports. Values are deactivated, never deleted, so history is kept. Geographies, regions, teams and classifications live under Sales Structure."
    >
      <PillTabs<Tab>
        label="Configuration areas"
        className="mb-4"
        tabs={[
          { key: "stages", label: "Sub-Stages & probabilities", count: cfg.sub_stages.length },
          { key: "lists", label: "Configurable lists", count: LOOKUP_CATEGORIES.length },
          { key: "years", label: "Financial years", count: cfg.financial_years.length },
          { key: "settings", label: "Currencies & settings" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "stages" ? <Stages cfg={cfg} /> : null}
      {tab === "lists" ? <Lists cfg={cfg} /> : null}
      {tab === "years" ? <Years cfg={cfg} /> : null}
      {tab === "settings" ? <Settings cfg={cfg} /> : null}
    </PageShell>
  );
}

// --- Shared bits -------------------------------------------------------------------

function useRun() {
  const banner = usePageBanner();
  return (p: Promise<unknown>, ok: string) =>
    p.then(
      () => banner.showSuccess(ok),
      (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save the change."),
    );
}

function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon" aria-label={`Edit ${label}`} onClick={onClick}>
      <Pencil className="size-4" />
    </Button>
  );
}

const statusCell = (active: boolean) => <StatusBadge value={active ? "Active" : "Inactive"} />;
const activeText = (active: boolean) => (active ? "Active" : "Inactive");
const nameCell = (name: string, active: boolean, title?: string | null) => (
  <span className={cn("block truncate", active ? "text-ink" : "text-ink-muted")} title={title ?? undefined}>
    {name}
  </span>
);

function SearchStatusToolbar({
  search,
  onSearch,
  placeholder,
  status,
  onStatus,
  addLabel,
  onAdd,
}: {
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  status: "" | "active" | "inactive";
  onStatus: (v: "" | "active" | "inactive") => void;
  addLabel: string;
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-5 py-3">
      <label className="relative flex h-10 min-w-48 flex-1 items-center">
        <Search className="pointer-events-none absolute left-3 size-4 text-ink-muted" aria-hidden />
        <Input type="search" aria-label={placeholder} placeholder={placeholder} className="pl-9" value={search} onChange={(e) => onSearch(e.target.value)} />
      </label>
      <NativeSelect aria-label="Status" wrapperClassName="w-36" value={status} onChange={(e) => onStatus(e.target.value as "" | "active" | "inactive")}>
        <option value="">Status [All]</option>
        <option value="active">Active</option>
        <option value="inactive">Inactive</option>
      </NativeSelect>
      <Button onClick={onAdd}>
        <Plus className="size-4" /> {addLabel}
      </Button>
    </div>
  );
}

function ActiveField({ checked, onChange, disabled, hint }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string }) {
  return (
    <Field label="Status" hint={hint}>
      <label className="flex h-11 items-center gap-2 text-sm">
        <Checkbox checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} /> Active
      </label>
    </Field>
  );
}

// --- Sub-stages ----------------------------------------------------------------------

const MANDATORY_FLAGS = [
  ["close_date_required", "Expected close date"],
  ["business_category_required", "Business category"],
  ["line_items_required", "Line items"],
] as const;
const TERMINAL = new Set(["Closed Won", "Closed Lost"]);

/** Sub-Stages of the Lead and Opportunity modules: name, sequence, default probability, funnel code
 *  (Opportunity), active, fields mandatory from that sub-stage on, and the suggested activity purpose. */
function Stages({ cfg }: { cfg: ConfigBundle }) {
  const [status, setStatus] = React.useState<MainStatus>("Lead");
  return (
    <ListDetail
      label="Modules"
      selectedId={status}
      onSelect={(id) => setStatus(id as MainStatus)}
      items={MAIN_STATUSES.map((s) => {
        const all = stagesOf(cfg, s, { includeInactive: true });
        return { id: s, label: s, meta: `${all.filter((x) => x.is_active).length} active`, count: all.length };
      })}
    >
      <StageDetail key={status} cfg={cfg} status={status} />
    </ListDetail>
  );
}

function StageDetail({ cfg, status }: { cfg: ConfigBundle; status: MainStatus }) {
  const reorder = useReorderSubStages();
  const run = useRun();
  const [editing, setEditing] = React.useState<SubStage | "new" | null>(null);
  const stages = stagesOf(cfg, status, { includeInactive: true });
  const openIds = stages.filter((s) => s.stage_type === "open").map((s) => s.id);
  const opp = status === "Opportunity";
  const move = (id: string, dir: -1 | 1) => {
    const ids = [...openIds];
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(reorder.mutateAsync(ids), "Order saved.");
  };

  return (
    <Card
      title={`${status} sub-stages`}
      subtitle={
        opp
          ? "Closed Won / Closed Lost are terminal. Funnel codes: L3 early, L2 proposal, L1 negotiation / contract; L0 / L0-X won, Lost."
          : "Default probabilities apply on the next stage change."
      }
      actions={
        <div className="flex gap-2">
          <ExportButton
            size="sm"
            title={`${status} sub-stages`}
            columns={[
              { header: "Sub-Stage", value: (s: SubStage) => s.name },
              { header: "Default probability %", value: (s) => s.probability },
              { header: "Funnel code", value: (s) => s.funnel_code },
              { header: "Mandatory from here", value: (s) => MANDATORY_FLAGS.filter(([k]) => s[k]).map(([, l]) => l).join(", ") },
              { header: "Suggested activity purpose", value: (s) => (s.activity_purpose_id ? lookupLabel(cfg, s.activity_purpose_id) : "") },
              { header: "Status", value: (s) => activeText(s.is_active) },
            ]}
            rows={() => stages}
            disabled={!stages.length}
          />
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="size-3.5" /> Add sub-stage
          </Button>
        </div>
      }
      bodyClassName="p-0"
    >
      <PagedGrid
        rows={stages}
        rowKey={(s) => s.id}
        empty="No sub-stages yet."
        minWidth={opp ? "min-w-[920px]" : "min-w-[640px]"}
        columns={[
          {
            key: "order",
            header: "Order",
            width: "w-20",
            cell: (s) => {
              if (s.stage_type !== "open") return <span className="text-xs text-ink-muted">terminal</span>;
              const i = openIds.indexOf(s.id);
              return (
                <span className="flex items-center gap-0.5">
                  <Button variant="ghost" size="icon" className="size-7" aria-label={`Move ${s.name} up`} disabled={i === 0 || reorder.isPending} onClick={() => move(s.id, -1)}>
                    <ArrowUp className="size-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-7" aria-label={`Move ${s.name} down`} disabled={i === openIds.length - 1 || reorder.isPending} onClick={() => move(s.id, 1)}>
                    <ArrowDown className="size-3.5" />
                  </Button>
                </span>
              );
            },
          },
          { key: "name", header: "Sub-Stage", cell: (s) => nameCell(s.name, s.is_active, s.description) },
          { key: "prob", header: "Default probability", width: "w-36", className: "tabular-nums", cell: (s) => `${s.probability}%` },
          ...(opp
            ? [
                { key: "funnel", header: "Funnel code", width: "w-28", className: "font-semibold", cell: (s: SubStage) => s.funnel_code ?? "—" },
                {
                  key: "mandatory",
                  header: "Mandatory from here",
                  width: "w-56",
                  cell: (s: SubStage) => {
                    const on = MANDATORY_FLAGS.filter(([k]) => s[k]).map(([, l]) => l);
                    return <span className="block truncate text-ink-muted" title={on.join(", ")}>{on.join(", ") || "—"}</span>;
                  },
                },
              ]
            : []),
          {
            key: "purpose",
            header: "Suggested activity purpose",
            width: "w-52",
            cell: (s) => <span className="block truncate text-ink-muted">{s.activity_purpose_id ? lookupLabel(cfg, s.activity_purpose_id) : "—"}</span>,
          },
          { key: "status", header: "Status", width: "w-28", cell: (s) => statusCell(s.is_active) },
          { key: "actions", header: "Actions", width: "w-20", align: "right", cell: (s) => <EditButton label={s.name} onClick={() => setEditing(s)} /> },
        ]}
      />
      {editing ? <StageDrawer cfg={cfg} status={status} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

function StageDrawer({ cfg, status, row, onClose }: { cfg: ConfigBundle; status: MainStatus; row: SubStage | null; onClose: () => void }) {
  const create = useCreateSubStage();
  const update = useUpdateSubStage();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const opp = status === "Opportunity";
  const type = row?.stage_type ?? "open";
  const [d, setD] = React.useState({
    name: row?.name ?? "",
    description: row?.description ?? "",
    probability: String(row?.probability ?? 10),
    funnel_code: (row?.funnel_code ?? "L3") as FunnelCode,
    close_date_required: row?.close_date_required ?? false,
    business_category_required: row?.business_category_required ?? false,
    line_items_required: row?.line_items_required ?? false,
    activity_purpose_id: row?.activity_purpose_id ?? "",
    is_active: row?.is_active ?? true,
  });
  const purposes = lookupsOf(cfg, "ACTIVITY_PURPOSE", true).filter((l) => l.is_active || l.id === row?.activity_purpose_id);
  const submit = () => {
    const p = Number(d.probability);
    const ok = check({
      "stage-name": d.name.trim() ? undefined : "Enter a name.",
      "stage-prob": d.probability !== "" && Number.isInteger(p) && p >= 0 && p <= 100 ? undefined : "Enter a whole number from 0 to 100.",
    });
    if (!ok) return;
    const flags = opp && type !== "lost" ? { close_date_required: d.close_date_required, business_category_required: d.business_category_required, line_items_required: d.line_items_required } : {};
    const base = { name: d.name.trim(), description: d.description.trim() || null, probability: p, ...flags };
    const funnel = opp && type === "open" ? { funnel_code: d.funnel_code } : {};
    if (row) {
      update.mutate(
        { id: row.id, ...base, ...funnel, ...(type !== "lost" ? { activity_purpose_id: d.activity_purpose_id || null } : {}), ...(TERMINAL.has(row.name) ? {} : { is_active: d.is_active }) },
        callbacks(onClose, "Sub-stage saved. A new default probability applies on the next stage change."),
      );
    } else {
      create.mutate({ main_status: status, ...base, funnel_code: opp ? d.funnel_code : null }, callbacks(onClose, "Sub-stage added."));
    }
  };
  return (
    <FormDrawer
      title={row ? `Edit ${row.name}` : `New ${status} sub-stage`}
      description={row ? undefined : "New sub-stages are open stages, added at the end of the sequence; reorder them from the grid."}
      onClose={onClose}
      pending={create.isPending || update.isPending}
      onSubmit={submit}
    >
      <Section title="Sub-stage">
        <Field label="Name" htmlFor="stage-name" required error={errors["stage-name"]}>
          <Input id="stage-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        <Field label="Default probability (%)" htmlFor="stage-prob" required error={errors["stage-prob"]}>
          <Input id="stage-prob" type="number" min={0} max={100} className="h-11" value={d.probability} onChange={(e) => setD({ ...d, probability: e.target.value })} />
        </Field>
        {opp && type === "open" ? (
          <Field label="Funnel code" htmlFor="stage-funnel">
            <NativeSelect id="stage-funnel" value={d.funnel_code} onChange={(e) => setD({ ...d, funnel_code: e.target.value as FunnelCode })}>
              {OPEN_FUNNEL_CODES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}
        {row ? (
          <ActiveField
            checked={d.is_active}
            onChange={(v) => setD({ ...d, is_active: v })}
            disabled={TERMINAL.has(row.name)}
            hint={TERMINAL.has(row.name) ? "Closed Won and Closed Lost are always active." : undefined}
          />
        ) : null}
        {row && type !== "lost" ? (
          <Field label="Suggested activity purpose" htmlFor="stage-purpose" hint="Pre-selected when someone logs an activity on an opportunity in this sub-stage.">
            <NativeSelect id="stage-purpose" value={d.activity_purpose_id} onChange={(e) => setD({ ...d, activity_purpose_id: e.target.value })}>
              <option value="">None</option>
              {purposes.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}
        <Field label="Description" htmlFor="stage-desc" className="col-span-2">
          <Input id="stage-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
        {opp && type !== "lost" ? (
          <Field label="Mandatory from this sub-stage on" className="col-span-2">
            <div className="flex flex-col gap-2 text-sm">
              {MANDATORY_FLAGS.map(([key, label]) => (
                <label key={key} className="flex items-center gap-2">
                  <Checkbox checked={d[key]} onCheckedChange={(v) => setD({ ...d, [key]: v === true })} /> {label}
                </label>
              ))}
            </div>
          </Field>
        ) : null}
      </Section>
    </FormDrawer>
  );
}

// --- Configurable lists ----------------------------------------------------------------

const LIST_NOTES: Partial<Record<LookupCategory, string>> = {
  ACTIVITY_TYPE: "Interaction types update an account's Last Interaction Date (internal meetings do not).",
  CONTACT_ROLE: "An Approved account with no Active contact in a key role is flagged on Contacts.",
};
// The yes/no flag a category carries, shown as a grid column and a drawer checkbox.
const LIST_FLAG: Partial<Record<LookupCategory, { key: "is_interaction" | "is_key_role"; header: string; label: string }>> = {
  ACTIVITY_TYPE: { key: "is_interaction", header: "Interaction", label: "Counts as a customer interaction" },
  CONTACT_ROLE: { key: "is_key_role", header: "Key role", label: "Key role" },
};

function Lists({ cfg }: { cfg: ConfigBundle }) {
  const [category, setCategory] = React.useState<LookupCategory>(LOOKUP_CATEGORIES[0]);
  return (
    <ListDetail
      label="Configurable lists"
      selectedId={category}
      onSelect={(id) => setCategory(id as LookupCategory)}
      items={LOOKUP_CATEGORIES.map((c) => {
        const rows = lookupsOf(cfg, c, true);
        return { id: c, label: LOOKUP_LABELS[c], meta: `${rows.filter((r) => r.is_active).length} active`, count: rows.length };
      })}
    >
      <ListDetailCard key={category} cfg={cfg} category={category} />
    </ListDetail>
  );
}

function ListDetailCard({ cfg, category }: { cfg: ConfigBundle; category: LookupCategory }) {
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState<"" | "active" | "inactive">("");
  const [editing, setEditing] = React.useState<Lookup | "new" | null>(null);
  const all = lookupsOf(cfg, category, true);
  const flag = LIST_FLAG[category];
  const term = search.trim().toLowerCase();
  const rows = all.filter((l) => (!term || l.label.toLowerCase().includes(term)) && (!status || (status === "active") === l.is_active));
  const label = LOOKUP_LABELS[category];

  return (
    <Card
      title={label}
      subtitle={[LIST_NOTES[category], `${all.filter((l) => l.is_active).length} active of ${all.length}`].filter(Boolean).join(" · ")}
      actions={
        <ExportButton
          size="sm"
          title={label}
          columns={[
            { header: "Label", value: (l: Lookup) => l.label },
            { header: "Description", value: (l) => l.description },
            ...(flag ? [{ header: flag.header, value: (l: Lookup) => (l[flag.key] ? "Yes" : "No") }] : []),
            { header: "Status", value: (l) => activeText(l.is_active) },
          ]}
          rows={() => rows}
          disabled={!rows.length}
        />
      }
      bodyClassName="p-0"
    >
      <SearchStatusToolbar
        search={search}
        onSearch={setSearch}
        placeholder={`Search ${all.length} values`}
        status={status}
        onStatus={setStatus}
        addLabel="Add value"
        onAdd={() => setEditing("new")}
      />
      <PagedGrid
        rows={rows}
        rowKey={(l) => l.id}
        empty={all.length ? "No values match." : "No values yet."}
        extra={TOOLBAR_PX}
        resetKey={`${term}|${status}`}
        minWidth="min-w-[520px]"
        columns={[
          { key: "label", header: "Label", cell: (l) => nameCell(l.label, l.is_active, l.description) },
          ...(flag ? [{ key: "flag", header: flag.header, width: "w-32", cell: (l: Lookup) => (l[flag.key] ? "Yes" : "No") }] : []),
          { key: "status", header: "Status", width: "w-28", cell: (l) => statusCell(l.is_active) },
          { key: "actions", header: "Actions", width: "w-20", align: "right", cell: (l) => <EditButton label={l.label} onClick={() => setEditing(l)} /> },
        ]}
      />
      {editing ? <LookupDrawer category={category} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

function LookupDrawer({ category, row, onClose }: { category: LookupCategory; row: Lookup | null; onClose: () => void }) {
  const create = useCreateLookup();
  const update = useUpdateLookup();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const flag = LIST_FLAG[category];
  const [d, setD] = React.useState({
    label: row?.label ?? "",
    description: row?.description ?? "",
    is_active: row?.is_active ?? true,
    // New activity types count as interactions unless unticked (the previous add box did the same).
    flag: row ? (flag ? row[flag.key] : false) : category === "ACTIVITY_TYPE",
  });
  const submit = () => {
    if (!check({ "lookup-label": d.label.trim() ? undefined : "Enter a label." })) return;
    const body = { label: d.label.trim(), description: d.description.trim() || null, ...(flag ? { [flag.key]: d.flag } : {}) };
    if (row) update.mutate({ id: row.id, ...body, is_active: d.is_active }, callbacks(onClose, "Saved. Existing records show the new label."));
    else create.mutate({ category, ...body }, callbacks(onClose, `Added “${body.label}”.`));
  };
  return (
    <FormDrawer
      title={row ? `Edit ${row.label}` : `New ${LOOKUP_LABELS[category].toLowerCase()} value`}
      description={LIST_NOTES[category] ?? "Values are deactivated, never deleted, so history is kept."}
      onClose={onClose}
      pending={create.isPending || update.isPending}
      onSubmit={submit}
    >
      <Section title="Value">
        <Field label="Label" htmlFor="lookup-label" required error={errors["lookup-label"]}>
          <Input id="lookup-label" className="h-11" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} />
        </Field>
        {row ? <ActiveField checked={d.is_active} onChange={(v) => setD({ ...d, is_active: v })} /> : null}
        {flag ? (
          <Field label={flag.header}>
            <label className="flex h-11 items-center gap-2 text-sm">
              <Checkbox checked={d.flag} onCheckedChange={(v) => setD({ ...d, flag: v === true })} /> {flag.label}
            </label>
          </Field>
        ) : null}
        <Field label="Description" htmlFor="lookup-desc" className="col-span-2">
          <Input id="lookup-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
      </Section>
    </FormDrawer>
  );
}

// --- Financial years -------------------------------------------------------------------

function Years({ cfg }: { cfg: ConfigBundle }) {
  const settings = useUpdateSettings();
  const run = useRun();
  const [editing, setEditing] = React.useState<FinancialYear | "new" | null>(null);
  return (
    <Card
      title="Financial years"
      subtitle="Quarters are four consecutive three-month periods from the start date. The current year drives dashboards and targets."
      actions={
        <div className="flex gap-2">
          <ExportButton
            size="sm"
            title="Financial years"
            columns={[
              { header: "Label", value: (y: FinancialYear) => y.label },
              { header: "Start", value: (y) => y.start_date },
              { header: "End", value: (y) => y.end_date },
              { header: "Status", value: (y) => activeText(y.is_active) },
              { header: "Current", value: (y) => (cfg.settings.current_fy_id === y.id ? "Yes" : "No") },
            ]}
            rows={() => cfg.financial_years}
            disabled={!cfg.financial_years.length}
          />
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="size-3.5" /> Add financial year
          </Button>
        </div>
      }
      bodyClassName="p-0"
    >
      <PagedGrid
        rows={cfg.financial_years}
        rowKey={(f) => f.id}
        empty="No financial years yet."
        columns={[
          { key: "label", header: "Label", cell: (f) => <span className="font-semibold">{nameCell(f.label, f.is_active)}</span> },
          { key: "start", header: "Start", width: "w-36", cell: (f) => formatDayMonYear(f.start_date) },
          { key: "end", header: "End", width: "w-36", cell: (f) => formatDayMonYear(f.end_date) },
          { key: "status", header: "Status", width: "w-28", cell: (f) => statusCell(f.is_active) },
          {
            key: "current",
            header: "Current",
            width: "w-32",
            cell: (f) =>
              cfg.settings.current_fy_id === f.id ? (
                <StatusBadge value="Current" />
              ) : (
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto px-0"
                  disabled={settings.isPending}
                  onClick={() => run(settings.mutateAsync({ current_fy_id: f.id }), `${f.label} set as current.`)}
                >
                  Set current
                </Button>
              ),
          },
          { key: "actions", header: "Actions", width: "w-20", align: "right", cell: (f) => <EditButton label={f.label} onClick={() => setEditing(f)} /> },
        ]}
      />
      {editing ? <YearDrawer row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

function YearDrawer({ row, onClose }: { row: FinancialYear | null; onClose: () => void }) {
  const create = useCreateFinancialYear();
  const update = useUpdateFinancialYear();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const [d, setD] = React.useState({ label: row?.label ?? "", start_date: row?.start_date ?? "", end_date: row?.end_date ?? "", is_active: row?.is_active ?? true });
  const submit = () => {
    const ok = check({
      "fy-label": d.label.trim() ? undefined : "Enter a label.",
      "fy-start": d.start_date ? undefined : "Choose the start date.",
      "fy-end": !d.end_date ? "Choose the end date." : d.start_date && d.end_date <= d.start_date ? "The end date must be after the start date." : undefined,
    });
    if (!ok) return;
    const body = { label: d.label.trim(), start_date: d.start_date, end_date: d.end_date };
    if (row) update.mutate({ id: row.id, ...body, is_active: d.is_active }, callbacks(onClose, "Financial year saved."));
    else create.mutate(body, callbacks(onClose, "Financial year added."));
  };
  return (
    <FormDrawer
      title={row ? `Edit ${row.label}` : "New financial year"}
      description="Quarters are four consecutive three-month periods from the start date."
      onClose={onClose}
      pending={create.isPending || update.isPending}
      onSubmit={submit}
    >
      <Section title="Financial year">
        <Field label="Label" htmlFor="fy-label" required error={errors["fy-label"]}>
          <Input id="fy-label" className="h-11" placeholder="FY28-29" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} />
        </Field>
        {row ? <ActiveField checked={d.is_active} onChange={(v) => setD({ ...d, is_active: v })} /> : <div />}
        <Field label="Start" htmlFor="fy-start" required error={errors["fy-start"]}>
          <Input id="fy-start" type="date" className="h-11" value={d.start_date} onChange={(e) => setD({ ...d, start_date: e.target.value })} />
        </Field>
        <Field label="End" htmlFor="fy-end" required error={errors["fy-end"]}>
          <Input id="fy-end" type="date" className="h-11" value={d.end_date} onChange={(e) => setD({ ...d, end_date: e.target.value })} />
        </Field>
      </Section>
    </FormDrawer>
  );
}

// --- Currencies & settings ---------------------------------------------------------------

function Settings({ cfg }: { cfg: ConfigBundle }) {
  const [editingSettings, setEditingSettings] = React.useState(false);
  const [editing, setEditing] = React.useState<Currency | "new" | null>(null);
  const s = cfg.settings;
  const rows: [string, string, string?][] = [
    ["Company name", s.company_name],
    ["Reporting currency", s.reporting_currency],
    ["Inactivity threshold", `${s.engagement_inactivity_months} months`, "No qualifying interaction and no open order for this long makes an account Dormant."],
    ["Account stale after", `${s.account_stale_days} days`, "An Approved account with no customer interaction for longer than this needs attention."],
  ];
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <Card
        title="Application settings"
        actions={
          <Button variant="outline" size="sm" onClick={() => setEditingSettings(true)}>
            <Pencil className="size-3.5" /> Edit
          </Button>
        }
      >
        <dl className="divide-y divide-line-soft text-sm">
          {rows.map(([label, value, hint]) => (
            <div key={label} className="grid gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[14rem_minmax(0,1fr)]">
              <dt className="text-ink-muted">{label}</dt>
              <dd>
                <span className="font-medium text-ink">{value}</span>
                {hint ? <span className="block text-xs text-ink-muted">{hint}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card
        title="Currencies & exchange rates"
        subtitle={`All dashboard, report, target and Customer Value figures are in ${s.reporting_currency}. Rate = USD per 1 unit. A changed rate applies to new records only; saved leads, opportunities and orders keep theirs.`}
        actions={
          <div className="flex gap-2">
            <ExportButton
              size="sm"
              title="Currencies"
              columns={[
                { header: "Code", value: (c: Currency) => c.code },
                { header: "Symbol", value: (c) => c.symbol },
                { header: "USD per unit", value: (c) => c.rate_to_usd },
                { header: "Status", value: (c) => activeText(c.is_active) },
              ]}
              rows={() => cfg.currencies}
              disabled={!cfg.currencies.length}
            />
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-3.5" /> Add currency
            </Button>
          </div>
        }
        bodyClassName="p-0"
      >
        <PagedGrid
          rows={cfg.currencies}
          rowKey={(c) => c.id}
          empty="No currencies yet."
          minWidth="min-w-[480px]"
          columns={[
            { key: "code", header: "Code", width: "w-24", className: "font-semibold", cell: (c) => nameCell(c.code, c.is_active) },
            { key: "symbol", header: "Symbol", width: "w-24", cell: (c) => c.symbol },
            { key: "rate", header: "USD per unit", className: "tabular-nums", cell: (c) => c.rate_to_usd },
            { key: "status", header: "Status", width: "w-28", cell: (c) => statusCell(c.is_active) },
            { key: "actions", header: "Actions", width: "w-20", align: "right", cell: (c) => <EditButton label={c.code} onClick={() => setEditing(c)} /> },
          ]}
        />
      </Card>
      {editingSettings ? <SettingsDrawer cfg={cfg} onClose={() => setEditingSettings(false)} /> : null}
      {editing ? <CurrencyDrawer reporting={s.reporting_currency} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function SettingsDrawer({ cfg, onClose }: { cfg: ConfigBundle; onClose: () => void }) {
  const save = useUpdateSettings();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const s = cfg.settings;
  const [d, setD] = React.useState({
    company_name: s.company_name,
    months: String(s.engagement_inactivity_months),
    stale: String(s.account_stale_days),
  });
  const inRange = (v: string, max: number) => (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= max ? undefined : `Enter a whole number from 1 to ${max}.`);
  const submit = () => {
    const ok = check({
      "set-company": d.company_name.trim() ? undefined : "Enter the company name.",
      "set-months": inRange(d.months, 60),
      "set-stale": inRange(d.stale, 365),
    });
    if (!ok) return;
    save.mutate(
      {
        company_name: d.company_name.trim(),
        engagement_inactivity_months: Number(d.months),
        account_stale_days: Number(d.stale),
      },
      callbacks(onClose, "Settings saved."),
    );
  };
  return (
    <FormDrawer title="Application settings" description="Changes apply immediately across CRM." onClose={onClose} pending={save.isPending} onSubmit={submit}>
      <Section title="General">
        <Field label="Company name" htmlFor="set-company" required error={errors["set-company"]} className="col-span-2">
          <Input id="set-company" className="h-11" value={d.company_name} onChange={(e) => setD({ ...d, company_name: e.target.value })} />
        </Field>
        <Field label="Inactivity threshold (months)" htmlFor="set-months" required error={errors["set-months"]} hint="No qualifying interaction and no open order for this long makes an account Dormant.">
          <Input id="set-months" type="number" min={1} max={60} className="h-11" value={d.months} onChange={(e) => setD({ ...d, months: e.target.value })} />
        </Field>
        <Field label="Account stale after (days)" htmlFor="set-stale" required error={errors["set-stale"]} hint="An Approved account with no customer interaction for longer than this needs attention.">
          <Input id="set-stale" type="number" min={1} max={365} className="h-11" value={d.stale} onChange={(e) => setD({ ...d, stale: e.target.value })} />
        </Field>
      </Section>
    </FormDrawer>
  );
}

function CurrencyDrawer({ reporting, row, onClose }: { reporting: string; row: Currency | null; onClose: () => void }) {
  const create = useCreateCurrency();
  const update = useUpdateCurrency();
  const callbacks = useDrawerSave();
  const { errors, check } = useRequired();
  const isReporting = row?.code === reporting;
  const [d, setD] = React.useState({ code: row?.code ?? "", symbol: row?.symbol ?? "", rate: row ? String(row.rate_to_usd) : "", is_active: row?.is_active ?? true });
  const submit = () => {
    const ok = check({
      "cur-code": row || /^[A-Z]{3}$/.test(d.code.trim()) ? undefined : "Enter the three-letter ISO code.",
      "cur-symbol": d.symbol ? undefined : "Enter a symbol.",
      "cur-rate": Number(d.rate) > 0 ? undefined : "Enter a rate above 0.",
    });
    if (!ok) return;
    if (row)
      update.mutate(
        { id: row.id, symbol: d.symbol, ...(isReporting ? {} : { rate_to_usd: Number(d.rate), is_active: d.is_active }) },
        callbacks(onClose, "Currency saved."),
      );
    else create.mutate({ code: d.code.trim(), symbol: d.symbol, rate_to_usd: Number(d.rate) }, callbacks(onClose, "Currency added."));
  };
  return (
    <FormDrawer
      title={row ? `Edit ${row.code}` : "New currency"}
      description={`Rate = USD per 1 unit. Figures are reported in ${reporting}.`}
      onClose={onClose}
      pending={create.isPending || update.isPending}
      onSubmit={submit}
    >
      <Section title="Currency">
        <Field label="Code" htmlFor="cur-code" required={!row} error={errors["cur-code"]} hint={row ? "The code cannot be changed." : undefined}>
          <Input id="cur-code" className="h-11" maxLength={3} disabled={!!row} value={d.code} onChange={(e) => setD({ ...d, code: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Symbol" htmlFor="cur-symbol" required error={errors["cur-symbol"]}>
          <Input id="cur-symbol" className="h-11" maxLength={8} value={d.symbol} onChange={(e) => setD({ ...d, symbol: e.target.value })} />
        </Field>
        <Field label="USD per unit" htmlFor="cur-rate" required error={errors["cur-rate"]} hint={isReporting ? "The reporting currency is fixed at 1." : undefined}>
          <Input id="cur-rate" type="number" step="any" min={0} className="h-11" disabled={isReporting} value={d.rate} onChange={(e) => setD({ ...d, rate: e.target.value })} />
        </Field>
        {row ? (
          <ActiveField
            checked={d.is_active}
            onChange={(v) => setD({ ...d, is_active: v })}
            disabled={isReporting}
            hint={isReporting ? "The reporting currency is always active." : undefined}
          />
        ) : null}
      </Section>
    </FormDrawer>
  );
}
