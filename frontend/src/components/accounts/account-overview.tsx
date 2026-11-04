"use client";

import Link from "next/link";
import { Check, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { StatusBadge } from "@/components/forms/status-badge";
import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useContacts, type Account, type Contact } from "@/lib/api/accounts";
import { lookupsOf, useConfig } from "@/lib/api/config";
import type { Initiative } from "@/lib/api/initiatives";
import { useOrders } from "@/lib/api/orders";
import type { Page } from "@/lib/api/client";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Review item 11: the Overview tab. People we know here with key-role coverage, then the most
// recent initiatives and orders; each section links to its full tab.

const PREVIEW = 5;

type Query<T> = { isLoading: boolean; isError: boolean; error: unknown; data?: T; refetch: () => unknown };

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex items-baseline justify-between gap-2.5 px-5 pt-3.5 pb-2">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function LinkButton({ onClick, children, disabled }: { onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="text-sm font-semibold text-link hover:underline disabled:text-ink-muted disabled:no-underline">
      {children}
    </button>
  );
}

const initials = (c: Contact) => `${c.first_name[0] ?? ""}${c.last_name[0] ?? ""}`.toUpperCase();

function People({ account, canAddContact, onAddContact }: { account: Account; canAddContact: boolean; onAddContact: () => void }) {
  const cfg = useConfig().data;
  const contacts = useContacts({ account_id: account.id }, 0, 100);
  const active = (contacts.data?.items ?? []).filter((c) => c.status === "Active");
  const inactive = (contacts.data?.total ?? 0) - active.length;
  const keyRoles = lookupsOf(cfg, "CONTACT_ROLE").filter((r) => r.is_key_role);
  const held = new Set(active.map((c) => c.account_role_id).filter(Boolean));

  return (
    <Section title="People we know here" action={<LinkButton onClick={onAddContact} disabled={!canAddContact}>+ Add contact</LinkButton>}>
      <div className="px-5 pb-4">
        {contacts.isLoading ? (
          <LoadingState />
        ) : contacts.isError ? (
          <QueryErrorState error={contacts.error} onRetry={() => contacts.refetch()} />
        ) : active.length === 0 ? (
          <EmptyState>No active contacts yet.</EmptyState>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2">
            {active.map((c, i) => (
              <Link key={c.id} href={`/contacts/${c.id}`} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 hover:border-brand-border">
                <span
                  aria-hidden
                  className={cn("flex size-9 flex-none items-center justify-center rounded-full text-[13px] font-bold", i === 0 ? "bg-brand text-white" : "bg-brand-soft text-brand-dark")}
                >
                  {initials(c)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-ink">{c.full_name}</span>
                  <span className="block truncate text-xs text-ink-muted">{c.designation || "No designation"}</span>
                </span>
                {c.account_role ? (
                  <span className="flex-none rounded-full bg-brand-soft px-2 py-px text-[11px] font-bold text-brand-dark">{c.account_role}</span>
                ) : null}
              </Link>
            ))}
          </div>
        )}
        {keyRoles.length && contacts.data ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold text-ink-muted">Roles covered</span>
            {keyRoles.map((r) =>
              held.has(r.id) ? (
                <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 font-semibold text-brand-dark">
                  <Check className="size-3" aria-hidden /> {r.label}
                </span>
              ) : (
                <button
                  key={r.id}
                  type="button"
                  onClick={onAddContact}
                  disabled={!canAddContact}
                  title={`No active contact holds ${r.label}`}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-warning-border bg-warning-wash px-2 py-0.5 font-semibold text-warning disabled:cursor-default"
                >
                  <Plus className="size-3" aria-hidden /> {r.label}
                </button>
              )
            )}
          </div>
        ) : null}
        {inactive > 0 ? <p className="mt-2 text-xs text-ink-muted">{inactive} inactive {inactive === 1 ? "contact" : "contacts"} in the Contacts tab.</p> : null}
      </div>
    </Section>
  );
}

