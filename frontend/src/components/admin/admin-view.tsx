"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { Card, LoadingState, PageShell, ScreenState, StageBadge, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ROLE_CODES, type RoleCode } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import {
  lookupsOf,
  useConfig,
  useCreateCurrency,
  useCreateDimension,
  useCreateDimensionValue,
  useCreateFinancialYear,
  useCreateLookup,
  useCreateStage,
  useReorderDimensionValues,
  useReorderDimensions,
  useReorderStages,
  useUpdateCurrency,
  useUpdateDimension,
  useUpdateDimensionValue,
  useUpdateFinancialYear,
  useUpdateLookup,
  useUpdateSettings,
  useUpdateStage,
  type ConfigBundle,
  type LookupCategory,
  type Stage,
} from "@/lib/api/config";
import { formatDayMonYear } from "@/lib/format-date";
import { ROLE_LABELS } from "@/lib/role-labels";
import { usePageBanner } from "@/stores/page-banner";
import { EditableList } from "./lookup-list";

type Tab = "dimensions" | "stages" | "lists" | "years" | "settings";

export function AdminView() {
  const config = useConfig();
  const [tab, setTab] = React.useState<Tab>("dimensions");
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
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Administration" }]}
      title="Administration"
      subtitle="Configuration changes apply immediately to forms, filters and planning. Values are deactivated, never deleted, so history is kept."
    >
      <Tabs<Tab>
        tabs={[
          { id: "dimensions", label: "Business dimensions" },
          { id: "stages", label: "Opportunity stages" },
          { id: "lists", label: "Dropdown lists" },
          { id: "years", label: "Financial years" },
          { id: "settings", label: "Currencies & settings" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "dimensions" ? <Dimensions cfg={cfg} /> : null}
      {tab === "stages" ? <Stages cfg={cfg} /> : null}
      {tab === "lists" ? <Lists cfg={cfg} /> : null}
      {tab === "years" ? <Years cfg={cfg} /> : null}
      {tab === "settings" ? <Settings cfg={cfg} /> : null}
    </PageShell>
  );
}

function useRun() {
  const banner = usePageBanner();
  return (p: Promise<unknown>, ok: string) =>
    p.then(
      () => banner.showSuccess(ok),
      (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save the change.")
    );
}

function Dimensions({ cfg }: { cfg: ConfigBundle }) {
  const [selected, setSelected] = React.useState(cfg.dimensions[0]?.id ?? "");
  const [newName, setNewName] = React.useState("");
  const [newValues, setNewValues] = React.useState("");
  const createDim = useCreateDimension();
  const updateDim = useUpdateDimension();
  const reorderDims = useReorderDimensions();
  const createValue = useCreateDimensionValue();
  const updateValue = useUpdateDimensionValue();
  const reorderValues = useReorderDimensionValues();
  const run = useRun();
  const dim = cfg.dimensions.find((d) => d.id === selected) ?? cfg.dimensions[0];
  const ids = cfg.dimensions.map((d) => d.id);
  const move = (i: number, dir: -1 | 1) => {
    const next = [...ids];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    run(reorderDims.mutateAsync(next), "Order saved.");
  };

  return (
    <div className="grid gap-6 xl:grid-cols-12">
      <Card title="Dimensions" className="xl:col-span-4" bodyClassName="p-2">
        {cfg.dimensions.map((d, i) => (
          <div key={d.id} className={`flex items-center gap-1 rounded-lg px-2 py-1.5 ${dim?.id === d.id ? "bg-[#E8F2FC]" : "hover:bg-slate-50"}`}>
            <div className="flex flex-col">
              <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="text-slate-400 disabled:opacity-30">
                <ArrowUp className="size-3" />
              </button>
              <button type="button" aria-label="Move down" disabled={i === ids.length - 1} onClick={() => move(i, 1)} className="text-slate-400 disabled:opacity-30">
                <ArrowDown className="size-3" />
              </button>
            </div>
            <button type="button" onClick={() => setSelected(d.id)} className="flex flex-1 items-center justify-between text-left text-sm">
              <span className={d.is_active ? "font-semibold" : "font-semibold text-slate-400"}>{d.name}</span>
              <span className="text-xs text-slate-400">
                {d.values.length} values{d.is_mandatory ? " · mandatory" : ""}
              </span>
            </button>
          </div>
        ))}
        <form
          className="mt-3 space-y-2 border-t border-slate-100 p-2 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            const values = newValues.split(",").map((v) => v.trim()).filter(Boolean);
            run(
              createDim.mutateAsync({ name: newName.trim(), is_mandatory: false, values }).then((d) => {
                setSelected(d.id);
                setNewName("");
                setNewValues("");
              }),
              `Dimension “${newName.trim()}” created – now available in opportunity forms, filters and planning.`
            );
          }}
        >
          <Input aria-label="New dimension name" className="h-9" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New dimension, e.g. Strategic Initiative" />
          <Input aria-label="Initial values" className="h-9" value={newValues} onChange={(e) => setNewValues(e.target.value)} placeholder="Values, comma-separated (optional)" />
          <Button type="submit" size="sm" disabled={!newName.trim() || createDim.isPending}>
            <Plus className="size-3.5" /> Add dimension
          </Button>
        </form>
      </Card>
      {dim ? (
        <Card key={dim.id} title={dim.name} subtitle={dim.description ?? undefined} className="xl:col-span-8">
          <div className="mb-5 grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="dim-name">
              <Input
                id="dim-name"
                className="h-11"
                defaultValue={dim.name}
                onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== dim.name && run(updateDim.mutateAsync({ id: dim.id, name: e.target.value.trim() }), "Dimension renamed.")}
              />
            </Field>
            <Field label="Description" htmlFor="dim-desc">
              <Input
                id="dim-desc"
                className="h-11"
                defaultValue={dim.description ?? ""}
                onBlur={(e) => e.target.value !== (dim.description ?? "") && run(updateDim.mutateAsync({ id: dim.id, description: e.target.value || null }), "Description saved.")}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={dim.is_active} onCheckedChange={(v) => run(updateDim.mutateAsync({ id: dim.id, is_active: v === true }), `${dim.name} ${v === true ? "activated" : "deactivated"}.`)} />
              Active (shown in forms, filters and planning)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={dim.is_mandatory} onCheckedChange={(v) => run(updateDim.mutateAsync({ id: dim.id, is_mandatory: v === true }), `${dim.name} is now ${v === true ? "mandatory" : "optional"} on opportunities.`)} />
              Mandatory on opportunities
            </label>
          </div>
          <h3 className="mb-2 text-sm font-bold text-slate-900">Values</h3>
          <EditableList
            rows={dim.values}
            onRename={(r, label) => updateValue.mutateAsync({ dimensionId: dim.id, id: r.id, label })}
            onToggle={(r, active) => updateValue.mutateAsync({ dimensionId: dim.id, id: r.id, is_active: active })}
            onAdd={(label) => createValue.mutateAsync({ dimensionId: dim.id, label })}
            onMove={(order) => reorderValues.mutateAsync({ dimensionId: dim.id, ids: order })}
          />
        </Card>
      ) : null}
    </div>
  );
}

