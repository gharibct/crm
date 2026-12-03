"use client";

import * as React from "react";
import { CalendarClock, Flag } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AttentionFlag, DealRow } from "@/lib/api/analytics";
import { useUpdateTask } from "@/lib/api/engagement";
import type { HomeSummary, HomeTaskRow, HomeView } from "@/lib/api/home";
import { formatDayMon } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { UNDO_WINDOW_MS, usePageBanner } from "@/stores/page-banner";
import { HomeCard, Nb, Pill, RecordLink, Row, capitalize, plural, relativeDay } from "./home-parts";

// --- Tasks ------------------------------------------------------------------------------------------------------

function TaskDue({ r, done }: { r: HomeTaskRow; done: boolean }) {
  if (done) return <Pill tone="success">Done</Pill>;
  const d = r.days_overdue;
  if (d > 0) return <Pill tone="danger">{plural(d, "day")} overdue</Pill>;
  if (d === 0) return <Pill tone="warning">{r.kind === "task" ? "Due today" : r.kind === "activity" ? "Today" : "Follow-up today"}</Pill>;
  return <span className="text-xs whitespace-nowrap text-ink-muted">In {plural(-d, "day")}</span>;
}

const recordHref = (r: HomeTaskRow) =>
  r.kind === "task" ? `/tasks?open=${r.id}` : r.kind === "activity" ? "/activities" : r.kind === "lead_follow_up" ? `/leads/${r.id}` : `/opportunities/${r.id}`;

/** Ticking a task (UX Home): the row stays in the list as done and the toast offers Undo. Completed is final on the
 *  server, so the completion is sent only when the Undo window has passed (or the page is left). */
function useDelayedComplete() {
  const update = useUpdateTask();
  const banner = usePageBanner();
  const [ticked, setTicked] = React.useState<Record<string, HomeTaskRow>>({});
  const [sent, setSent] = React.useState<Set<string>>(new Set());
  const timers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const mutate = React.useRef(update.mutate);
  React.useEffect(() => {
    mutate.current = update.mutate;
  });

  const forget = React.useCallback((id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setTicked((t) => {
      const rest = { ...t };
      delete rest[id];
      return rest;
    });
  }, []);

  const commit = React.useCallback(
    (id: string) => {
      timers.current.delete(id);
      setSent((s) => new Set(s).add(id));
      mutate.current(
        { id, status: "Completed" },
        {
          onError: () => {
            forget(id);
            banner.showError("This task couldn't be completed from Home. Open it to add a note.");
          },
        },
      );
    },
    [banner, forget],
  );

  // Leaving the page within the Undo window completes what was ticked.
  React.useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const [id, timer] of pending) {
        clearTimeout(timer);
        mutate.current({ id, status: "Completed" });
      }
    };
  }, []);

  const tick = (r: HomeTaskRow) => {
    setTicked((t) => ({ ...t, [r.id]: r }));
    timers.current.set(r.id, setTimeout(() => commit(r.id), UNDO_WINDOW_MS));
    banner.showSuccess(`“${r.title}” completed.`, { undo: () => forget(r.id) });
  };
  return { ticked, sent, tick, untick: forget };
}

