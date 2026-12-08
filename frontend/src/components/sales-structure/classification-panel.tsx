"use client";

import * as React from "react";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ExportButton } from "@/components/forms/export-button";
import { PagedGrid } from "@/components/forms/paged-grid";
import { ListDetail } from "@/components/shared/list-detail";
import { StatusBadge } from "@/components/forms/status-badge";
import { Card } from "@/components/shared/page-shell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import {
  isLineLevel,
  typeOptions,
  useDeleteClassification,
  useDeleteClassificationValue,
  useSaveClassificationValue,
  type Classification,
  type ClassificationValue,
  type SalesStructure,
} from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { FormDrawer, useDrawerSave } from "@/components/forms/form-drawer";

/** Sales Classifications as list + detail (decision 2026-11-23, replaces a grid of long cards): the classifications
 *  on the left with their value counts, the chosen one on the right with its details and a searchable table of
 *  values (filterable by the parent classification's value, when one is configured). Scales to long
 *  lists (SBU) and many classifications without tabs inside the tab. The values grid is read-only; values are
 *  added and edited in a right drawer (decision 2026-11-23). Designed by dev (docs/UI_REDESIGN.md). */
export function ClassificationPanel({
  structure,
  admin,
  onEdit,
}: {
  structure: SalesStructure;
  admin: boolean;
  onEdit: (c: Classification) => void;
}) {
  // System-defined first, then user-defined; each keeps its configured order.
  const list = [...structure.classifications].sort((a, b) => Number(b.is_system) - Number(a.is_system) || a.sort_order - b.sort_order);
  const [selectedId, setSelectedId] = React.useState<string | null>(list[0]?.id ?? null);
  const selected = list.find((c) => c.id === selectedId) ?? list[0];

  if (!selected) {
    return <p className="py-10 text-center text-sm text-ink-muted">No classifications yet.</p>;
  }
  return (
    <ListDetail
      label="Classifications"
      selectedId={selected.id}
      onSelect={setSelectedId}
      items={list.map((c) => {
        const parent = list.find((x) => x.id === c.depends_on_id);
        const active = c.values.filter((v) => v.is_active).length;
        const meta = [isLineLevel(c) ? "On line" : "Header", c.is_mandatory ? "Mandatory" : null, !c.is_active ? "Inactive" : null, parent ? `by ${parent.name}` : null];
        return { id: c.id, group: c.is_system ? "System-defined" : "User-defined", label: c.name, meta: meta.filter(Boolean).join(" · ") || c.code, count: active, inactiveCount: c.values.length - active };
      })}
    >
      <ClassificationDetail key={selected.id} c={selected} structure={structure} admin={admin} onEdit={() => onEdit(selected)} />
    </ListDetail>
  );
}

