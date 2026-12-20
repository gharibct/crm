"use client";

import * as React from "react";
import Link from "next/link";
import { PlugZap } from "lucide-react";

import { AgentConversations } from "@/components/admin/agent-conversations";
import { AgentsCards } from "@/components/admin/agents-cards";
import { McpCard } from "@/components/admin/mcp-card";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { FilterToolbar, SelectFilter } from "@/components/forms/filter-toolbar";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Card, InfoList, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AGENT_CALL_LABELS,
  CHANNEL_LABELS,
  QUESTION_TYPE_LABELS,
  STATUS_LABELS,
  useAssistantAdmin,
  useAssistantQueries,
  useTestAssistant,
  useUpdateAssistantAdmin,
  type AssistantStats,
  type AssistantTest,
  type QueryLogRow,
} from "@/lib/api/assistant";
import { MCP_TOOL_LABELS } from "@/lib/api/mcp";
import { formatDateTime, isoDaysFromToday } from "@/lib/format-date";
import { usePageBanner } from "@/stores/page-banner";

// Administration → AI assistant (docs/AI_ASSISTANT.md 9.5; designed by dev). The server settings come from the
// backend .env and are read-only here (the API key is never shown); the one switch is "Allow users to use Ask
// CRMpulse". Who may use it is the Ask CRMpulse › Use permission in Role Management.

const PAGE = 25;
type Period = "today" | "7d" | "30d" | "";
const PERIODS: Record<Exclude<Period, "">, { label: string; days: number }> = {
  today: { label: "Today", days: 0 },
  "7d": { label: "Last 7 days", days: 6 },
  "30d": { label: "Last 30 days", days: 29 },
};

export function AssistantTab() {
  const admin = useAssistantAdmin();
  if (admin.isError) return <QueryErrorState error={admin.error} onRetry={() => admin.refetch()} />;
  if (admin.isPending) return <LoadingState />;
  const a = admin.data;
  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Server configuration" subtitle="Set in the server's .env by the system administrator; read-only here.">
          <InfoList
            rows={[
              ["AI enabled on server", a.ai_enabled ? "Yes" : "No"],
              ["Provider", a.provider],
              ["Model", a.model],
              ["Server", a.base_url_host || "–"],
              ["Output mode", a.output_mode],
              [
                "Health",
                a.healthy ? (
                  <span className="text-success-strong">OK</span>
                ) : (
                  <span className="text-danger">{a.health_detail || "Not answering"}</span>
                ),
              ],
            ]}
          />
          <TestConnection enabled={a.ai_enabled} />
        </Card>
        <Card title="Use">
          <Switch enabled={a.assistant_enabled} configured={a.ai_enabled} />
          <p className="mt-4 text-xs text-ink-muted">
            Who can use it is set per role in{" "}
            <Link href="/roles" className="font-medium text-forecast-commit underline-offset-2 hover:underline">
              Role Management
            </Link>{" "}
            (Ask CRMpulse › Use).
          </p>
        </Card>
      </div>
      <Card title="Usage, last 7 days">
        <Stats s={a.stats_7d} />
      </Card>
      <McpCard />
      <AgentsCards />
      <AgentConversations />
      <QueryLog />
    </div>
  );
}

function Switch({ enabled, configured }: { enabled: boolean; configured: boolean }) {
  const update = useUpdateAssistantAdmin();
  const banner = usePageBanner();
  const [asking, setAsking] = React.useState<boolean | null>(null);
  const apply = (on: boolean) =>
    update.mutate(on, {
      onSuccess: () => {
        setAsking(null);
        if (on && !configured) banner.showWarning("Ask CRMpulse is allowed, but AI is not enabled on the server: users won't see it yet.");
        else banner.showSuccess(on ? "Ask CRMpulse switched on." : "Ask CRMpulse switched off.");
      },
      onError: (err) => banner.showError(err.message),
    });
  return (
    <>
      <label className="flex items-start gap-3">
        <Checkbox checked={enabled} onCheckedChange={(v) => setAsking(v === true)} aria-describedby="assistant-switch-hint" />
        <span>
          <span className="block text-sm font-medium text-ink">Allow users to use Ask CRMpulse</span>
          <span id="assistant-switch-hint" className="block text-xs text-ink-muted">
            {configured ? "Applies at once to everyone with the permission." : "AI is not enabled on the server, so users won't see it until it is."}
          </span>
        </span>
      </label>
      <ConfirmationDialog
        open={asking !== null}
        onOpenChange={(o) => (o ? undefined : setAsking(null))}
        title={asking ? "Switch on Ask CRMpulse?" : "Switch off Ask CRMpulse?"}
        message={
          asking
            ? "Users with the Ask CRMpulse permission will see the assistant."
            : "Users will no longer see the assistant. Their past questions are kept."
        }
        confirmLabel={asking ? "Switch on" : "Switch off"}
        confirmDisabled={update.isPending}
        onConfirm={() => asking !== null && apply(asking)}
      />
    </>
  );
}