function Stages({ cfg }: { cfg: ConfigBundle }) {
  const update = useUpdateStage();
  const create = useCreateStage();
  const reorder = useReorderStages();
  const run = useRun();
  const [name, setName] = React.useState("");
  const [probability, setProbability] = React.useState("50");
  const open = cfg.stages.filter((s) => s.stage_type === "open");
  const move = (i: number, dir: -1 | 1) => {
    const ids = open.map((s) => s.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    run(reorder.mutateAsync(ids), "Stage order saved.");
  };
  const row = (s: Stage, i: number) => (
    <tr key={s.id} className="bg-white even:bg-[#F8FAFB]">
      <td className="px-3 py-2">
        {s.stage_type === "open" ? (
          <div className="flex flex-col">
            <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="text-slate-400 disabled:opacity-30">
              <ArrowUp className="size-3" />
            </button>
            <button type="button" aria-label="Move down" disabled={i === open.length - 1} onClick={() => move(i, 1)} className="text-slate-400 disabled:opacity-30">
              <ArrowDown className="size-3" />
            </button>
          </div>
        ) : null}
      </td>
      <td className="px-3 py-2">
        <Input aria-label="Stage name" className="h-9" defaultValue={s.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.name && run(update.mutateAsync({ id: s.id, name: e.target.value.trim() }), "Stage renamed.")} />
      </td>
      <td className="px-3 py-2">
        <StageBadge name={s.stage_type} color={s.color} />
      </td>
      <td className="px-3 py-2">
        <Input
          aria-label="Default probability"
          type="number"
          min={0}
          max={100}
          className="h-9 w-24"
          defaultValue={s.probability}
          onBlur={(e) => Number(e.target.value) !== s.probability && run(update.mutateAsync({ id: s.id, probability: Number(e.target.value) }), "Default probability saved; it applies to future stage changes.")}
        />
      </td>
      <td className="px-3 py-2">
        <input aria-label="Colour" type="color" className="h-9 w-12 cursor-pointer rounded border border-slate-200" defaultValue={s.color} onBlur={(e) => e.target.value !== s.color && run(update.mutateAsync({ id: s.id, color: e.target.value }), "Colour saved.")} />
      </td>
      <td className="px-3 py-2">
        <Checkbox
          aria-label="Active"
          disabled={s.stage_type !== "open"}
          checked={s.is_active}
          onCheckedChange={(v) => run(update.mutateAsync({ id: s.id, is_active: v === true }), v === true ? "Stage activated." : "Stage deactivated.")}
        />
      </td>
    </tr>
  );
  const closeFrom = cfg.stages.find((s) => s.id === cfg.settings.close_date_required_from_stage_id);
  return (
    <Card title="Opportunity stages" subtitle={`One pipeline for all business types. Expected close date is mandatory from ${closeFrom?.name ?? "—"} (set in Settings).`}>
      <div className="overflow-x-auto rounded-lg border border-[#D0D9E2]">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#8EBBE0] bg-[#D6E9F8] text-left text-xs font-bold tracking-wide text-[#205889] uppercase">
              <th className="w-10 px-3 py-2" />
              <th className="px-3 py-2">Stage</th>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2">Default probability %</th>
              <th className="px-3 py-2">Colour</th>
              <th className="px-3 py-2">Active</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E9EE]">
            {open.map(row)}
            {cfg.stages.filter((s) => s.stage_type !== "open").map((s) => row(s, -1))}
          </tbody>
        </table>
      </div>
      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          run(create.mutateAsync({ name: name.trim(), probability: Number(probability), color: "#64748b" }).then(() => setName("")), "Stage added before Closed Won.");
        }}
      >
        <Field label="New open stage" htmlFor="new-stage">
          <Input id="new-stage" className="h-9 w-64" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Probability %" htmlFor="new-stage-prob">
          <Input id="new-stage-prob" type="number" min={0} max={100} className="h-9 w-28" value={probability} onChange={(e) => setProbability(e.target.value)} />
        </Field>
        <Button type="submit" size="sm" className="h-9" disabled={!name.trim()}>
          <Plus className="size-3.5" /> Add stage
        </Button>
      </form>
    </Card>
  );
}

