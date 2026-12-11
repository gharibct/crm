"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Layers, SquareCheck, User } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { LoadingState } from "@/components/shared/page-shell";
import { DashboardHeader } from "@/components/shared/page-header";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TaskFormDrawer } from "@/components/tasks/task-form-drawer";
import { useHome, type HomeSummary } from "@/lib/api/home";
import { formatLongDate } from "@/lib/format-date";
import { useCan } from "@/stores/session";
import { ActivitySection, DealsSection, QuietSection, TasksSection } from "./home-sections";
import { PeopleTable } from "./people-table";
import { QuarterCard } from "./quarter-card";
import { OrdersSection } from "./waiting-section";

// Home (UX blue-glass redesign, upstream home.html 2026-11-30): a greeting header, then one layout per view.
// Salesperson: quota; my tasks | [deals, orders awaiting confirmation]; colleagues' activity.
// Sales Manager: quota; By salesperson; team overdue tasks | deals.
// Sales Head: quota; By sales team; largest deals | strategic accounts gone quiet.
// User decision 2026-12-11: no "Waiting on you", "Team activity this week" or "Quiet accounts".

type Dialog = "task" | null;

/** "Record something now" in the page header; the primary action last, on the right. Each opens the usual form.
 *  No Log activity here (user decision 2026-12-11): activities are logged from the record. */
function RecordActions({ onOpen }: { onOpen: (d: Exclude<Dialog, null>) => void }) {
  const router = useRouter();
  const can = {
    opportunity: useCan("opportunity.create"),
    contact: useCan("contact.create"),
    task: useCan("task.create"),
  };
  return (
    <div aria-label="Record something now" className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end">
      <GatedButton variant="outline" reason={can.opportunity ? null : "Your role doesn't create opportunities."} onClick={() => router.push("/opportunities/new")}>
        <Layers className="size-4" /> New opportunity
      </GatedButton>
      <GatedButton variant="outline" reason={can.contact ? null : "Your role doesn't create contacts."} onClick={() => router.push("/contacts/new")}>
        <User className="size-4" /> New contact
      </GatedButton>
      <GatedButton reason={can.task ? null : "Your role doesn't create tasks."} onClick={() => onOpen("task")}>
        <SquareCheck className="size-4" /> New task
      </GatedButton>
    </div>
  );
}

/** Two columns that flow on their own (cards as tall as their content); the last card of the shorter column grows
 *  to the other's bottom edge. Below xl everything is one column; on phones `order-*` sets the reading order. */
function Column({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-4 max-md:contents xl:col-span-6 [&>*:last-child]:flex-1">{children}</div>;
}

function Body({ data }: { data: HomeSummary }) {
  const quarter = <QuarterCard q={data.quarter} view={data.view} />;
  const people = data.people ? (
    <PeopleTable head={data.view === "head"} rows={data.people.rows} total={data.people.total} quarterLabel={data.quarter_label} pace={data.quarter.pace_pct} />
  ) : null;
  const grid = "grid grid-cols-1 items-start gap-4 xl:grid-cols-12";

  if (data.view === "salesperson") {
    // Phones: what to do first: tasks, deals, then the quota, orders, colleagues' activity.
    return (
      <div className={grid}>
        <div className="max-md:order-3 xl:col-span-12">{quarter}</div>
        <Column>
          <div className="max-md:order-1">
            <TasksSection data={data} />
          </div>
        </Column>
        <Column>
          <div className="max-md:order-2">
            <DealsSection data={data} />
          </div>
          <div className="max-md:order-4">
            <OrdersSection data={data} />
          </div>
        </Column>
        <div className="max-md:order-6 xl:col-span-12">
          <ActivitySection data={data} />
        </div>
      </div>
    );
  }
  if (data.view === "manager") {
    return (
      <div className={grid}>
        <div className="xl:col-span-12">{quarter}</div>
        <div className="xl:col-span-12">{people}</div>
        <Column>
          <TasksSection data={data} />
        </Column>
        <Column>
          <DealsSection data={data} />
        </Column>
      </div>
    );
  }
  return (
    <div className={grid}>
      <div className="xl:col-span-12">{quarter}</div>
      <div className="xl:col-span-12">{people}</div>
      <div className="self-stretch xl:col-span-8">
        <DealsSection data={data} />
      </div>
      <div className="self-stretch xl:col-span-4">
        <QuietSection data={data} />
      </div>
    </div>
  );
}

export function HomeView() {
  // The layout follows the caller's place in the reporting hierarchy (decided by the server); under "Work as" the
  // caller is the user being worked as.
  const home = useHome();
  const [dialog, setDialog] = React.useState<Dialog>(null);
  const close = () => setDialog(null);
  const d = home.data;
  const head = d?.view === "head";

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader
          greet
          meta={d ? `${formatLongDate(d.today)} · ${d.quarter_label}, week ${d.week} of ${d.weeks} · ${d.reporting_currency}` : ""}
          updatedAt={home.dataUpdatedAt || undefined}
          actions={d && !head ? <RecordActions onOpen={setDialog} /> : undefined}
        />

        {home.isPending ? (
          <LoadingState />
        ) : home.isError || !d ? (
          <QueryErrorState error={home.error} onRetry={() => home.refetch()} />
        ) : (
          <Body data={d} />
        )}
      </div>

      <TaskFormDrawer open={dialog === "task"} task={null} onClose={close} />
    </main>
  );
}
