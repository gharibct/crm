"use client";

import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { NextStepsCard } from "@/components/shared/next-steps-card";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useAccount } from "@/lib/api/accounts";
import { stageById, useConfig } from "@/lib/api/config";
import { useInitiativeContacts, type Initiative } from "@/lib/api/initiatives";
import { useOrders } from "@/lib/api/orders";
import { formatDayMonYear } from "@/lib/format-date";
import { nextStageAfter, nextStepsFor } from "@/lib/next-steps";
import type { ActionReasons } from "./initiative-actions";

// Right column of the initiative detail page (redesign 2026-11).

export function InitiativeSidePanel({
  si,
  reasons,
  onEdit,
  onMoveTo,
  onCreateOrder,
}: {
  si: Initiative;
  reasons: ActionReasons;
  onEdit: () => void;
  onMoveTo: (subStageId: string) => void;
  onCreateOrder: () => void;
}) {
  return (
    <aside aria-label="Summary" className="flex min-w-0 flex-col gap-3.5">
      <NextSteps si={si} reasons={reasons} onEdit={onEdit} onMoveTo={onMoveTo} onCreateOrder={onCreateOrder} />
      <AccountCard si={si} />
      <TeamCard si={si} reason={reasons.edit} onEdit={onEdit} />
    </aside>
  );
}

function NextSteps({
  si,
  reasons,
  onEdit,
  onMoveTo,
  onCreateOrder,
}: {
  si: Initiative;
  reasons: ActionReasons;
  onEdit: () => void;
  onMoveTo: (subStageId: string) => void;
  onCreateOrder: () => void;
}) {
  const cfg = useConfig().data;
  const won = si.stage_type === "won";
  const lost = si.stage_type === "lost";
  const contacts = useInitiativeContacts(si.id);
  const orders = useOrders({ initiative_id: si.id }, 0, 1, { enabled: won });
  const stage = stageById(cfg, si.sub_stage_id);
  const next = nextStageAfter(cfg, stage);

  if (si.disposition) {
    return <NextStepsCard steps={[]} intro={`Discontinued (${si.disposition}): no further steps.`} />;
  }

  const steps = nextStepsFor(stage, { si, contactCount: contacts.data?.length, orderCount: orders.data?.total });
  const intro = won
    ? "Deal won. Finish the handover."
    : lost
      ? "Deal lost. Capture what happened."
      : si.on_hold
        ? "On hold: resume it to move on."
        : next
          ? `To reach ${next.name}:`
          : null;

  const action = won ? (
    <GatedButton reason={reasons.createOrder} onClick={onCreateOrder} className="h-10 w-full">
      Create customer order <ArrowRight className="size-4" />
    </GatedButton>
  ) : !lost && next ? (
    <GatedButton reason={reasons.changeStage} onClick={() => onMoveTo(next.id)} className="h-10 w-full">
      {next.stage_type === "won" ? "Mark as won" : `Move to ${next.name}`} <ArrowRight className="size-4" />
    </GatedButton>
  ) : null;

  const notSet = <span className="font-semibold text-warning">Not set</span>;
  const footer = si.is_open ? (
    <>
      <div className="flex justify-between gap-3">
        <span className="text-ink-muted">Next step on record</span>
        <span className="text-right font-semibold text-ink">{si.next_step || notSet}</span>
      </div>
      <div className="flex justify-between gap-3">
        <span className="text-ink-muted">Next follow-up</span>
        <span className="font-semibold text-ink tabular-nums">{si.next_follow_up_date ? formatDayMonYear(si.next_follow_up_date) : notSet}</span>
      </div>
      <GatedButton reason={reasons.edit} variant="outline" onClick={onEdit} className="mt-1 h-8.5 w-full border-brand text-brand">
        Set next step &amp; follow-up
      </GatedButton>
    </>
  ) : null;

  return <NextStepsCard steps={steps} intro={intro} footer={footer} action={action} />;
}

function initials(name: string) {
  const words = name.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
}

function SideCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-xl border border-line bg-surface px-4 py-3.5">
      <h2 className="mb-2.5 text-[15px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function AccountCard({ si }: { si: Initiative }) {
  const account = useAccount(si.account_id);
  return (
    <SideCard title="Account">
      {account.isLoading ? (
        <LoadingState />
      ) : account.isError || !account.data ? (
        <QueryErrorState error={account.error} onRetry={() => account.refetch()} />
      ) : (
        <>
          <div className="flex items-center gap-3">
            <div className="flex size-9.5 flex-none items-center justify-center rounded-lg bg-brand-soft font-bold text-brand-dark">
              {initials(account.data.name)}
            </div>
            <div className="min-w-0">
              <Link href={`/accounts/${si.account_id}`} className="font-semibold text-link hover:underline">
                {account.data.name}
              </Link>
              <div className="text-xs text-ink-muted">
                {[account.data.vertical_name, account.data.geography_name, account.data.lifecycle_status].filter(Boolean).join(" · ")}
              </div>
            </div>
          </div>
          {account.data.account_status !== "Approved" ? (
            <div className="mt-2">
              <StatusBadge value={account.data.account_status} />
            </div>
          ) : null}
          <div className="mt-2.5 flex gap-2 text-sm font-semibold">
            <Link href={`/initiatives?account_id=${si.account_id}`} className="text-link hover:underline">
              Other initiatives
            </Link>
            <span className="text-field-border" aria-hidden>
              ·
            </span>
            <Link href={`/accounts/${si.account_id}`} className="text-link hover:underline">
              Account 360°
            </Link>
          </div>
        </>
      )}
    </SideCard>
  );
}

function TeamCard({ si, reason, onEdit }: { si: Initiative; reason: string | null; onEdit: () => void }) {
  return (
    <SideCard title="Team">
      <div className="flex items-center gap-2.5">
        <div className="flex size-8.5 flex-none items-center justify-center rounded-full bg-brand text-[13px] font-semibold text-white">
          {initials(si.owner_name)}
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-ink">{si.owner_name}</div>
          <div className="text-xs text-ink-muted">Sales owner{si.sales_team_name ? ` · ${si.sales_team_name}` : ""}</div>
        </div>
      </div>
      {si.contributors.length ? (
        <ul className="mt-2.5 flex flex-col gap-2 border-t border-line-soft pt-2.5">
          {si.contributors.map((c) => (
            <li key={`${c.user_id}-${c.role_id}`} className="flex items-center gap-2.5">
              <div className="flex size-7 flex-none items-center justify-center rounded-full bg-brand-soft text-[11px] font-semibold text-brand-dark">
                {initials(c.user_name ?? "")}
              </div>
              <div className="min-w-0 text-sm">
                <span className="font-medium text-ink">{c.user_name}</span>
                <span className="text-ink-muted"> · {c.role}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <GatedButton reason={reason} variant="outline" onClick={onEdit} className="mt-2.5 h-8 border-dashed border-field-border text-ink-body">
        <Plus className="size-4" /> Add contributor
      </GatedButton>
    </SideCard>
  );
}