function MyTasks({ data }: { data: HomeSummary }) {
  const t = data.tasks!;
  const { ticked, sent, tick, untick } = useDelayedComplete();
  // Completed rows drop out of the server list; the ticked ones stay shown as done until the page is left.
  const rows = [...t.rows.filter((r) => !(r.kind === "task" && ticked[r.id])), ...Object.values(ticked)]
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .slice(0, 4);
  return (
    <HomeCard
      title="My tasks and follow-ups"
      subtitle={`${t.overdue} overdue · ${t.due_today} today`}
      empty="Nothing overdue or due this week."
      isEmpty={rows.length === 0}
    >
      {rows.map((r) => {
        const done = r.kind === "task" && !!ticked[r.id];
        const followUp = r.kind === "follow_up" || r.kind === "lead_follow_up";
        const icon =
          r.kind === "task" ? (
            <label className="grid size-10 cursor-pointer place-items-center">
              <input
                type="checkbox"
                className="size-4 accent-brand"
                checked={done}
                disabled={!r.can_progress || sent.has(r.id)}
                title={sent.has(r.id) ? "Completed: a completed task can't be reopened" : undefined}
                aria-label={done ? `Reopen ${r.title}` : `Mark ${r.title} complete`}
                onChange={() => (done ? untick(r.id) : tick(r))}
              />
            </label>
          ) : followUp ? (
            <span role="img" aria-label="Next step on an opportunity" title="Next step on an opportunity">
              <Flag className="size-4" />
            </span>
          ) : (
            <span role="img" aria-label="Planned activity" title="Planned activity">
              <CalendarClock className="size-4" />
            </span>
          );
        return (
          <Row
            key={`${r.kind}-${r.id}`}
            icon={icon}
            done={done}
            main={<RecordLink href={recordHref(r)}>{followUp && r.next_step ? r.next_step : r.title}</RecordLink>}
            caption={followUp ? `Next step · ${r.title}` : r.context}
            aside={<TaskDue r={r} done={done} />}
          />
        );
      })}
    </HomeCard>
  );
}

function TeamTasks({ data }: { data: HomeSummary }) {
  const t = data.tasks!;
  return (
    <HomeCard
      title="Team overdue tasks"
      subtitle={t.overdue ? `${t.overdue} overdue · oldest ${plural(t.oldest_overdue_days, "day")}` : "Nothing overdue"}
      empty="No task in the team is overdue."
      isEmpty={t.rows.length === 0}
    >
      {t.rows.map((r) => (
        <Row
          key={r.id}
          main={<RecordLink href={recordHref(r)}>{r.title}</RecordLink>}
          caption={
            <>
              <Nb>{r.assignee_name}</Nb>
              {r.context ? ` · ${r.context}` : ""}
            </>
          }
          aside={<Pill tone="danger">{plural(r.days_overdue, "day")} overdue</Pill>}
        />
      ))}
    </HomeCard>
  );
}

export function TasksSection({ data }: { data: HomeSummary }) {
  if (!data.tasks) return null;
  return data.view === "manager" ? <TeamTasks data={data} /> : <MyTasks data={data} />;
}

// --- Deals needing attention -------------------------------------------------------------------------------------

function flagTag(flag: AttentionFlag, r: DealRow): [string, "danger" | "warning"] {
  switch (flag) {
    case "past_close":
      return ["Close date passed", "danger"];
    case "no_next_step":
      return ["No next step", "danger"];
    case "stale_stage":
      return [`${r.days_in_stage} days in ${r.funnel_code ?? "stage"}`, "warning"];
    case "long_open":
      return [`Open ${r.days_open} days`, "warning"];
  }
}

const stageOf = (r: DealRow) => (r.funnel_code ? `${r.funnel_code} ${r.sub_stage_name}` : r.sub_stage_name);

function dealCaption(r: DealRow, view: HomeView): React.ReactNode {
  if (view === "salesperson") return stageOf(r);
  return (
    <>
      {view === "head" && r.manager_name ? <>{r.manager_name} · </> : null}
      <Nb>{r.owner_name}</Nb> · {stageOf(r)}
    </>
  );
}

export function DealsSection({ data }: { data: HomeSummary }) {
  const d = data.deals;
  const subtitle = {
    salesperson: `${d.attention_count} of your ${d.open_count} open · most urgent first`,
    manager: `${d.attention_count} of the team's ${d.open_count} open · largest first`,
    head: `${d.attention_count} across the company`,
  }[data.view];
  return (
    <HomeCard
      title={data.view === "head" ? "Largest deals needing attention" : "Deals needing attention"}
      subtitle={subtitle}
      empty="No open deal needs attention."
      isEmpty={d.rows.length === 0}
    >
      {d.rows.map((r) => (
        <Row
          key={r.id}
          main={<RecordLink href={`/opportunities/${r.id}`}>{r.name}</RecordLink>}
          caption={dealCaption(r, data.view)}
          tags={r.attention_flags.slice(0, 2).map((f) => {
            const [label, tone] = flagTag(f, r);
            return (
              <Pill key={f} tone={tone}>
                {label}
              </Pill>
            );
          })}
          aside={<span className="text-sm font-semibold text-ink tabular-nums">{formatMoney(r.value)}</span>}
        />
      ))}
    </HomeCard>
  );
}

