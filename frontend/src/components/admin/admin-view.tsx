"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { Card, LoadingState, PageShell, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ROLE_CODES, type RoleCode } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import {
  LOOKUP_CATEGORIES,
  LOOKUP_LABELS,
  MAIN_STATUSES,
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
  type FunnelCode,
  type MainStatus,
  type SubStage,
} from "@/lib/api/config";
import { formatDayMonYear } from "@/lib/format-date";
import { ROLE_LABELS } from "@/lib/role-labels";
import { usePageBanner } from "@/stores/page-banner";
import { EditableList } from "./lookup-list";

type Tab = "stages" | "lists" | "years" | "settings";
const OPEN_FUNNEL_CODES: FunnelCode[] = ["L3", "L2", "L1"];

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
      <Tabs<Tab>
        tabs={[
          { id: "stages", label: "Sub-Stages & probabilities" },
          { id: "lists", label: "Configurable lists" },
          { id: "years", label: "Financial years" },
          { id: "settings", label: "Currencies & settings" },
        ]}
        active={tab}
        onChange={setTab}
      />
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

/** Sub-Stages of the three fixed Main Statuses: name, sequence, default probability,
 *  funnel code (Opportunity), active, and fields mandatory from that sub-stage on. */
function Stages({ cfg }: { cfg: ConfigBundle }) {
  return (
    <div className="space-y-6">
      {MAIN_STATUSES.map((status) => (
        <StageGroup key={status} cfg={cfg} status={status} />
      ))}
    </div>
  );
}

const MANDATORY_FLAGS = [
  ["close_date_required", "Expected close date"],
  ["business_category_required", "Business category"],
  ["line_items_required", "Line items"],
] as const;

