"use client";

import * as React from "react";
import { Plus, Search } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState, PageShell, QuickViews } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useActivities, type Activity, type ContextType } from "@/lib/api/engagement";
import { useSession } from "@/stores/session";
import { ActivityFormDrawer } from "./activity-form-drawer";
import { ActivityFeed } from "./activity-timeline";

const PAGE_SIZE = 20;
type View = "all" | "mine" | "upcoming" | "past";

export function ActivitiesView() {
  const config = useConfig();
  const userId = useSession((s) => s.user?.id);
  const [view, setView] = React.useState<View>("all");
  const [typeId, setTypeId] = React.useState("");
  const [contextType, setContextType] = React.useState<ContextType | "">("");
  const [search, setSearch] = React.useState("");
  const [skip, setSkip] = React.useState(0);
  const [drawer, setDrawer] = React.useState<{ open: boolean; activity: Activity | null }>({ open: false, activity: null });
  const debounced = useDebouncedValue(search, 300);

  const list = useActivities({
    createdBy: view === "mine" ? userId : undefined,
    when: view === "upcoming" ? "upcoming" : view === "past" ? "past" : "",
    typeId: typeId || undefined,
    contextType: contextType || undefined,
    search: debounced,
    skip,
    limit: PAGE_SIZE,
  });
  const reset = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setSkip(0);
  };

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Activities" }]}
      title="Activities"
      subtitle="Customer visits, calls, meetings and messages, each logged against one lead, opportunity, account or sales interest."
      actions={
        <Button onClick={() => setDrawer({ open: true, activity: null })}>
          <Plus className="size-4" /> Log activity
        </Button>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <QuickViews
          options={[
            { value: "all", label: "All" },
            { value: "mine", label: "Logged by me" },
            { value: "upcoming", label: "Upcoming" },
            { value: "past", label: "Past" },
          ]}
          value={view}
          onChange={reset(setView)}
        />
        <div className="relative w-64">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input aria-label="Search activities" placeholder="Search subject or notes…" value={search} onChange={(e) => reset(setSearch)(e.target.value)} className="h-11 pl-9" />
        </div>
        <NativeSelect aria-label="Type" value={typeId} onChange={(e) => reset(setTypeId)(e.target.value)} wrapperClassName="w-48">
          <option value="">All types</option>
          {lookupsOf(config.data, "ACTIVITY_TYPE", true).map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Context" value={contextType} onChange={(e) => reset(setContextType)(e.target.value as ContextType | "")} wrapperClassName="w-48">
          <option value="">Any record</option>
          <option value="opportunity">Opportunities</option>
          <option value="account">Accounts</option>
          <option value="lead">Leads</option>
          <option value="interest">Sales interests</option>
        </NativeSelect>
      </div>

      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : list.data.total === 0 ? (
        <EmptyState>No activities match.</EmptyState>
      ) : (
        <>
          <ActivityFeed items={list.data.items} showContext onEdit={(a) => setDrawer({ open: true, activity: a })} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <p className="mt-3 text-xs text-slate-400">
        Creators can edit or delete an activity for 7 days after logging it; after that it is read-only.
      </p>
      <ActivityFormDrawer open={drawer.open} activity={drawer.activity} onClose={() => setDrawer({ open: false, activity: null })} />
    </PageShell>
  );
}
