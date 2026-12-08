"use client";

import * as React from "react";
import { AlertTriangle, ArrowRightLeft, Lock } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { DateField } from "@/components/forms/date-field";
import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { SearchFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { Money } from "@/components/shared/money";
import { Card, LoadingState, PageShell, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api/client";
import {
  OWNED_ENTITY_LABELS,
  type OwnedEntity,
  type TransferCandidate,
  type TransferCandidates,
  type TransferError,
  useBulkTransfer,
  useTransferCandidates,
} from "@/lib/api/ownership";
import { useUsersByIds } from "@/lib/api/users";
import { formatDayMonYear, isoDaysFromToday } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useCan } from "@/stores/session";

const ENTITIES: OwnedEntity[] = ["account", "lead", "opportunity"];
const keyOf = (c: { entity_type: OwnedEntity; id: string }) => `${c.entity_type}:${c.id}`;
const listOf = (data: TransferCandidates, e: OwnedEntity) =>
  e === "account" ? data.accounts : e === "lead" ? data.leads : data.opportunities;

/** Bulk Ownership Transfer (docs/REQUIREMENTS.md, "Ownership transfer"): move a salesperson's accounts, open leads
 *  and open opportunities to one person or, record by record, to several, in one go. The server runs each record
 *  through the same transfer as its edit screen (same checks, ownership history, audit), all or nothing. Designed by
 *  dev (docs/UI_REDESIGN.md). */
export function BulkTransferView() {
  const canTransfer = useCan("ownership.bulk_transfer");
  const banner = usePageBanner();
  const [fromUserId, setFromUserId] = React.useState<string | null>(null);
  const [defaultTo, setDefaultTo] = React.useState<string | null>(null);
  const [effective, setEffective] = React.useState(isoDaysFromToday(0));
  const [reason, setReason] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [overrides, setOverrides] = React.useState<Record<string, string>>({});
  const [tab, setTab] = React.useState<OwnedEntity>("account");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [serverErrors, setServerErrors] = React.useState<TransferError[]>([]);
  const [confirming, setConfirming] = React.useState(false);
  const candidates = useTransferCandidates(fromUserId);
  const transfer = useBulkTransfer();

  // A new person (or fresh data after a transfer): select everything that can move. Adjusted while rendering
  // (React's "reset state when a prop changes" pattern), not in an effect.
  const data = candidates.data;
  const [seen, setSeen] = React.useState<TransferCandidates | undefined>(undefined);
  if (data !== seen) {
    setSeen(data);
    setSelected(new Set(data ? ENTITIES.flatMap((e) => listOf(data, e)).filter((c) => !c.blocked_reason).map(keyOf) : []));
    setOverrides({});
    setServerErrors([]);
  }

  if (!canTransfer) {
    return (
      <PageShell crumbs={[{ label: "Administration" }, { label: "Bulk Ownership Transfer" }]} title="Bulk Ownership Transfer">
        <EmptyState>Your role can&apos;t transfer ownership in bulk.</EmptyState>
      </PageShell>
    );
  }

  const all = data ? ENTITIES.flatMap((e) => listOf(data, e)) : [];
  const chosen = all.filter((c) => selected.has(keyOf(c)));
  const targetOf = (c: TransferCandidate) => overrides[keyOf(c)] ?? defaultTo;
  const earliest = chosen.reduce<string | null>((m, c) => (!m || c.owner_since > m ? c.owner_since : m), null);
  const byTarget = new Map<string, number>();
  for (const c of chosen) {
    const t = targetOf(c);
    if (t) byTarget.set(t, (byTarget.get(t) ?? 0) + 1);
  }

  const validate = (): boolean => {
    const errs: Record<string, string> = {};
    if (!reason.trim()) errs.reason = "Give a reason for the transfer.";
    if (earliest && effective < earliest) errs.effective = `Not before ${formatDayMonYear(earliest)}: a selected record's current owner took over then.`;
    for (const c of chosen) {
      const t = targetOf(c);
      if (!t) errs[keyOf(c)] = "Choose the new owner (or a default new owner above).";
      else if (t === fromUserId) errs[keyOf(c)] = "Choose someone else: this is the current owner.";
    }
    setErrors(errs);
    if (chosen.length === 0) {
      banner.showWarning("Select at least one record to transfer.");
      return false;
    }
    const first = Object.keys(errs)[0];
    if (first) {
      banner.showWarning("Please complete the highlighted fields.");
      const row = all.find((c) => keyOf(c) === first);
      if (row) setTab(row.entity_type);
      window.setTimeout(() => document.getElementById(`bt-${first}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
      return false;
    }
    return true;
  };

  const send = () => {
    if (!fromUserId) return;
    transfer.mutate(
      {
        from_user_id: fromUserId,
        effective_date: effective || null,
        reason: reason.trim(),
        items: chosen.map((c) => ({ entity_type: c.entity_type, id: c.id, to_user_id: targetOf(c)! })),
      },
      {
        onSuccess: (r) => {
          setConfirming(false);
          setReason("");
          const parts = ENTITIES.map((e) => [e, e === "account" ? r.accounts : e === "lead" ? r.leads : r.opportunities] as const)
            .filter(([, n]) => n)
            .map(([e, n]) => `${n} ${(n === 1 ? OWNED_ENTITY_LABELS[e].one : OWNED_ENTITY_LABELS[e].many).toLowerCase()}`);
          banner.showSuccess(`Transferred ${parts.join(", ")}. The ownership history of each record shows the change.`);
        },
        onError: (err) => {
          setConfirming(false);
          const detail = err instanceof ApiError ? (err.detail as { errors?: TransferError[] } | null) : null;
          if (detail?.errors) {
            setServerErrors(detail.errors);
            setTab(detail.errors[0].entity_type);
          }
          banner.showError(err instanceof ApiError ? err.message : "Could not transfer the records.");
        },
      },
    );
  };

  return (
    <PageShell
      crumbs={[{ label: "Administration" }, { label: "Bulk Ownership Transfer" }]}
      title="Bulk Ownership Transfer"
      subtitle="When a salesperson moves or leaves: hand their accounts, open leads and open opportunities to one person or several, with the ownership history kept."
    >
      <div className="flex flex-col gap-4">
        <Card title="Transfer" subtitle="Each record goes through the same checks as changing its owner on its own screen.">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Transfer from" htmlFor="bt-from" required hint="Inactive people are listed too.">
              <ResourcePicker id="bt-from" value={fromUserId} onChange={setFromUserId} activeOnly={false} placeholder="Search the person leaving or moving…" />
            </Field>
            <Field label="Default new owner" htmlFor="bt-to" hint="Used for every selected record unless a row names someone else.">
              <ResourcePicker id="bt-to" value={defaultTo} onChange={setDefaultTo} placeholder="Search people…" />
            </Field>
            <Field label="New owners take over from" htmlFor="bt-effective" error={errors.effective}
              hint={earliest ? `Between ${formatDayMonYear(earliest)} and today.` : "Today or earlier."}>
              <DateField id="bt-effective" value={effective} max={isoDaysFromToday(0)} min={earliest ?? undefined} onChange={(e) => setEffective(e.target.value)} />
            </Field>
            <Field label="Reason" htmlFor="bt-reason" required error={errors.reason}>
              <Input id="bt-reason" className="h-11" maxLength={500} value={reason} aria-invalid={!!errors.reason}
                placeholder="e.g. Left the company on 30 Nov" onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
        </Card>

        {!fromUserId ? (
          <EmptyState>Choose the person whose records you want to transfer.</EmptyState>
        ) : candidates.isPending ? (
          <LoadingState label="Loading their records…" />
        ) : candidates.isError ? (
          <QueryErrorState error={candidates.error} onRetry={() => candidates.refetch()} />
        ) : (
          <RecordsCard
            data={candidates.data}
            tab={tab}
            onTab={setTab}
            selected={selected}
            onSelected={setSelected}
            overrides={overrides}
            onOverride={(k, v) => setOverrides((o) => {
              const next = { ...o };
              if (v) next[k] = v;
              else delete next[k];
              return next;
            })}
            defaultTo={defaultTo}
            errors={errors}
            serverErrors={serverErrors}
          />
        )}
      </div>

      {data ? (
        <StickyActionBar
          secondary={
            <p className="text-sm text-ink-muted">
              {chosen.length} selected{byTarget.size ? ` · to ${byTarget.size} ${byTarget.size === 1 ? "person" : "people"}` : ""}
            </p>
          }
        >
          <Button onClick={() => validate() && setConfirming(true)} disabled={transfer.isPending}>
            {transfer.isPending ? <ButtonSpinner /> : <ArrowRightLeft className="size-4" />} Transfer
          </Button>
        </StickyActionBar>
      ) : null}

      <TransferConfirm
        open={confirming}
        onOpenChange={setConfirming}
        fromName={data?.from_user_name ?? ""}
        counts={ENTITIES.map((e) => [e, chosen.filter((c) => c.entity_type === e).length] as const)}
        byTarget={byTarget}
        effective={effective}
        pending={transfer.isPending}
        onConfirm={send}
      />
    </PageShell>
  );
}

function RecordsCard({
  data,
  tab,
  onTab,
  selected,
  onSelected,
  overrides,
  onOverride,
  defaultTo,
  errors,
  serverErrors,
}: {
  data: TransferCandidates;
  tab: OwnedEntity;
  onTab: (e: OwnedEntity) => void;
  selected: Set<string>;
  onSelected: (s: Set<string>) => void;
  overrides: Record<string, string>;
  onOverride: (key: string, userId: string | null) => void;
  defaultTo: string | null;
  errors: Record<string, string>;
  serverErrors: TransferError[];
}) {
  const [term, setTerm] = React.useState("");
  const defaultName = useUsersByIds([defaultTo]).data?.[0]?.full_name;
  const rows = listOf(data, tab);
  const q = term.trim().toLowerCase();
  const shown = q ? rows.filter((c) => `${c.code} ${c.name} ${c.account_name}`.toLowerCase().includes(q)) : rows;
  const selectable = shown.filter((c) => !c.blocked_reason);
  const allOn = selectable.length > 0 && selectable.every((c) => selected.has(keyOf(c)));
  const serverError = new Map(serverErrors.map((e) => [`${e.entity_type}:${e.id}`, e.message]));
  const setMany = (cs: TransferCandidate[], on: boolean) => {
    const next = new Set(selected);
    for (const c of cs) {
      if (on) next.add(keyOf(c));
      else next.delete(keyOf(c));
    }
    onSelected(next);
  };
  const closed = tab === "lead" ? data.closed_leads : tab === "opportunity" ? data.closed_opportunities : 0;
  const plural = OWNED_ENTITY_LABELS[tab].many.toLowerCase();

  return (
    <Card
      title={`${data.from_user_name}'s records${data.from_user_active ? "" : " (inactive)"}`}
      subtitle="Only open leads and opportunities move: closed ones keep their owner, so credit stays with whoever closed them."
      bodyClassName="p-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
        <Tabs
          tabs={ENTITIES.map((e) => ({ id: e, label: OWNED_ENTITY_LABELS[e].many, count: listOf(data, e).length }))}
          active={tab}
          onChange={(e) => {
            onTab(e);
            setTerm("");
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <SearchFilter aria-label={`Search ${plural}`} placeholder={`Search ${plural}…`} value={term} onChange={(e) => setTerm(e.target.value)} />
          <ExportButton
            title={`${data.from_user_name} ${plural}`}
            columns={[
              { header: "ID", value: (c: TransferCandidate) => c.code },
              { header: OWNED_ENTITY_LABELS[tab].one, value: (c) => c.name },
              { header: "Account", value: (c) => c.account_name },
              { header: tab === "account" ? "Status" : "Stage", value: (c) => c.status },
              { header: "Currency", value: (c) => c.currency },
              { header: "Value", value: (c) => c.value, money: true },
              { header: "Owner since", value: (c) => c.owner_since },
              { header: "Cannot transfer because", value: (c) => c.blocked_reason },
            ]}
            rows={() => shown}
            disabled={!shown.length}
          />
        </div>
      </div>
      {closed ? (
        <p className="mx-5 mt-3 flex items-center gap-2 text-xs text-ink-muted">
          <Lock className="size-3.5" aria-hidden /> {closed} closed {plural} keep their owner and are not listed.
        </p>
      ) : null}
      <div className="mt-3 overflow-x-auto">
        {rows.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState>No open {plural} to transfer.</EmptyState>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-line-soft text-left text-xs text-ink-muted">
                <th className="w-10 px-5 py-2.5">
                  <Checkbox aria-label={`Select all ${plural} shown`} checked={allOn} disabled={!selectable.length} onCheckedChange={(v) => setMany(selectable, v === true)} />
                </th>
                <th className="px-3 py-2.5 font-medium">{OWNED_ENTITY_LABELS[tab].one}</th>
                {tab !== "account" ? <th className="px-3 py-2.5 font-medium">Account</th> : null}
                <th className="px-3 py-2.5 font-medium">{tab === "account" ? "Status" : "Stage"}</th>
                {tab !== "account" ? <th className="px-3 py-2.5 text-right font-medium">Value</th> : null}
                <th className="px-3 py-2.5 font-medium">Owner since</th>
                <th className="min-w-64 px-5 py-2.5 font-medium">New owner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {shown.map((c) => {
                const k = keyOf(c);
                const on = selected.has(k);
                const problem = errors[k] ?? serverError.get(k);
                return (
                  <tr key={k} id={`bt-${k}`} className={cn("align-top", c.blocked_reason && "opacity-70", problem && "bg-danger-wash")}>
                    <td className="px-5 py-3">
                      <Checkbox aria-label={`Select ${c.code}`} checked={on} disabled={!!c.blocked_reason} onCheckedChange={(v) => setMany([c], v === true)} />
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-ink">{c.name}</p>
                      <p className="text-xs text-ink-muted">{c.code}</p>
                      {c.blocked_reason ? (
                        <p className="mt-1 flex items-start gap-1 text-xs text-warning">
                          <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden /> {c.blocked_reason}
                        </p>
                      ) : null}
                    </td>
                    {tab !== "account" ? <td className="px-3 py-3 text-ink">{c.account_name}</td> : null}
                    <td className="px-3 py-3 text-ink">{c.status}</td>
                    {tab !== "account" ? (
                      <td className="px-3 py-3 text-right text-ink">
                        <Money amount={c.value} currency={c.currency ?? undefined} />
                      </td>
                    ) : null}
                    <td className="px-3 py-3 whitespace-nowrap text-ink">{formatDayMonYear(c.owner_since)}</td>
                    <td className="px-5 py-3">
                      <ResourcePicker
                        id={`bt-to-${k}`}
                        value={overrides[k] ?? null}
                        onChange={(id) => onOverride(k, id)}
                        disabled={!on}
                        placeholder={defaultTo ? `Default: ${defaultName ?? "…"}` : "Choose person…"}
                      />
                      {problem ? <p className="mt-1 text-xs text-danger">{problem}</p> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}

function TransferConfirm({
  open,
  onOpenChange,
  fromName,
  counts,
  byTarget,
  effective,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fromName: string;
  counts: (readonly [OwnedEntity, number])[];
  byTarget: Map<string, number>;
  effective: string;
  pending: boolean;
  onConfirm: () => void;
}) {
  const names = useUsersByIds([...byTarget.keys()]).data ?? [];
  const nameOf = (id: string) => names.find((u) => u.id === id)?.full_name ?? "…";
  const what = counts
    .filter(([, n]) => n)
    .map(([e, n]) => `${n} ${(n === 1 ? OWNED_ENTITY_LABELS[e].one : OWNED_ENTITY_LABELS[e].many).toLowerCase()}`)
    .join(", ");
  return (
    <ConfirmationDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Transfer ownership?"
      confirmLabel="Transfer"
      confirmDisabled={pending}
      onConfirm={onConfirm}
      message={
        <div className="flex flex-col gap-2 text-sm">
          <p>
            {what} from <strong>{fromName}</strong>, effective {formatDayMonYear(effective)}:
          </p>
          <ul className="list-disc pl-5">
            {[...byTarget.entries()].map(([id, n]) => (
              <li key={id}>
                {n} to {nameOf(id)}
              </li>
            ))}
          </ul>
          <p className="text-ink-muted">Everyone involved is notified. If any record can&apos;t move, nothing is saved.</p>
        </div>
      }
    />
  );
}
