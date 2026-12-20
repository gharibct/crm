"use client";

import Link from "next/link";

import { WithDraft, type DraftRef } from "@/components/agents/draft-prefill";
import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/lib/api/accounts";
import { useConfig } from "@/lib/api/config";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { useCan } from "@/stores/session";
import { AccountPageForm } from "./account-page-form";

// /accounts/new and /accounts/[id]/edit: the full-page account form (as the Opportunity New / Edit pages).

/** /accounts/new: the form in create mode; only sales roles create accounts (the API enforces it). */
export function NewAccountView({ draft }: { draft?: DraftRef }) {
  const config = useConfig();
  const structure = useSalesStructure();
  const canCreate = useCan("account.create");

  if (config.isLoading || structure.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (config.isError || structure.isError || !config.data || !structure.data) {
    const failed = config.isError ? config : structure;
    return <ScreenState><QueryErrorState error={failed.error} onRetry={() => failed.refetch()} /></ScreenState>;
  }
  if (!canCreate) {
    return (
      <PageShell crumbs={[{ label: "Accounts", href: "/accounts" }, { label: "New" }]} title="New account">
        <EmptyState>Only sales roles create accounts.</EmptyState>
      </PageShell>
    );
  }
  const [cfg, sales] = [config.data, structure.data];
  return <WithDraft source={draft}>{(prefill) => <AccountPageForm cfg={cfg} structure={sales} account={null} prefill={prefill} />}</WithDraft>;
}

/** /accounts/[id]/edit: the form in edit mode; an account the user can't edit shows why instead. */
export function EditAccountView({ id }: { id: string }) {
  const account = useAccount(id);
  const config = useConfig();
  const structure = useSalesStructure();

  if (account.isLoading || config.isLoading || structure.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  const failed = account.isError ? account : config.isError ? config : structure.isError ? structure : null;
  if (failed || !account.data || !config.data || !structure.data) {
    return <ScreenState><QueryErrorState error={failed?.error ?? null} onRetry={() => (failed ?? account).refetch()} /></ScreenState>;
  }
  const a = account.data;
  if (!a.can_edit) {
    return (
      <PageShell crumbs={[{ label: "Accounts", href: "/accounts" }, { label: a.code, href: `/accounts/${a.id}` }, { label: "Edit" }]} title={`Edit ${a.name}`}>
        <EmptyState>
          {a.account_status === "Pending Approval"
            ? "This account is waiting for approval. It can be edited again once it is approved or sent back."
            : "Only the owner, their manager or sales leadership can edit this account."}
        </EmptyState>
        <div className="mt-4">
          <Button asChild variant="outline">
            <Link href={`/accounts/${a.id}`}>Back to the account</Link>
          </Button>
        </div>
      </PageShell>
    );
  }
  // Keyed by the saved version, so a save (or someone else's) restarts the comparison.
  return <AccountPageForm key={a.updated_at} cfg={config.data} structure={structure.data} account={a} />;
}
