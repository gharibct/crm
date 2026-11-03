"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Pencil, Plus, Search, Sparkles, Trash2, UserX } from "lucide-react";

import { RecordActivities } from "@/components/activities/activity-timeline";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { Card, InfoList, KpiRow, KpiTile, LoadingState, PageShell, QuickViews, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { RecordTasks } from "@/components/tasks/task-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SELLING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { lookupLabel, lookupsOf, useConfig } from "@/lib/api/config";
import { LEAD_STATUSES, useDeleteLead, useLead, useLeadSummary, useLeads, useUpdateLead, type Lead, type LeadStatus } from "@/lib/api/leads";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";
import { ConvertLeadDialog } from "./convert-lead-dialog";
import { LeadFormDrawer } from "./lead-form-drawer";
import { StatusBadge } from "@/components/forms/status-badge";

const PAGE_SIZE = 20;

export function LeadsView() {
  const router = useRouter();
  const role = useRole();
  const config = useConfig();
  const [status, setStatus] = React.useState<string>("open");
  const [sourceId, setSourceId] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [skip, setSkip] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const debounced = useDebouncedValue(search, 300);
  const list = useLeads({ search: debounced, status, sourceId, skip, limit: PAGE_SIZE });
  const summary = useLeadSummary();
  const counts = summary.data ?? {};
  const count = (s: LeadStatus) => counts[s] ?? 0;
  const open = count("New") + count("Contacted") + count("Qualified");
  const decided = count("Converted") + count("Unqualified");
  const canCreate = !!role && SELLING_ROLES.includes(role);
  const pick = (s: string) => {
    setStatus(s);
    setSkip(0);
  };

  const columns: RegisterColumn<Lead>[] = [
    {
      key: "name",
      label: "Lead",
      render: (l) => (
        <div>
          <div className="font-semibold">{l.name}</div>
          <div className="text-xs text-slate-500">{l.designation}</div>
        </div>
      ),
    },
    { key: "company", label: "Company" },
    { key: "source_id", label: "Source", render: (l) => lookupLabel(config.data, l.source_id) },
    { key: "owner_name", label: "Owner" },
    { key: "status", label: "Status", badge: true },
    { key: "created_at", label: "Created", render: (l) => formatDayMonYear(l.created_at) },
  ];

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Leads" }]}
      title="Leads"
      subtitle="Prospects to qualify and convert into accounts, contacts and opportunities."
      actions={
        <Button onClick={() => setCreating(true)} disabled={!canCreate} title={canCreate ? undefined : "Only sales roles create leads"}>
          <Plus className="size-4" /> New lead
        </Button>
      }
    >
      <KpiRow>
        <KpiTile tone="blue" label="Open leads" value={open} sub={`${count("New")} new · ${count("Contacted")} contacted`} onClick={() => pick("open")} />
        <KpiTile tone="violet" label="Ready to convert" value={count("Qualified")} sub="Qualified leads" onClick={() => pick("Qualified")} />
        <KpiTile
          tone="green"
          label="Conversion rate"
          value={`${decided ? Math.round((count("Converted") / decided) * 100) : 0}%`}
          sub={`${count("Converted")} converted · ${count("Unqualified")} unqualified`}
          onClick={() => pick("Converted")}
        />
        <KpiTile tone="slate" label="All leads" value={Object.values(counts).reduce((a, b) => a + b, 0)} onClick={() => pick("")} />
      </KpiRow>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <QuickViews
          options={[
            { value: "open", label: "Open", count: open },
            ...LEAD_STATUSES.map((s) => ({ value: s as string, label: s, count: count(s) })),
            { value: "", label: "All" },
          ]}
          value={status}
          onChange={pick}
        />
        <div className="relative w-64">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            aria-label="Search leads"
            placeholder="Search name, company, email…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setSkip(0);
            }}
            className="h-11 pl-9"
          />
        </div>
        <NativeSelect aria-label="Source" value={sourceId} onChange={(e) => (setSourceId(e.target.value), setSkip(0))} wrapperClassName="w-48">
          <option value="">All sources</option>
          {lookupsOf(config.data, "LEAD_SOURCE", true).map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : (
        <>
          <RegisterTable items={list.data.items} columns={columns} emptyLabel="No leads match." onRowClick={(l) => router.push(`/leads/${l.id}`)} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <LeadFormDrawer open={creating} lead={null} onClose={() => setCreating(false)} onSaved={(l) => router.push(`/leads/${l.id}`)} />
    </PageShell>
  );
}

const PATH: LeadStatus[] = ["New", "Contacted", "Qualified", "Converted"];
type Tab = "details" | "activities" | "tasks" | "files";