function ClassificationDetail({
  c,
  structure,
  admin,
  onEdit,
}: {
  c: Classification;
  structure: SalesStructure;
  admin: boolean;
  onEdit: () => void;
}) {
  const remove = useDeleteClassificationValue();
  const removeClassification = useDeleteClassification();
  const banner = usePageBanner();
  const parent = structure.classifications.find((x) => x.id === c.depends_on_id);
  // The backend also refuses (409) when any value is used by opportunities, targets or accounts.
  const dependant = structure.classifications.find((x) => x.depends_on_id === c.id);
  const [search, setSearch] = React.useState("");
  const [parentFilter, setParentFilter] = React.useState("");
  // Opens on active values only; inactive ones stay one Status choice away.
  const [status, setStatus] = React.useState<"" | "active" | "inactive">("active");
  // null = closed; "new" = add drawer; a value = edit drawer.
  const [editing, setEditing] = React.useState<ClassificationValue | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<ClassificationValue | null>(null);
  const [deletingClass, setDeletingClass] = React.useState(false);
  const run = (p: Promise<unknown>, ok: string) =>
    p.then(
      () => banner.showSuccess(ok),
      (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save."),
    );
  const parentName = (ids: string[]) =>
    ids.map((id) => parent?.values.find((v) => v.id === id)?.name).filter(Boolean).join(", ");

  // A short, fixed list per classification: filtered in the browser (the structure is loaded whole).
  const term = search.trim().toLowerCase();
  const rows = c.values.filter(
    (v) =>
      (!term || v.name.toLowerCase().includes(term) || v.code.toLowerCase().includes(term)) &&
      (!parentFilter ||
        (parentFilter === "any" ? v.parent_value_ids.length === 0 : v.parent_value_ids.includes(parentFilter))) &&
      (!status || (status === "active") === v.is_active),
  );
  const active = c.values.filter((v) => v.is_active).length;

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {c.name}
          <span className="font-mono text-xs font-normal text-ink-muted">{c.code}</span>
          <StatusBadge value={c.is_system ? "System-defined" : "User-defined"} />
          {c.is_mandatory ? <StatusBadge value="Mandatory" /> : null}
          {!c.is_active ? <StatusBadge value="Inactive" /> : null}
        </span>
      }
      subtitle={[
        c.description,
        parent ? `Values filtered by ${parent.name}` : null,
        dependant ? `Filters ${dependant.name}` : null,
        `${active} active of ${c.values.length}`,
      ]
        .filter(Boolean)
        .join(" · ")}
      actions={
        admin ? (
          <span className="flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={onEdit}>
              <Pencil className="size-3.5" /> Edit
            </Button>
            {/* System-defined classifications are never deleted: no button (decision 2026-12-02). */}
            {c.is_system ? null : (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Delete classification"
                title={dependant ? `${dependant.name} depends on this classification` : "Delete classification"}
                disabled={!!dependant || removeClassification.isPending}
                onClick={() => setDeletingClass(true)}
              >
                <Trash2 className="size-4" />
              </Button>
            )}
          </span>
        ) : undefined
      }
      bodyClassName="p-0"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-5 py-3">
        <label className="relative flex h-10 min-w-48 flex-1 items-center">
          <Search className="pointer-events-none absolute left-3 size-4 text-ink-muted" aria-hidden />
          <Input
            type="search"
            aria-label={`Search ${c.name}`}
            placeholder={`Search ${c.values.length} values`}
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        {parent ? (
          <NativeSelect
            aria-label={`Filter by ${parent.name}`}
            wrapperClassName="w-52"
            value={parentFilter}
            onChange={(e) => setParentFilter(e.target.value)}
          >
            <option value="">{parent.name} [All]</option>
            <option value="any">Linked to any {parent.name}</option>
            {parent.values.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <NativeSelect
          aria-label="Status"
          wrapperClassName="w-36"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="">Status [All]</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </NativeSelect>
        <ExportButton
          title={`${c.name} values`}
          columns={[
            { header: "Code", value: (v: ClassificationValue) => v.code },
            { header: "Name", value: (v) => v.name },
            ...(typeOptions(c).length ? [{ header: "Type", value: (v: ClassificationValue) => v.value_type }] : []),
            ...(parent ? [{ header: parent.name, value: (v: ClassificationValue) => parentName(v.parent_value_ids) || `Any ${parent.name}` }] : []),
            { header: "Description", value: (v) => v.description },
            { header: "Status", value: (v) => (v.is_active ? "Active" : "Inactive") },
          ]}
          rows={() => rows}
          disabled={!rows.length}
        />
        {admin ? (
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" /> Add value
          </Button>
        ) : null}
      </div>

      <PagedGrid
        rows={rows}
        rowKey={(v) => v.id}
        empty={c.values.length ? "No values match." : "No values yet."}
        // The filter toolbar (65px) and the footer note (37px) sit inside the card too.
        extra={102}
        resetKey={`${term}|${parentFilter}|${status}`}
        columns={[
          // Codes run up to 36 characters (e.g. Salesforce-imported offerings); w-72 fits them in the mono font, and
          // anything longer is cut with an ellipsis rather than running into the name.
          {
            key: "code",
            header: "Code",
            width: "w-72",
            className: "font-mono text-xs text-ink-muted",
            cell: (v) => <span className="block truncate" title={v.code}>{v.code}</span>,
          },
          {
            key: "name",
            header: "Name",
            cell: (v) => (
              <span className={cn("block truncate", v.is_active ? "text-ink" : "text-ink-muted")} title={v.description ?? undefined}>
                {v.name}
              </span>
            ),
          },
          ...(typeOptions(c).length
            ? [{ key: "type", header: "Type", width: "w-32", cell: (v: ClassificationValue) => <span className="block truncate text-ink-muted">{v.value_type || "—"}</span> }]
            : []),
          ...(parent
            ? [
                {
                  key: "parent",
                  header: parent.name,
                  width: "w-56",
                  cell: (v: ClassificationValue) => (
                    <span className="block truncate text-ink-muted">{parentName(v.parent_value_ids) || `Any ${parent.name}`}</span>
                  ),
                },
              ]
            : []),
          { key: "status", header: "Status", width: "w-28", cell: (v) => <StatusBadge value={v.is_active ? "Active" : "Inactive"} /> },
          ...(admin
            ? [
                {
                  key: "actions",
                  header: "Actions",
                  width: "w-24",
                  align: "right" as const,
                  cell: (v: ClassificationValue) => (
                    <>
                      <Button variant="ghost" size="icon" aria-label={`Edit ${v.name}`} onClick={() => setEditing(v)}>
                        <Pencil className="size-4" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Delete ${v.name}`} onClick={() => setDeleting(v)}>
                        <Trash2 className="size-4" />
                      </Button>
                    </>
                  ),
                },
              ]
            : []),
        ]}
      />
      <p className="border-t border-line-soft px-5 py-2.5 text-xs text-ink-muted">
        {rows.length === c.values.length ? `${c.values.length} values.` : `${rows.length} of ${c.values.length} values match.`}{" "}
        Values used by records cannot be deleted; deactivate them instead.
      </p>

      {editing ? (
        <ValueDrawer c={c} parent={parent} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      ) : null}
      <ConfirmationDialog
        open={!!deleting}
        onOpenChange={(o) => (o ? undefined : setDeleting(null))}
        title={`Delete ${deleting?.name ?? "value"}?`}
        message={`This removes the value from ${c.name}. It cannot be undone, and it is refused if any record uses it.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        confirmDisabled={remove.isPending}
        onConfirm={() => {
          const v = deleting;
          setDeleting(null);
          if (v) run(remove.mutateAsync(v.id), `${v.name} deleted.`);
        }}
      />
      <ConfirmationDialog
        open={deletingClass}
        onOpenChange={setDeletingClass}
        title={`Delete ${c.name}?`}
        message={`This removes the ${c.name} classification and all ${c.values.length} of its values. It cannot be undone. If any value is already used by records, deactivate the classification instead.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        confirmDisabled={removeClassification.isPending}
        onConfirm={() => {
          setDeletingClass(false);
          run(removeClassification.mutateAsync(c.id), "Classification deleted.");
        }}
      />
    </Card>
  );
}

/** Add / edit one classification value. Code and name are required. Parent links show only when the
 *  classification depends on another; none ticked = the value applies to every parent value. */
function ValueDrawer({
  c,
  parent,
  row,
  onClose,
}: {
  c: Classification;
  parent: Classification | undefined;
  row: ClassificationValue | null;
  onClose: () => void;
}) {
  const save = useSaveClassificationValue();
  const callbacks = useDrawerSave();
  const banner = usePageBanner();
  const [d, setD] = React.useState({
    code: row?.code ?? "",
    name: row?.name ?? "",
    description: row?.description ?? "",
    is_active: row?.is_active ?? true,
    value_type: row?.value_type ?? "",
    parent_value_ids: row?.parent_value_ids ?? [],
  });
  const types = typeOptions(c);
  const [errors, setErrors] = React.useState<{ code?: string; name?: string; type?: string }>({});
  const submit = () => {
    const missing = {
      code: d.code.trim() ? undefined : "Enter a code.",
      name: d.name.trim() ? undefined : "Enter a name.",
      type: !types.length || d.value_type ? undefined : "Select the type.",
    };
    setErrors(missing);
    if (missing.code || missing.name || missing.type) {
      banner.showWarning("Fill in the required fields.");
      document.getElementById(missing.code ? "val-code" : missing.name ? "val-name" : "val-type")?.focus();
      return;
    }
    const name = d.name.trim();
    save.mutate(
      {
        id: row?.id,
        classificationId: c.id,
        code: d.code.trim(),
        name,
        description: d.description.trim() || null,
        is_active: d.is_active,
        ...(types.length ? { value_type: d.value_type } : {}),
        ...(parent ? { parent_value_ids: d.parent_value_ids } : {}),
      },
      callbacks(onClose, row ? `${name} saved.` : `${name} added to ${c.name}.`),
    );
  };
  return (
    <FormDrawer
      title={row ? `Edit ${row.name}` : `New ${c.name} value`}
      description={`${c.name} values appear in Opportunity forms, filters, targets and reports. Inactive values stay on existing records but can no longer be chosen.`}
      onClose={onClose}
      pending={save.isPending}
      onSubmit={submit}
    >
      <Section title="Value">
        <Field label="Code" htmlFor="val-code" required error={errors.code}>
          <Input id="val-code" className="h-11" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} />
        </Field>
        <Field label="Name" htmlFor="val-name" required error={errors.name}>
          <Input id="val-name" className="h-11" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        {types.length ? (
          <Field label="Type" htmlFor="val-type" required error={errors.type}>
            <NativeSelect id="val-type" aria-invalid={errors.type ? true : undefined} value={d.value_type} onChange={(e) => setD({ ...d, value_type: e.target.value })}>
              <option value="">Select…</option>
              {types.map((t) => <option key={t} value={t}>{t}</option>)}
            </NativeSelect>
          </Field>
        ) : null}
        <Field label="Status">
          <label className="flex h-11 items-center gap-2 text-sm">
            <Checkbox checked={d.is_active} onCheckedChange={(x) => setD({ ...d, is_active: x === true })} /> Active
          </label>
        </Field>
        <Field label="Description" htmlFor="val-desc" className="col-span-2">
          <Input id="val-desc" className="h-11" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
        </Field>
        {parent ? (
          <Field label={`Applies to ${parent.name}`} className="col-span-2" hint={`None ticked = applies to every ${parent.name}.`}>
            <MultiSelectChecklist
              options={parent.values.map((p) => ({ value: p.id, label: p.name }))}
              value={d.parent_value_ids}
              onChange={(ids) => setD({ ...d, parent_value_ids: ids })}
              emptyLabel={`${parent.name} has no values.`}
            />
          </Field>
        ) : null}
      </Section>
    </FormDrawer>
  );
}