// --- Quiet accounts -----------------------------------------------------------------------------------------------

export function QuietSection({ data, onLog }: { data: HomeSummary; onLog: (accountId: string, name: string) => void }) {
  const q = data.quiet;
  const n = q.stale_days;
  const copy = {
    salesperson: {
      title: "Quiet accounts",
      sub: `Accounts you own · no customer interaction for over ${n} days`,
      empty: `Every account you own was contacted in the last ${n} days.`,
    },
    manager: {
      title: "Quiet accounts",
      sub: `Team accounts with no contact for over ${n} days`,
      empty: `Every team account was contacted in the last ${n} days.`,
    },
    head: {
      title: "Strategic accounts gone quiet",
      sub: `No customer contact for over ${n} days`,
      empty: `Every strategic account was contacted in the last ${n} days.`,
    },
  }[data.view];
  return (
    <HomeCard title={copy.title} subtitle={copy.sub} empty={copy.empty} isEmpty={q.rows.length === 0}>
      {q.rows.map((a) => (
        <Row
          key={a.id}
          main={<RecordLink href={`/accounts/${a.id}`}>{a.name}</RecordLink>}
          caption={
            data.view === "salesperson" ? (
              `${a.status_label}${a.last_interaction_date ? ` · last contact ${formatDayMon(a.last_interaction_date)}` : ""}`
            ) : data.view === "manager" ? (
              <>
                <Nb>{a.owner_name}</Nb> · {a.status_label}
              </>
            ) : (
              <>
                {a.manager_name ? `${a.manager_name} · ` : ""}
                <Nb>{a.owner_name}</Nb> · {a.open_value > 0 ? `${formatMoney(a.open_value)} open` : a.status_label}
              </>
            )
          }
          aside={
            <>
              {a.never_contacted ? <Pill tone="danger">Never contacted</Pill> : <Pill tone="warning">{a.days_quiet} days</Pill>}
              {data.view === "salesperson" ? (
                <Button variant="outline" onClick={() => onLog(a.id, a.name)}>
                  Log activity
                </Button>
              ) : null}
            </>
          }
        />
      ))}
    </HomeCard>
  );
}

// --- Activity -----------------------------------------------------------------------------------------------------

export function ActivitySection({ data }: { data: HomeSummary }) {
  const a = data.activity;
  if (!a) return null;
  if (a.members) {
    return (
      <HomeCard
        title="Team activity this week"
        subtitle="Since Monday · customer-facing only · Low = 1 or fewer"
        empty="Nobody reports to you yet."
        isEmpty={a.members.length === 0}
      >
        {a.members.slice(0, 4).map((m) => (
          <Row
            key={m.user_id}
            main={m.name}
            caption={
              m.activities
                ? `${plural(m.accounts, "account")} · last activity ${m.last_activity ? relativeDay(m.last_activity, data.today, formatDayMon) : "—"}`
                : "No activity yet this week"
            }
            aside={
              <>
                {m.activities <= 1 ? <Pill tone="danger">Low</Pill> : null}
                <span className="min-w-[76px] text-right text-sm font-medium text-ink tabular-nums">
                  {m.activities} {m.activities === 1 ? "activity" : "activities"}
                </span>
              </>
            }
          />
        ))}
      </HomeCard>
    );
  }
  const rows = a.colleagues ?? [];
  return (
    <HomeCard
      title="Activity on your accounts"
      subtitle="By colleagues, last 7 days"
      empty="No colleague logged anything on your accounts in the last 7 days."
      isEmpty={rows.length === 0}
    >
      {rows.map((c) => (
        <Row
          key={c.id}
          main={<RecordLink href="/activities">{c.subject}</RecordLink>}
          caption={
            <>
              {c.account_name} · <Nb>{c.owner_name}</Nb>
            </>
          }
          aside={<span className="text-xs whitespace-nowrap text-ink-muted">{capitalize(relativeDay(c.activity_at, data.today, formatDayMon))}</span>}
        />
      ))}
    </HomeCard>
  );
}