export function LeadDetailView({ id }: { id: string }) {
  const router = useRouter();
  const role = useRole();
  const config = useConfig();
  const lead = useLead(id);
  const update = useUpdateLead();
  const remove = useDeleteLead();
  const banner = usePageBanner();
  const [tab, setTab] = React.useState<Tab>("details");
  const [editing, setEditing] = React.useState(false);
  const [converting, setConverting] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  if (lead.isError)
    return (
      <ScreenState>
        <QueryErrorState error={lead.error} onRetry={() => lead.refetch()} />
      </ScreenState>
    );
  if (lead.isPending)
    return (
      <ScreenState>
        <LoadingState />
      </ScreenState>
    );
  const l = lead.data;
  const converted = l.status === "Converted";
  const setStatus = (status: LeadStatus) =>
    update.mutate(
      { id: l.id, status },
      {
        onSuccess: () => banner.showSuccess(`Lead marked ${status}.`),
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not update the lead."),
      }
    );
  const idx = PATH.indexOf(l.status);

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Leads", href: "/leads" }, { label: l.name }]}
      title={
        <span className="flex items-center gap-2">
          {l.name} <StatusBadge value={l.status} />
        </span>
      }
      subtitle={`${l.designation ? `${l.designation} · ` : ""}${l.company} · owner ${l.owner_name}`}
      actions={
        <>
          <Button variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Edit
          </Button>
          {!converted && l.status !== "Unqualified" ? (
            <Button variant="destructive" onClick={() => setStatus("Unqualified")}>
              <UserX className="size-4" /> Disqualify
            </Button>
          ) : null}
          {l.status === "Unqualified" ? (
            <Button variant="outline" onClick={() => setStatus("Contacted")}>
              Re-open
            </Button>
          ) : null}
          {!converted ? (
            <Button onClick={() => setConverting(true)} disabled={l.status !== "Qualified"} title={l.status !== "Qualified" ? "Qualify the lead before converting" : undefined}>
              <Sparkles className="size-4" /> Convert
            </Button>
          ) : null}
          {role === "ADMIN" && !converted ? (
            <Button variant="ghost" aria-label="Delete lead" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" />
            </Button>
          ) : null}
        </>
      }
    >
      {l.status !== "Unqualified" ? (
        <div className="mb-5 flex flex-wrap gap-2">
          {PATH.map((s, i) => (
            <button
              key={s}
              type="button"
              disabled={converted || s === "Converted" || i === idx}
              onClick={() => setStatus(s)}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold",
                i <= idx ? "border-[#8EBBE0] bg-[#E8F2FC] text-[#1a4a7a]" : "border-slate-200 text-slate-400 hover:text-slate-700",
                "disabled:cursor-default"
              )}
            >
              {i + 1}. {s}
            </button>
          ))}
        </div>
      ) : null}

      {converted ? (
        <Card title={`Converted on ${l.converted_at ? formatDayMonYear(l.converted_at) : "—"}`} className="mb-5 border-emerald-200 bg-emerald-50">
          <div className="grid gap-2 sm:grid-cols-3">
            {l.converted_account_id ? <ConvertedLink href={`/accounts/${l.converted_account_id}`} label="Account" /> : null}
            {l.converted_contact_id ? <ConvertedLink href={`/contacts/${l.converted_contact_id}`} label="Contact" /> : null}
            {l.converted_opportunity_id ? (
              <ConvertedLink href={`/opportunities/${l.converted_opportunity_id}`} label="Opportunity" />
            ) : l.converted_account_id ? (
              <Link
                href={`/opportunities?create=1&account=${l.converted_account_id}&lead=${l.id}&name=${encodeURIComponent(`${l.company} – `)}`}
                className="flex items-center gap-2 rounded-lg border border-dashed border-emerald-300 px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-white"
              >
                <Plus className="size-4" /> Create opportunity
              </Link>
            ) : null}
          </div>
        </Card>
      ) : null}

      <Tabs<Tab>
        tabs={[
          { id: "details", label: "Details" },
          { id: "activities", label: "Activities" },
          { id: "tasks", label: "Tasks" },
          { id: "files", label: "Attachments" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "details" ? (
        <Card>
          <InfoList
            rows={[
              ["Company", l.company],
              ["Designation", l.designation],
              ["Email", l.email],
              ["Phone", l.phone],
              ["Source", lookupLabel(config.data, l.source_id)],
              ["Owner", l.owner_name],
              ["Notes", l.notes],
              ["Remarks", l.remarks],
              ["Created", formatDayMonYear(l.created_at)],
            ]}
          />
        </Card>
      ) : null}
      {tab === "activities" ? (
        <RecordActivities query={{ contextType: "lead", contextId: l.id }} preset={{ contextType: "lead", contextId: l.id, label: `${l.name} · ${l.company}` }} />
      ) : null}
      {tab === "tasks" ? <RecordTasks contextType="lead" contextId={l.id} label={`${l.name} · ${l.company}`} /> : null}
      {tab === "files" ? (
        <Card>
          <AttachmentsPanel entityType="lead" entityId={l.id} />
        </Card>
      ) : null}

      <LeadFormDrawer open={editing} lead={l} onClose={() => setEditing(false)} />
      <ConvertLeadDialog lead={l} open={converting} onClose={() => setConverting(false)} />
      <ConfirmationDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete lead?"
        message={`${l.name} (${l.company}) will be removed.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={() =>
          remove.mutate(l.id, {
            onSuccess: () => {
              banner.showSuccess("Lead deleted.", { persistThroughNavigation: true });
              router.push("/leads");
            },
            onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not delete the lead."),
          })
        }
      />
    </PageShell>
  );
}

function ConvertedLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-800 shadow-sm hover:ring-1 hover:ring-emerald-300">
      {label} <ArrowRight className="ml-auto size-3.5 text-slate-400" />
    </Link>
  );
}
