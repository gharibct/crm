"use client";

import * as React from "react";
import Link from "next/link";
import { Trash2 } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useContacts } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import type { UseQueryResult } from "@tanstack/react-query";
import type { OpportunityContact, useSaveOpportunityContacts } from "@/lib/api/opportunities";
import { usePageBanner } from "@/stores/page-banner";

/** Contacts of the record's account with their (optional, several) roles in this lead / opportunity. Shared by both
 *  modules: the caller passes its own query and save mutation. */
export function SalesContactsEditor({
  owner: si,
  editable,
  current,
  save,
}: {
  owner: { id: string; account_id: string; account_name: string };
  editable: boolean;
  current: UseQueryResult<OpportunityContact[]>;
  save: ReturnType<typeof useSaveOpportunityContacts>;
}) {
  const cfg = useConfig().data;
  const accountContacts = useContacts({ account_id: si.account_id }, 0, 200);
  const banner = usePageBanner();
  const [draft, setDraft] = React.useState<OpportunityContact[] | null>(null);
  const [adding, setAdding] = React.useState("");

  if (current.isLoading) return <LoadingState />;
  if (current.isError) return <QueryErrorState error={current.error} onRetry={() => current.refetch()} />;
  const rows = draft ?? current.data ?? [];
  const roleOptions = lookupsOf(cfg, "CONTACT_ROLE").map((r) => ({ value: r.id, label: r.label }));
  const available = (accountContacts.data?.items ?? []).filter((c) => c.status === "Active" && !rows.some((r) => r.contact_id === c.id));
  const nameOf = (id: string) => rows.find((r) => r.contact_id === id)?.contact_name ?? accountContacts.data?.items.find((c) => c.id === id)?.full_name ?? "";

  const persist = () =>
    save.mutate(
      { id: si.id, contacts: rows },
      {
        onSuccess: () => {
          banner.showSuccess("Contacts and roles saved.");
          setDraft(null);
        },
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save the contacts."),
      }
    );

  return (
    <div className="space-y-3">
      {rows.length === 0 ? <EmptyState>No contacts linked yet.</EmptyState> : null}
      {rows.map((r) => (
        <div key={r.contact_id} className="rounded-lg border border-line p-3">
          <div className="flex items-center justify-between">
            <div>
              <Link href={`/contacts/${r.contact_id}`} className="font-semibold text-ink hover:underline">
                {nameOf(r.contact_id)}
              </Link>
              <span className="ml-2 text-xs text-ink-muted">{r.designation}</span>
              {r.status === "Inactive" ? <span className="ml-2"><StatusBadge value="Inactive" /></span> : null}
            </div>
            {editable ? (
              <Button variant="ghost" size="sm" aria-label="Remove contact" onClick={() => setDraft(rows.filter((x) => x.contact_id !== r.contact_id))}>
                <Trash2 className="size-4" />
              </Button>
            ) : null}
          </div>
          {editable ? (
            <div className="mt-2">
              <MultiSelectChecklist
                options={roleOptions}
                value={r.role_ids}
                onChange={(next) => setDraft(rows.map((x) => (x.contact_id === r.contact_id ? { ...x, role_ids: next } : x)))}
                emptyLabel="No contact roles configured."
              />
            </div>
          ) : (
            <p className="mt-1 text-xs text-ink-body">{r.roles?.length ? r.roles.join(", ") : "No role set"}</p>
          )}
        </div>
      ))}
      {editable ? (
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect aria-label="Add contact" wrapperClassName="w-72" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Add a contact of {si.account_name}…</option>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name} {c.designation ? `· ${c.designation}` : ""}
              </option>
            ))}
          </NativeSelect>
          <Button
            variant="outline"
            disabled={!adding}
            onClick={() => {
              setDraft([...rows, { contact_id: adding, role_ids: [] }]);
              setAdding("");
            }}
          >
            Add
          </Button>
          <div className="flex-1" />
          {draft ? (
            <>
              <Button variant="outline" onClick={() => setDraft(null)} disabled={save.isPending}>Discard</Button>
              <Button onClick={persist} disabled={save.isPending}>{save.isPending ? <ButtonSpinner /> : null}Save contacts</Button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