function TestConnection({ enabled }: { enabled: boolean }) {
  const test = useTestAssistant();
  const [result, setResult] = React.useState<AssistantTest | null>(null);
  const banner = usePageBanner();
  return (
    <div className="mt-4 space-y-3 border-t border-line-soft pt-4">
      <Button
        variant="outline"
        disabled={!enabled || test.isPending}
        title={enabled ? undefined : "AI is not enabled on the server."}
        onClick={() =>
          test.mutate(undefined, {
            onSuccess: setResult,
            onError: (err) => banner.showError(err.message),
          })
        }
      >
        {test.isPending ? <ButtonSpinner /> : <PlugZap className="size-4" />}
        Test connection
      </Button>
      {!enabled ? <p className="text-xs text-ink-muted">Available once AI is enabled on the server.</p> : null}
      {result ? (
        <div className="space-y-1.5 text-xs">
          <p className={result.ok ? "text-success-strong" : "text-danger"}>
            {result.ok ? "Connected" : "Failed"}
            {result.ms != null ? ` in ${result.ms} ms` : ""} · “{result.question}”
          </p>
          {result.error ? <p className="text-danger">{result.error}</p> : null}
          {result.route ? (
            <pre className="overflow-x-auto rounded-control bg-surface-subtle p-3 text-ink">{JSON.stringify(result.route, null, 2)}</pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Stats({ s }: { s: AssistantStats }) {
  const pct = (v: number | null) => (v == null ? "–" : `${Math.round(v)}%`);
  const tiles: [string, string][] = [
    ["Questions", s.questions.toLocaleString()],
    ["Answered", pct(s.answered_pct)],
    ["Asked back", pct(s.clarify_pct)],
    ["Not supported", pct(s.unsupported_pct)],
    ["Failed", pct(s.failed_pct)],
    ["Average time", s.avg_ms == null ? "–" : `${(s.avg_ms / 1000).toFixed(1)} s`],
    ["Helpful / not", `${s.up} / ${s.down}`],
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
      {tiles.map(([k, v]) => (
        <div key={k} className="rounded-card border border-glass-line bg-glass-card p-3 shadow-card">
          <div className="text-xs text-ink-muted">{k}</div>
          <div className="mt-1 text-xl text-ink tabular-nums">{v}</div>
        </div>
      ))}
    </div>
  );
}

type LogRow = QueryLogRow & Record<string, unknown>;
const TYPE_LABELS: Record<string, string> = { ...MCP_TOOL_LABELS, ...AGENT_CALL_LABELS, ...QUESTION_TYPE_LABELS };

function QueryLog() {
  const [status, setStatus] = React.useState("");
  const [type, setType] = React.useState("");
  const [channel, setChannel] = React.useState("");
  const [user, setUser] = React.useState<string | null>(null);
  const [period, setPeriod] = React.useState<Period>("7d");
  const [skip, setSkip] = React.useState(0);
  const from = period ? isoDaysFromToday(-PERIODS[period].days) : "";
  const query = useAssistantQueries(
    { status, question_type: type, channel, user_id: user ?? "", date_from: from, date_to: period ? isoDaysFromToday(0) : "" },
    skip,
    PAGE,
  );
  const filtered = !!(status || type || channel || user || period !== "7d");
  const reset = () => {
    setStatus("");
    setType("");
    setChannel("");
    setUser(null);
    setPeriod("7d");
    setSkip(0);
  };
  const columns: RegisterColumn<LogRow>[] = [
    { key: "created_at", label: "Time", render: (r) => formatDateTime(r.created_at) },
    {
      key: "acting_user_name",
      label: "User",
      render: (r) =>
        r.signed_in_user_id !== r.acting_user_id ? `${r.acting_user_name} (by ${r.signed_in_user_name})` : r.acting_user_name,
    },
    { key: "channel", label: "Asked in", render: (r) => CHANNEL_LABELS[r.channel] ?? r.channel },
    {
      key: "question",
      label: "Question",
      // Claude never sends the question, only the tool call.
      render: (r) => r.question ?? <span className="text-ink-muted">{r.channel === "mcp" ? "Tool call" : "Not logged"}</span>,
    },
    { key: "question_type", label: "Type", render: (r) => (r.question_type ? (TYPE_LABELS[r.question_type] ?? r.question_type) : "–") },
    { key: "status", label: "Status", render: (r) => STATUS_LABELS[r.status] + (r.error_code ? ` (${r.error_code})` : "") },
    { key: "total_ms", label: "Time (ms)", align: "right", render: (r) => r.total_ms?.toLocaleString() ?? "–" },
    {
      key: "feedback",
      label: "Feedback",
      render: (r) => (r.feedback ? `${r.feedback === "up" ? "Helpful" : "Not helpful"}${r.feedback_note ? `: ${r.feedback_note}` : ""}` : "–"),
    },
  ];
  const data = query.data;
  return (
    <Card title="Question log" subtitle="Every question asked and every Claude connector call, newest first. Read-only.">
      <FilterToolbar active={filtered} onReset={reset} className="mb-4">
        <SelectFilter aria-label="Status filter" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }}>
          <option value="">Status [All]</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Asked in filter" value={channel} onChange={(e) => { setChannel(e.target.value); setSkip(0); }}>
          <option value="">Asked in [All]</option>
          {Object.entries(CHANNEL_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter width="lg" aria-label="Type filter" value={type} onChange={(e) => { setType(e.target.value); setSkip(0); }}>
          <option value="">Type [All]</option>
          {Object.entries(QUESTION_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectFilter>
        <div className="w-64">
          <ResourcePicker
            className="h-10 text-sm"
            value={user}
            activeOnly={false}
            placeholder="User [All]"
            onChange={(id) => {
              setUser(id);
              setSkip(0);
            }}
          />
        </div>
        <SelectFilter aria-label="Period filter" value={period} onChange={(e) => { setPeriod(e.target.value as Period); setSkip(0); }}>
          {(Object.keys(PERIODS) as Exclude<Period, "">[]).map((p) => (
            <option key={p} value={p}>
              {PERIODS[p].label}
            </option>
          ))}
          <option value="">All time</option>
        </SelectFilter>
      </FilterToolbar>
      {query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <LoadingState />
      ) : (
        <>
          <RegisterTable<LogRow> items={data!.items as LogRow[]} columns={columns} emptyLabel="No questions for these filters." />
          {data!.total > PAGE ? <PaginationBar skip={skip} limit={PAGE} total={data!.total} onPageChange={setSkip} /> : null}
        </>
      )}
    </Card>
  );
}
