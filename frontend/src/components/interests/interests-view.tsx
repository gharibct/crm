"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Link2, Pencil, Plus, Search, Unlink } from "lucide-react";

import { RecordActivities } from "@/components/activities/activity-timeline";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { StatusBadge } from "@/components/forms/status-badge";
import { Card, InfoList, KpiRow, KpiTile, LoadingState, PageShell, QuickViews, ScreenState, StageBadge, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { RecordTasks } from "@/components/tasks/task-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SELLING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { useConfig } from "@/lib/api/config";
import {
  INTEREST_STATUSES,
  useInterest,
  useInterestHistory,
  useInterestSummary,
  useInterests,
  useLinkInterest,
  useUnlinkInterest,
  type Interest,
  type InterestStatus,
} from "@/lib/api/leads";
import { useOpportunities, type Opportunity } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";
import { InterestFormDrawer } from "./interest-form-drawer";

const PAGE_SIZE = 20;

export function InterestsView() {
  const router = useRouter();
  const role = useRole();
  const [status, setStatus] = React.useState("live");
  const [search, setSearch] = React.useState("");
  const [skip, setSkip] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const debounced = useDebouncedValue(search, 300);
  const list = useInterests({ search: debounced, status, skip, limit: PAGE_SIZE });
  const counts = useInterestSummary().data ?? {};
  const count = (s: InterestStatus) => counts[s] ?? 0;
  const canCreate = !!role && SELLING_ROLES.includes(role);
  const pick = (s: string) => {
    setStatus(s);
    setSkip(0);
  };

  const columns: RegisterColumn<Interest>[] = [
    { key: "title", label: "Interest", render: (i) => <span className="font-semibold">{i.title}</span> },
    { key: "account_name", label: "Account" },
    { key: "owner_name", label: "Owner" },
    { key: "status", label: "Status", badge: true },
    {
      key: "opportunity_ids",
      label: "Linked opportunities",
      align: "right",
      render: (i) =>
        i.opportunity_ids.length ? (
          <span className="inline-flex items-center gap-1 text-[#1a6fc4]">
            <Link2 className="size-3.5" />
            {i.opportunity_ids.length}
          </span>
        ) : (
          "—"
        ),
    },
    { key: "updated_at", label: "Updated", render: (i) => formatDayMonYear(i.updated_at) },
  ];

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Sales Interests" }]}
      title="Sales Interests"
      subtitle="Exploratory discussions with existing customers. Not pipeline: link them to opportunities as they qualify."
      actions={
        <Button onClick={() => setCreating(true)} disabled={!canCreate} title={canCreate ? undefined : "Only sales roles create sales interests"}>
          <Plus className="size-4" /> New sales interest
        </Button>
      }
    >
      <KpiRow>
        <KpiTile tone="blue" label="Live interests" value={count("Exploring") + count("Active")} sub={`${count("Active")} active · ${count("Exploring")} exploring`} onClick={() => pick("live")} />
        <KpiTile tone="green" label="Converted" value={count("Converted")} onClick={() => pick("Converted")} />
        <KpiTile tone="amber" label="On hold" value={count("On Hold")} onClick={() => pick("On Hold")} />
        <KpiTile tone="slate" label="Dropped" value={count("Dropped")} onClick={() => pick("Dropped")} />
      </KpiRow>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <QuickViews
          options={[
            { value: "live", label: "Live", count: count("Exploring") + count("Active") },
            ...INTEREST_STATUSES.map((s) => ({ value: s as string, label: s, count: count(s) })),
            { value: "", label: "All" },
          ]}
          value={status}
          onChange={pick}
        />
        <div className="relative w-64">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input aria-label="Search sales interests" placeholder="Search title or account…" value={search} onChange={(e) => (setSearch(e.target.value), setSkip(0))} className="h-11 pl-9" />
        </div>
      </div>
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : (
        <>
          <RegisterTable items={list.data.items} columns={columns} emptyLabel="No sales interests match." onRowClick={(i) => router.push(`/interests/${i.id}`)} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <InterestFormDrawer open={creating} interest={null} onClose={() => setCreating(false)} onSaved={(i) => router.push(`/interests/${i.id}`)} />
    </PageShell>
  );
}

type Tab = "opportunities" | "history" | "activities" | "tasks" | "files";

export function InterestDetailView({ id }: { id: string }) {
  const interest = useInterest(id);
  const [tab, setTab] = React.useState<Tab>("opportunities");
  const [editing, setEditing] = React.useState(false);

  if (interest.isError)
    return (
      <ScreenState>
        <QueryErrorState error={interest.error} onRetry={() => interest.refetch()} />
      </ScreenState>
    );
  if (interest.isPending)
    return (
      <ScreenState>
        <LoadingState />
      </ScreenState>
    );
  const si = interest.data;

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Sales Interests", href: "/interests" }, { label: si.title }]}
      title={
        <span className="flex items-center gap-2">
          {si.title} <StatusBadge value={si.status} />
        </span>
      }
      subtitle={
        <>
          <Link href={`/accounts/${si.account_id}`} className="font-semibold text-[#1a6fc4] hover:underline">
            {si.account_name}
          </Link>{" "}
          · owner {si.owner_name}
        </>
      }
      actions={
        <>
          <Button variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Edit
          </Button>
          <Button asChild>
            <Link href={`/opportunities?create=1&account=${si.account_id}&interest=${si.id}&name=${encodeURIComponent(`${si.account_name} – `)}`}>
              <Plus className="size-4" /> Create opportunity
            </Link>
          </Button>
        </>
      }
    >
      <Card title="Description" className="mb-5">
        <InfoList rows={[["Description", si.description], ["Remarks", si.remarks], ["Created", formatDayMonYear(si.created_at)], ["Last updated", formatDayMonYear(si.updated_at)]]} />
      </Card>
      <Tabs<Tab>
        tabs={[
          { id: "opportunities", label: "Linked opportunities", count: si.opportunity_ids.length },
          { id: "history", label: "History" },
          { id: "activities", label: "Activities" },
          { id: "tasks", label: "Tasks" },
          { id: "files", label: "Attachments" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "opportunities" ? <LinkedOpportunities interest={si} /> : null}
      {tab === "history" ? <History id={si.id} /> : null}
      {tab === "activities" ? (
        <RecordActivities query={{ contextType: "interest", contextId: si.id }} preset={{ contextType: "interest", contextId: si.id, label: si.title }} />
      ) : null}
      {tab === "tasks" ? <RecordTasks contextType="interest" contextId={si.id} label={si.title} /> : null}
      {tab === "files" ? (
        <Card>
          <AttachmentsPanel entityType="interest" entityId={si.id} />
        </Card>
      ) : null}
      <InterestFormDrawer open={editing} interest={si} onClose={() => setEditing(false)} />
    </PageShell>
  );
}

function LinkedOpportunities({ interest }: { interest: Interest }) {
  const config = useConfig();
  const currency = config.data?.settings.base_currency ?? "INR";
  const linked = useOpportunities({ sales_interest_id: interest.id, dims: {} }, { skip: 0, limit: 100, sort: "-created" });
  const sameAccount = useOpportunities({ account_id: interest.account_id, dims: {} }, { skip: 0, limit: 200, sort: "-created" });
  const link = useLinkInterest();
  const unlink = useUnlinkInterest();
  const banner = usePageBanner();
  const [candidate, setCandidate] = React.useState("");
  const [pendingUnlink, setPendingUnlink] = React.useState<Opportunity | null>(null);
  const candidates = (sameAccount.data?.items ?? []).filter((o) => !o.sales_interest_id);
  const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not update the link.");

  return (
    <Card
      subtitle="One interest can lead to several opportunities. Links and unlinks are recorded in the history."
      actions={
        <div className="flex items-center gap-2">
          <NativeSelect aria-label="Opportunity to link" value={candidate} onChange={(e) => setCandidate(e.target.value)} wrapperClassName="w-72" className="h-9">
            <option value="">{candidates.length ? "Link an existing opportunity…" : "No unlinked deals on this account"}</option>
            {candidates.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} · {o.name}
              </option>
            ))}
          </NativeSelect>
          <Button
            size="sm"
            disabled={!candidate || link.isPending}
            onClick={() =>
              link.mutate(
                { id: interest.id, opportunityId: candidate },
                { onSuccess: () => (banner.showSuccess("Opportunity linked."), setCandidate("")), onError }
              )
            }
          >
            <Link2 className="size-3.5" /> Link
          </Button>
        </div>
      }
    >
      {linked.isError ? (
        <QueryErrorState error={linked.error} onRetry={() => linked.refetch()} />
      ) : linked.isPending ? (
        <LoadingState />
      ) : !linked.data.total ? (
        <EmptyState>No opportunities linked yet.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100">
          {linked.data.items.map((o) => (
            <li key={o.id} className="flex items-center gap-3 py-2.5">
              <Link href={`/opportunities/${o.id}`} className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-slate-800 hover:text-[#1a6fc4]">{o.name}</span>
                <span className="block text-xs text-slate-500">
                  {o.code} · {o.owner_name}
                </span>
              </Link>
              <StageBadge name={o.stage_name} color={o.stage_color} />
              <span className="w-28 text-right font-semibold tabular-nums">{formatMoney(o.value_base, currency)}</span>
              <Button variant="ghost" size="sm" aria-label="Unlink" onClick={() => setPendingUnlink(o)}>
                <Unlink className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmationDialog
        open={pendingUnlink !== null}
        onOpenChange={(open) => !open && setPendingUnlink(null)}
        title="Unlink opportunity?"
        message="The link is removed but stays recorded in the interest's history."
        confirmLabel="Unlink"
        onConfirm={() => {
          const target = pendingUnlink;
          setPendingUnlink(null);
          if (target) unlink.mutate({ id: interest.id, opportunityId: target.id }, { onSuccess: () => banner.showSuccess("Opportunity unlinked; history retained."), onError });
        }}
      />
    </Card>
  );
}

function History({ id }: { id: string }) {
  const history = useInterestHistory(id);
  if (history.isError) return <QueryErrorState error={history.error} onRetry={() => history.refetch()} />;
  if (history.isPending) return <LoadingState />;
  return (
    <Card>
      <ol className="space-y-3">
        {[...history.data].reverse().map((h) => (
          <li key={h.id} className="border-l-2 border-slate-100 pl-4">
            <div className="text-sm text-slate-800">{h.text}</div>
            <div className="text-xs text-slate-400">
              {formatDayMonYear(h.created_at)} · {h.created_by_name || "—"}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
