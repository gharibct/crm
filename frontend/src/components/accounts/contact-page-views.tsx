"use client";

import Link from "next/link";

import { WithDraft, type DraftRef } from "@/components/agents/draft-prefill";
import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useContact } from "@/lib/api/accounts";
import { useConfig } from "@/lib/api/config";
import { useCan } from "@/stores/session";
import { ContactPageForm, type ContactPreset } from "./contact-page-form";

// /contacts/new and /contacts/[id]/edit: the full-page contact form (as the account New / Edit pages).

/** /contacts/new: sales roles add contacts to accounts they can edit (the API enforces it). */
export function NewContactView({ preset, draft }: { preset?: ContactPreset; draft?: DraftRef }) {
  const config = useConfig();
  const canCreate = useCan("contact.create");
  if (config.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (config.isError) return <ScreenState><QueryErrorState error={config.error} onRetry={() => config.refetch()} /></ScreenState>;
  if (!canCreate) {
    return (
      <PageShell crumbs={[{ label: "Contacts", href: "/contacts" }, { label: "New" }]} title="New contact">
        <EmptyState>Only sales roles add contacts.</EmptyState>
      </PageShell>
    );
  }
  return <WithDraft source={draft}>{(prefill) => <ContactPageForm contact={null} preset={preset} prefill={prefill} />}</WithDraft>;
}

/** /contacts/[id]/edit: the form in edit mode; a contact the user can't edit shows why instead. */
export function EditContactView({ id }: { id: string }) {
  const contact = useContact(id);
  const config = useConfig();
  if (contact.isLoading || config.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  const failed = contact.isError ? contact : config.isError ? config : null;
  if (failed || !contact.data) {
    return <ScreenState><QueryErrorState error={failed?.error ?? null} onRetry={() => (failed ?? contact).refetch()} /></ScreenState>;
  }
  const c = contact.data;
  if (!c.can_edit) {
    return (
      <PageShell crumbs={[{ label: "Contacts", href: "/contacts" }, { label: c.code, href: `/contacts/${c.id}` }, { label: "Edit" }]} title={`Edit ${c.full_name}`}>
        <EmptyState>Only the account&apos;s owner, their manager or sales leadership can edit its contacts.</EmptyState>
        <div className="mt-4">
          <Button asChild variant="outline">
            <Link href={`/contacts/${c.id}`}>Back to the contact</Link>
          </Button>
        </div>
      </PageShell>
    );
  }
  // Keyed by the saved version, so a save (or someone else's) restarts the comparison.
  return <ContactPageForm key={c.updated_at} contact={c} />;
}