const LISTS: { category: LookupCategory; title: string }[] = [
  { category: "ACTIVITY_TYPE", title: "Activity types" },
  { category: "ACTIVITY_PURPOSE", title: "Activity purposes" },
  { category: "LOSS_REASON", title: "Loss reasons" },
  { category: "LEAD_SOURCE", title: "Lead sources" },
  { category: "CONTRIBUTOR_ROLE", title: "Contributor roles" },
];

function Lists({ cfg }: { cfg: ConfigBundle }) {
  const create = useCreateLookup();
  const update = useUpdateLookup();
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      {LISTS.map(({ category, title }) => (
        <Card key={category} title={title}>
          <EditableList
            rows={lookupsOf(cfg, category, true)}
            onRename={(r, label) => update.mutateAsync({ id: r.id, label })}
            onToggle={(r, active) => update.mutateAsync({ id: r.id, is_active: active })}
            onAdd={(label) => create.mutateAsync({ category, label })}
          />
        </Card>
      ))}
    </div>
  );
}

function Years({ cfg }: { cfg: ConfigBundle }) {
  const create = useCreateFinancialYear();
  const update = useUpdateFinancialYear();
  const settings = useUpdateSettings();
  const run = useRun();
  const [label, setLabel] = React.useState("");
  const [start, setStart] = React.useState("");
  const [end, setEnd] = React.useState("");
  return (
    <Card title="Financial years" subtitle="Quarters are four consecutive three-month periods from the start date.">
      <div className="overflow-x-auto rounded-lg border border-[#D0D9E2]">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#8EBBE0] bg-[#D6E9F8] text-left text-xs font-bold tracking-wide text-[#205889] uppercase">
              <th className="px-3 py-2">Label</th>
              <th className="px-3 py-2">Start</th>
              <th className="px-3 py-2">End</th>
              <th className="px-3 py-2">Active</th>
              <th className="px-3 py-2">Current</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E9EE]">
            {cfg.financial_years.map((f) => (
              <tr key={f.id} className="bg-white">
                <td className="px-3 py-2 font-semibold">{f.label}</td>
                <td className="px-3 py-2">{formatDayMonYear(f.start_date)}</td>
                <td className="px-3 py-2">{formatDayMonYear(f.end_date)}</td>
                <td className="px-3 py-2">
                  <Checkbox aria-label="Active" checked={f.is_active} onCheckedChange={(v) => run(update.mutateAsync({ id: f.id, is_active: v === true }), "Saved.")} />
                </td>
                <td className="px-3 py-2">
                  {cfg.settings.current_fy_id === f.id ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Current</span>
                  ) : (
                    <button type="button" className="text-xs font-semibold text-[#1a6fc4] hover:underline" onClick={() => run(settings.mutateAsync({ current_fy_id: f.id }), `${f.label} set as current.`)}>
                      Set current
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!label.trim() || !start || !end) return;
          run(create.mutateAsync({ label: label.trim(), start_date: start, end_date: end }).then(() => (setLabel(""), setStart(""), setEnd(""))), "Financial year added.");
        }}
      >
        <Field label="Label" htmlFor="fy-label">
          <Input id="fy-label" className="h-9 w-32" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="FY28-29" />
        </Field>
        <Field label="Start" htmlFor="fy-start">
          <Input id="fy-start" type="date" className="h-9" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="End" htmlFor="fy-end">
          <Input id="fy-end" type="date" className="h-9" value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
        <Button type="submit" size="sm" className="h-9" disabled={!label.trim() || !start || !end}>
          <Plus className="size-3.5" /> Add year
        </Button>
      </form>
    </Card>
  );
}

