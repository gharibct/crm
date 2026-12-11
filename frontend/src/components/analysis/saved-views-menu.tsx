"use client";

import * as React from "react";
import { Bookmark, ChevronDown, Trash2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ApiError } from "@/lib/api/client";
import { salesViewHooks, type SavedView, type SavedViewHooks } from "@/lib/api/analysis";
import { usePageBanner } from "@/stores/page-banner";

/** Filters a saved view keeps: everything but the record grid's search, sort and page. */
function viewFilters(f: UrlFilter): Record<string, string> {
  return Object.fromEntries(Object.entries(f).filter(([k, v]) => v && !["q", "sort", "skip"].includes(k)));
}

/** Saved views: the user's named filter sets (private to them). Open one, save the current filters, delete. */
export function SavedViewsMenu({
  filter,
  onOpen,
  hooks = salesViewHooks,
}: {
  filter: UrlFilter;
  onOpen: (f: UrlFilter) => void;
  /** The page's own views (Sales Insights by default). */
  hooks?: SavedViewHooks;
}) {
  const views = hooks.useList();
  const create = hooks.useCreate();
  const remove = hooks.useDelete();
  const banner = usePageBanner();
  const [saving, setSaving] = React.useState(false);
  const [name, setName] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<SavedView | null>(null);

  const save = () => {
    if (!name.trim()) {
      setError("Enter a name.");
      return;
    }
    create.mutate(
      { name: name.trim(), filters: viewFilters(filter) },
      {
        onSuccess: (v) => {
          banner.showSuccess(`View “${v.name}” saved.`);
          setSaving(false);
        },
        onError: (e) => setError(e instanceof ApiError ? e.message : "Could not save the view."),
      },
    );
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            <Bookmark className="size-4" /> Saved views <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {(views.data ?? []).map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => onOpen(Object.fromEntries(Object.entries(v.filters).map(([k, x]) => [k, Array.isArray(x) ? x.join(",") : x])))}>
              <span className="min-w-0 flex-1 truncate">{v.name}</span>
              <button
                type="button"
                aria-label={`Delete view ${v.name}`}
                className="grid size-6 place-items-center rounded-md text-ink-muted hover:bg-danger-soft hover:text-danger"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDeleting(v);
                }}
              >
                <Trash2 className="size-3.5" />
              </button>
            </DropdownMenuItem>
          ))}
          {views.data?.length === 0 ? <div className="px-2 py-1.5 text-xs text-ink-muted">No saved views yet.</div> : null}
          {views.isError ? <div className="px-2 py-1.5 text-xs text-danger">Could not load your views.</div> : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              setName("");
              setError(null);
              setSaving(true);
            }}
          >
            Save current view…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={saving} onOpenChange={setSaving}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save view</DialogTitle>
            <DialogDescription>Keeps the group by and every filter. Only you see your views; share the page link instead.</DialogDescription>
          </DialogHeader>
          <Field label="Name" htmlFor="view-name" required error={error ?? undefined}>
            <Input
              id="view-name"
              className="h-11"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save();
              }}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaving(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={create.isPending}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmationDialog
        open={!!deleting}
        onOpenChange={(o) => (o ? undefined : setDeleting(null))}
        title="Delete saved view?"
        message={`“${deleting?.name}” will be removed. The figures are not affected.`}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              banner.showSuccess(`View “${deleting.name}” deleted.`);
              setDeleting(null);
            },
            onError: () => banner.showError("Could not delete the view."),
          })
        }
      />
    </>
  );
}