function closeNote(si: Initiative): string {
  if (si.stage_type === "won") return si.actual_close_date ? `Won ${formatDayMonYear(si.actual_close_date)}` : "Won";
  if (si.stage_type === "lost") return si.actual_close_date ? `Lost ${formatDayMonYear(si.actual_close_date)}` : "Lost";
  return si.expected_close_date ? `Close ${formatDayMonYear(si.expected_close_date)}` : "No close date";
}

const ROW = "grid grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_110px_130px] items-center gap-3 border-t border-line-soft px-5 py-2.5 text-[13px]";

function Initiatives({ query, onViewAll }: { query: Query<Page<Initiative>>; onViewAll: () => void }) {
  const items = query.data?.items ?? [];
  return (
    <Section title="Sales initiatives" action={query.data?.total ? <LinkButton onClick={onViewAll}>View all {query.data.total}</LinkButton> : null}>
      {query.isLoading ? (
        <LoadingState />
      ) : query.isError ? (
        <div className="px-5 pb-4"><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></div>
      ) : items.length === 0 ? (
        <div className="px-5 pb-4"><EmptyState>No Sales Initiatives yet.</EmptyState></div>
      ) : (
        <ul className="overflow-x-auto">
          {items.slice(0, PREVIEW).map((si) => (
            <li key={si.id} className={cn(ROW, "min-w-[560px]")}>
              <span className="min-w-0">
                <Link href={`/initiatives/${si.id}`} className="block truncate font-semibold text-ink hover:text-link hover:underline">{si.name}</Link>
                <span className="block truncate text-xs text-ink-muted">{si.code} · {si.owner_name}</span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                {si.stage_type === "open" ? <MainStatusBadge status={si.main_status} /> : null}
                <SubStageBadge name={si.sub_stage_name} stageType={si.stage_type} />
              </span>
              <span className="text-right font-semibold tabular-nums">{formatMoney(si.estimated_value_usd)}</span>
              <span className="text-right text-ink-muted tabular-nums">{closeNote(si)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Orders({ accountId, onViewAll }: { accountId: string; onViewAll: () => void }) {
  const query = useOrders({ account_id: accountId }, 0, PREVIEW);
  const items = query.data?.items ?? [];
  return (
    <Section title="Customer orders" action={query.data?.total ? <LinkButton onClick={onViewAll}>View all {query.data.total}</LinkButton> : null}>
      {query.isLoading ? (
        <LoadingState />
      ) : query.isError ? (
        <div className="px-5 pb-4"><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></div>
      ) : items.length === 0 ? (
        <div className="px-5 pb-4"><EmptyState>No customer orders yet.</EmptyState></div>
      ) : (
        <ul className="overflow-x-auto">
          {items.map((o) => (
            <li key={o.id} className={cn(ROW, "min-w-[560px]")}>
              <span className="min-w-0">
                <span className="block font-mono text-xs font-semibold">{o.code}</span>
                <span className="block truncate text-xs text-ink-muted">
                  {[o.customer_reference || "No PO yet", o.initiative_id ? `from ${o.initiative_name}` : "historical"].join(" · ")}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                <StatusBadge value={o.status} />
                <span className="text-xs text-ink-muted">{o.order_date ? `Ordered ${formatDayMonYear(o.order_date)}` : "Not ordered yet"}</span>
              </span>
              <span className="text-right font-semibold tabular-nums">{formatMoney(o.order_value, o.currency)}</span>
              <span className="text-right text-ink-muted tabular-nums">{o.currency === "USD" ? "USD" : formatMoney(o.order_value_usd)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function AccountOverview({
  account,
  initiatives,
  canAddContact,
  onAddContact,
  onShowTab,
}: {
  account: Account;
  initiatives: Query<Page<Initiative>>;
  canAddContact: boolean;
  onAddContact: () => void;
  onShowTab: (tab: "initiatives" | "orders") => void;
}) {
  return (
    <div className="flex flex-col gap-3.5">
      <People account={account} canAddContact={canAddContact} onAddContact={onAddContact} />
      <Initiatives query={initiatives} onViewAll={() => onShowTab("initiatives")} />
      <Orders accountId={account.id} onViewAll={() => onShowTab("orders")} />
    </div>
  );
}