function StageGroup({ cfg, status }: { cfg: ConfigBundle; status: MainStatus }) {
  const update = useUpdateSubStage();
  const create = useCreateSubStage();
  const reorder = useReorderSubStages();
  const run = useRun();
  const stages = stagesOf(cfg, status, { includeInactive: true });
  const openIds = stages.filter((s) => s.stage_type === "open").map((s) => s.id);
  const [name, setName] = React.useState("");
  const [probability, setProbability] = React.useState("10");
  const [funnel, setFunnel] = React.useState<FunnelCode>("L3");
  const opp = status === "Opportunity";
  const move = (id: string, dir: -1 | 1) => {
    const ids = [...openIds];
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(reorder.mutateAsync(ids), "Order saved.");
  };
  const patch = (s: SubStage, p: Partial<SubStage>, ok = "Saved.") => run(update.mutateAsync({ id: s.id, ...p }), ok);

  return (
    <Card
      title={`${status} sub-stages`}
      subtitle={opp ? "Closed Won / Closed Lost are terminal. Funnel codes: L3 early, L2 proposal, L1 negotiation / contract; L0 / L0-X won, Lost." : undefined}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left uppercase [&_th]:px-3">
            <tr>
              <th className="py-2">Order</th>
              <th>Sub-Stage</th>
              <th>Default probability</th>
              {opp ? <th>Funnel code</th> : null}
              {opp ? <th>Mandatory from here</th> : null}
              <th title="Pre-selected when someone logs an activity on an initiative in this sub-stage">Suggested activity purpose</th>
              <th>Active</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {stages.map((s) => (
              <tr key={s.id}>
                <td className="py-2">
                  {s.stage_type === "open" ? (
                    <span className="flex">
                      <button type="button" aria-label="Move up" onClick={() => move(s.id, -1)} className="text-slate-400 hover:text-slate-700">
                        <ArrowUp className="size-3.5" />
                      </button>
                      <button type="button" aria-label="Move down" onClick={() => move(s.id, 1)} className="text-slate-400 hover:text-slate-700">
                        <ArrowDown className="size-3.5" />
                      </button>
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">terminal</span>
                  )}
                </td>
                <td>
                  <Input
                    aria-label="Name"
                    className="h-9 w-60"
                    defaultValue={s.name}
                    onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && patch(s, { name: e.target.value.trim() }, "Renamed.")}
                  />
                </td>
                <td>
                  <Input
                    aria-label="Probability"
                    type="number"
                    min={0}
                    max={100}
                    className="h-9 w-24"
                    defaultValue={s.probability}
                    onBlur={(e) => Number(e.target.value) !== s.probability && patch(s, { probability: Number(e.target.value) }, "Default probability saved; it applies on the next stage change.")}
                  />
                </td>
                {opp ? (
                  <td>
                    {s.stage_type === "open" ? (
                      <NativeSelect aria-label="Funnel code" wrapperClassName="w-24" value={s.funnel_code ?? ""} onChange={(e) => patch(s, { funnel_code: e.target.value as FunnelCode })}>
                        {OPEN_FUNNEL_CODES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </NativeSelect>
                    ) : (
                      <span className="font-semibold">{s.funnel_code}</span>
                    )}
                  </td>
                ) : null}
                {opp ? (
                  <td className="text-xs">
                    {s.stage_type !== "lost" ? (
                      <div className="flex flex-col gap-1">
                        {MANDATORY_FLAGS.map(([key, label]) => (
                          <label key={key} className="flex items-center gap-1.5">
                            <Checkbox checked={s[key]} onCheckedChange={(v) => patch(s, { [key]: v === true })} /> {label}
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </td>
                ) : null}
                <td>
                  {s.stage_type !== "lost" ? (
                    <NativeSelect
                      aria-label="Suggested activity purpose"
                      wrapperClassName="w-52"
                      value={s.activity_purpose_id ?? ""}
                      onChange={(e) => patch(s, { activity_purpose_id: e.target.value || null }, "Suggested purpose saved.")}
                    >
                      <option value="">None</option>
                      {lookupsOf(cfg, "ACTIVITY_PURPOSE", true).filter((l) => l.is_active || l.id === s.activity_purpose_id).map((l) => (
                        <option key={l.id} value={l.id}>{l.label}</option>
                      ))}
                    </NativeSelect>
                  ) : null}
                </td>
                <td>
                  <Checkbox aria-label="Active" checked={s.is_active} disabled={s.name === "Closed Won" || s.name === "Closed Lost"} onCheckedChange={(v) => patch(s, { is_active: v === true })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form
        className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          run(create.mutateAsync({ main_status: status, name: name.trim(), probability: Number(probability), funnel_code: opp ? funnel : null }).then(() => setName("")), "Sub-stage added.");
        }}
      >
        <Field label="New sub-stage" htmlFor={`new-${status}`}>
          <Input id={`new-${status}`} className="h-9 w-56" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Probability" htmlFor={`prob-${status}`}>
          <Input id={`prob-${status}`} type="number" min={0} max={100} className="h-9 w-24" value={probability} onChange={(e) => setProbability(e.target.value)} />
        </Field>
        {opp ? (
          <Field label="Funnel code" htmlFor={`fun-${status}`}>
            <NativeSelect id={`fun-${status}`} wrapperClassName="w-24" value={funnel} onChange={(e) => setFunnel(e.target.value as FunnelCode)}>
              {OPEN_FUNNEL_CODES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}
        <Button type="submit" size="sm" className="h-9" disabled={!name.trim()}>
          <Plus className="size-3.5" /> Add
        </Button>
      </form>
    </Card>
  );
}

function Lists({ cfg }: { cfg: ConfigBundle }) {
  const create = useCreateLookup();
  const update = useUpdateLookup();
  const run = useRun();
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      {LOOKUP_CATEGORIES.map((category) => (
        <Card key={category} title={LOOKUP_LABELS[category]} subtitle={category === "ACTIVITY_TYPE" ? "Interaction types update an account's Last Interaction Date (internal meetings do not)." : undefined}>
          <EditableList
            rows={lookupsOf(cfg, category, true)}
            onRename={(r, label) => update.mutateAsync({ id: r.id, label })}
            onToggle={(r, active) => update.mutateAsync({ id: r.id, is_active: active })}
            onAdd={(label) => create.mutateAsync({ category, label, is_interaction: category === "ACTIVITY_TYPE" })}
          />
          {category === "CONTACT_ROLE" ? (
            <div className="mt-3 flex flex-wrap gap-3 border-t border-slate-100 pt-3 text-xs">
              {lookupsOf(cfg, category, true).map((l) => (
                <label key={l.id} className="flex items-center gap-1.5">
                  <Checkbox checked={l.is_key_role} onCheckedChange={(v) => run(update.mutateAsync({ id: l.id, is_key_role: v === true }), "Saved.")} />
                  {l.label} is a key role
                </label>
              ))}
              <p className="w-full text-slate-500">An Approved account with no Active contact in a key role is flagged on Contacts.</p>
            </div>
          ) : null}
          {category === "ACTIVITY_TYPE" ? (
            <div className="mt-3 flex flex-wrap gap-3 border-t border-slate-100 pt-3 text-xs">
              {lookupsOf(cfg, category, true).map((l) => (
                <label key={l.id} className="flex items-center gap-1.5">
                  <Checkbox checked={l.is_interaction} onCheckedChange={(v) => run(update.mutateAsync({ id: l.id, is_interaction: v === true }), "Saved.")} />
                  {l.label} counts as interaction
                </label>
              ))}
            </div>
          ) : null}
        </Card>
      ))}
    </div>
  );
}

function Settings({ cfg }: { cfg: ConfigBundle }) {
  const save = useUpdateSettings();
  const createCurrency = useCreateCurrency();
  const updateCurrency = useUpdateCurrency();
  const run = useRun();
  const s = cfg.settings;
  const [company, setCompany] = React.useState(s.company_name);
  const [months, setMonths] = React.useState(String(s.engagement_inactivity_months));
  const [staleDays, setStaleDays] = React.useState(String(s.account_stale_days));
  const [overrideRoles, setOverrideRoles] = React.useState<string[]>(s.probability_override_roles);
  const [planningRoles, setPlanningRoles] = React.useState<string[]>(s.planning_roles);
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
          <Field label="Inactivity threshold (months)" htmlFor="set-months" hint="No qualifying interaction and no open order for this long makes an account Dormant.">
            <Input id="set-months" type="number" min={1} max={60} className="h-11 w-32" value={months} onChange={(e) => setMonths(e.target.value)} />
          </Field>
          <Field label="Account stale after (days)" htmlFor="set-stale" hint="An Approved account with no customer interaction for longer than this needs attention on Accounts.">
            <Input id="set-stale" type="number" min={1} max={365} className="h-11 w-32" value={staleDays} onChange={(e) => setStaleDays(e.target.value)} />
          </Field>
          <Field label="Roles allowed to override the default probability" hint="A justification is always mandatory.">
            <MultiSelectChecklist options={roleOptions} value={overrideRoles} onChange={setOverrideRoles} emptyLabel="" />
          </Field>
          <Field label="Planning roles (create and revise targets)" hint="Sales Managers are limited to their own teams and team members.">
            <MultiSelectChecklist options={roleOptions} value={planningRoles} onChange={setPlanningRoles} emptyLabel="" />
          </Field>
          <Button
            disabled={save.isPending || !company.trim() || !(Number(months) >= 1)}
            onClick={() =>
              run(
                save.mutateAsync({
                  company_name: company.trim(),
                  engagement_inactivity_months: Number(months),
                  account_stale_days: Number(staleDays),
                  probability_override_roles: overrideRoles as RoleCode[],
                  planning_roles: planningRoles as RoleCode[],
                }),
                "Settings saved."
              )
            }
          >
            {save.isPending ? <ButtonSpinner /> : null} Save settings
          </Button>
        </div>
      </Card>
      <Card title="Currencies & exchange rates" subtitle={`All dashboard, report, target and Customer Value figures are in ${s.reporting_currency}. Rate = USD per 1 unit.`}>
        <div className="space-y-2">
          {cfg.currencies.map((c) => (
            <div key={c.id} className="flex items-center gap-2">
              <span className="w-14 font-semibold">{c.code}</span>
              <Input aria-label="Symbol" className="h-9 w-20" defaultValue={c.symbol} onBlur={(e) => e.target.value && e.target.value !== c.symbol && run(updateCurrency.mutateAsync({ id: c.id, symbol: e.target.value }), "Saved.")} />
              <Input
                aria-label="Rate to USD"
                type="number"
                step="any"
                min={0}
                className="h-9 flex-1"
                defaultValue={c.rate_to_usd}
                disabled={c.code === s.reporting_currency}
                onBlur={(e) => Number(e.target.value) > 0 && Number(e.target.value) !== c.rate_to_usd && run(updateCurrency.mutateAsync({ id: c.id, rate_to_usd: Number(e.target.value) }), "Rate saved.")}
              />
              <label className="flex items-center gap-1.5 text-xs">
                <Checkbox checked={c.is_active} disabled={c.code === s.reporting_currency} onCheckedChange={(v) => run(updateCurrency.mutateAsync({ id: c.id, is_active: v === true }), "Saved.")} /> Active
              </label>
            </div>
          ))}
        </div>
        <form
          className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length !== 3 || !symbol || !(Number(rate) > 0)) return;
            run(createCurrency.mutateAsync({ code: code.trim(), symbol, rate_to_usd: Number(rate) }).then(() => (setCode(""), setSymbol(""), setRate(""))), "Currency added.");
          }}
        >
          <Field label="Code" htmlFor="cur-code">
            <Input id="cur-code" className="h-9 w-20" maxLength={3} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          </Field>
          <Field label="Symbol" htmlFor="cur-symbol">
            <Input id="cur-symbol" className="h-9 w-20" value={symbol} onChange={(e) => setSymbol(e.target.value)} />
          </Field>
          <Field label="USD per unit" htmlFor="cur-rate">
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
      <div className="overflow-x-auto rounded-lg border border-table-border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
              <th className="px-3 py-2">Label</th>
              <th className="px-3 py-2">Start</th>
              <th className="px-3 py-2">End</th>
              <th className="px-3 py-2">Active</th>
              <th className="px-3 py-2">Current</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-table-divider">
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
                    <button type="button" className="text-xs font-semibold text-link hover:underline" onClick={() => run(settings.mutateAsync({ current_fy_id: f.id }), `${f.label} set as current.`)}>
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

