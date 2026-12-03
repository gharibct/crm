"use client";

import * as React from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { lookupsOf, type ConfigBundle } from "@/lib/api/config";
import type { Contributor } from "@/lib/api/opportunities";
import { useUsersByIds } from "@/lib/api/users";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

// New opportunity: contributors as a read-only table with Add and Edit (a popup), like the Opportunity Lines table
// (user decision 2026-12-01). Contributors get no booking credit. Designed by dev (docs/UI_REDESIGN.md register).

type Errors = Partial<Record<"user" | "role", string>>;

const errorsOf = (c: Contributor): Errors => ({
  ...(c.user_id ? {} : { user: "Select the person." }),
  ...(c.role_id ? {} : { role: "Select the contribution role." }),
});

function ContributorDialog({
  cfg,
  initial,
  title,
  saveLabel,
  onSave,
  onRemove,
  onClose,
}: {
  cfg: ConfigBundle;
  initial: Contributor;
  title: string;
  saveLabel: string;
  onSave: (c: Contributor) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const banner = usePageBanner();
  const [draft, setDraft] = React.useState<Contributor>(initial);
  const [invalid, setInvalid] = React.useState(false);
  const errors = invalid ? errorsOf(draft) : {};
  const submit = () => {
    const first = Object.values(errorsOf(draft))[0];
    if (first) {
      setInvalid(true);
      banner.showWarning(first);
      return;
    }
    onSave(draft);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Presales, delivery and others who work on the deal; no booking credit.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field label="Contributor" htmlFor="ct-dialog-user" required error={errors.user}>
            <ResourcePicker id="ct-dialog-user" value={draft.user_id || null} onChange={(id) => setDraft((d) => ({ ...d, user_id: id ?? "" }))} />
          </Field>
          <Field label="Role" htmlFor="ct-dialog-role" required error={errors.role}>
            <NativeSelect id="ct-dialog-role" aria-invalid={errors.role ? true : undefined} value={draft.role_id} onChange={(e) => setDraft((d) => ({ ...d, role_id: e.target.value }))}>
              <option value="">Select…</option>
              {lookupsOf(cfg, "CONTRIBUTOR_ROLE", true)
                .filter((r) => r.is_active || r.id === initial.role_id)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
            </NativeSelect>
          </Field>
        </div>
        <DialogFooter>
          {onRemove ? (
            <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={onRemove}>
              <Trash2 className="size-4" /> Remove contributor
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={submit}>
            {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ContributorDraftList({
  cfg,
  rows,
  onChange,
  invalid = false,
}: {
  cfg: ConfigBundle;
  rows: Contributor[];
  onChange: (rows: Contributor[]) => void;
  invalid?: boolean;
}) {
  const [editing, setEditing] = React.useState<number | "new" | null>(null);
  const users = useUsersByIds(rows.map((r) => r.user_id));
  const userName = (id: string) => users.data?.find((u) => u.id === id)?.full_name ?? "";
  const roleName = (id: string) => lookupsOf(cfg, "CONTRIBUTOR_ROLE", true).find((r) => r.id === id)?.label ?? "";
  const editingRow = typeof editing === "number" ? rows[editing] : undefined;
  return (
    <div className="flex flex-col gap-3">
      {rows.length ? (
        <div className="-mx-5 overflow-x-auto sm:-mx-6">
          <table className="w-full min-w-[520px] table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[6%]" />
              <col className="w-[48%]" />
              <col className="w-[40%]" />
              <col className="w-[6%]" />
            </colgroup>
            <thead>
              <tr>
                <SortTh label="#" />
                <SortTh label="Contributor" />
                <SortTh label="Role" />
                <th className="px-2.5 py-2.5 last:pr-6">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const bad = invalid && Object.keys(errorsOf(r)).length > 0;
                const name = userName(r.user_id);
                const role = roleName(r.role_id);
                return (
                  <tr key={i} className={cn("border-b border-line-soft", bad && "bg-danger-wash")}>
                    <td className={cn(TD, "text-ink-muted tabular-nums")}>{i + 1}</td>
                    <td className={cn(TD, "truncate font-medium text-ink")} title={name}>
                      {r.user_id ? name || "…" : <span className="font-normal text-danger">Missing</span>}
                    </td>
                    <td className={cn(TD, "truncate text-ink-body")} title={role}>
                      {role || <span className="text-danger">Missing</span>}
                    </td>
                    <td className={cn(TD, "text-right")}>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit contributor ${i + 1}`} title={`Edit contributor ${i + 1}`} onClick={() => setEditing(i)}>
                        <Pencil className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState>No contributors yet. Add presales, delivery or others who work on the deal.</EmptyState>
      )}
      <div>
        <Button type="button" onClick={() => setEditing("new")}>
          <Plus className="size-3.5" /> Add Contributor
        </Button>
      </div>
      {editing !== null ? (
        <ContributorDialog
          cfg={cfg}
          initial={editingRow ?? { user_id: "", role_id: "" }}
          title={editingRow ? `Edit contributor ${(editing as number) + 1}` : "Add Contributor"}
          saveLabel={editingRow ? "Save contributor" : "Add Contributor"}
          onSave={(c) => {
            onChange(editingRow ? rows.map((r, j) => (j === editing ? c : r)) : [...rows, c]);
            setEditing(null);
          }}
          onRemove={
            editingRow
              ? () => {
                  onChange(rows.filter((_, j) => j !== editing));
                  setEditing(null);
                }
              : undefined
          }
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