function Settings({ cfg }: { cfg: ConfigBundle }) {
  const save = useUpdateSettings();
  const createCurrency = useCreateCurrency();
  const updateCurrency = useUpdateCurrency();
  const run = useRun();
  const s = cfg.settings;
  const [company, setCompany] = React.useState(s.company_name);
  const [base, setBase] = React.useState(s.base_currency);
  const [closeFrom, setCloseFrom] = React.useState(s.close_date_required_from_stage_id ?? "");
  const [overrideRoles, setOverrideRoles] = React.useState<string[]>(s.probability_override_roles);
  const [planningRoles, setPlanningRoles] = React.useState<string[]>(s.planning_roles);
  const [levels, setLevels] = React.useState(s.org_level_names.join(", "));
  const [code, setCode] = React.useState("");
  const [symbol, setSymbol] = React.useState("");
  const [rate, setRate] = React.useState("");
  const roleOptions = ROLE_CODES.map((r) => ({ value: r, label: ROLE_LABELS[r] }));

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title="Application settings">
        <div className="space-y-4">
          <Field label="Company name" htmlFor="set-company">
            <Input id="set-company" className="h-11" value={company} onChange={(e) => setCompany(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Reporting (base) currency" htmlFor="set-base" hint="Changing it does not convert stored rates.">
              <NativeSelect id="set-base" value={base} onChange={(e) => setBase(e.target.value)}>
                {cfg.currencies.filter((c) => c.is_active).map((c) => (
                  <option key={c.code}>{c.code}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Close date mandatory from" htmlFor="set-close">
              <NativeSelect id="set-close" value={closeFrom} onChange={(e) => setCloseFrom(e.target.value)}>
                <option value="">Never mandatory</option>
                {cfg.stages.filter((st) => st.stage_type === "open").map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Roles allowed to override win probability">
            <MultiSelectChecklist options={roleOptions} value={overrideRoles} onChange={setOverrideRoles} emptyLabel="" />
          </Field>
          <Field label="Planning roles (create and maintain targets)" hint="Sales Managers are limited to their own units and team members.">
            <MultiSelectChecklist options={roleOptions} value={planningRoles} onChange={setPlanningRoles} emptyLabel="" />
          </Field>
          <Field label="Org level names" htmlFor="set-levels" hint="Comma-separated, top level first (labels only; depth is unlimited).">
            <Input id="set-levels" className="h-11" value={levels} onChange={(e) => setLevels(e.target.value)} />
          </Field>
          <Button
            disabled={save.isPending || !company.trim()}
            onClick={() =>
              run(
                save.mutateAsync({
                  company_name: company.trim(),
                  base_currency: base,
                  close_date_required_from_stage_id: closeFrom || null,
                  probability_override_roles: overrideRoles as RoleCode[],
                  planning_roles: planningRoles as RoleCode[],
                  org_level_names: levels.split(",").map((x) => x.trim()).filter(Boolean),
                }),
                "Settings saved."
              )
            }
          >
            {save.isPending ? <ButtonSpinner /> : null} Save settings
          </Button>
        </div>
      </Card>
      <Card title="Currencies" subtitle={`Static conversion rates into ${s.base_currency}, used for every pipeline and target figure.`}>
        <div className="space-y-2">
          {cfg.currencies.map((c) => (
            <div key={c.id} className="flex items-center gap-2">
              <span className="w-14 font-semibold">{c.code}</span>
              <Input aria-label="Symbol" className="h-9 w-20" defaultValue={c.symbol} onBlur={(e) => e.target.value && e.target.value !== c.symbol && run(updateCurrency.mutateAsync({ id: c.id, symbol: e.target.value }), "Saved.")} />
              <Input
                aria-label="Rate to base"
                type="number"
                step="any"
                min={0}
                className="h-9 flex-1"
                defaultValue={c.rate_to_base}
                disabled={c.code === s.base_currency}
                onBlur={(e) => Number(e.target.value) > 0 && Number(e.target.value) !== c.rate_to_base && run(updateCurrency.mutateAsync({ id: c.id, rate_to_base: Number(e.target.value) }), "Rate saved.")}
              />
              <label className="flex items-center gap-1.5 text-xs">
                <Checkbox checked={c.is_active} disabled={c.code === s.base_currency} onCheckedChange={(v) => run(updateCurrency.mutateAsync({ id: c.id, is_active: v === true }), "Saved.")} /> Active
              </label>
            </div>
          ))}
        </div>
        <form
          className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length !== 3 || !symbol || !(Number(rate) > 0)) return;
            run(createCurrency.mutateAsync({ code: code.trim(), symbol, rate_to_base: Number(rate) }).then(() => (setCode(""), setSymbol(""), setRate(""))), "Currency added.");
          }}
        >
          <Field label="Code" htmlFor="cur-code">
            <Input id="cur-code" className="h-9 w-20" maxLength={3} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          </Field>
          <Field label="Symbol" htmlFor="cur-symbol">
            <Input id="cur-symbol" className="h-9 w-20" value={symbol} onChange={(e) => setSymbol(e.target.value)} />
          </Field>
          <Field label={`Rate to ${s.base_currency}`} htmlFor="cur-rate">
            <Input id="cur-rate" type="number" step="any" className="h-9 w-32" value={rate} onChange={(e) => setRate(e.target.value)} />
          </Field>
          <Button type="submit" size="sm" className="h-9" disabled={code.trim().length !== 3 || !symbol || !(Number(rate) > 0)}>
            <Plus className="size-3.5" /> Add
          </Button>
        </form>
      </Card>
    </div>
  );
}
