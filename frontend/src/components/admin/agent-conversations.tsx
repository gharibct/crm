"use client";

import * as React from "react";

import { CaptureStatusChip } from "@/components/agents/draft-card";
import { FilterToolbar, SelectFilter } from "@/components/forms/filter-toolbar";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Card, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { CAPTURE_STATUS_LABELS, ENTITY_LABELS, useConversationLog, type ConversationLogRow } from "@/lib/api/agents";
import { CHANNEL_LABELS } from "@/lib/api/assistant";
import { formatDateTime } from "@/lib/format-date";

const PAGE = 25;
type Row = ConversationLogRow & Record<string, unknown>;
const COLUMNS: RegisterColumn<Row>[] = [
  { key: "created_at", label: "Started", render: (r) => formatDateTime(r.created_at) },
  { key: "user_name", label: "User" },
  { key: "channel", label: "Sent by", render: (r) => CHANNEL_LABELS[r.channel as keyof typeof CHANNEL_LABELS] ?? r.channel },
  { key: "items", label: "Draft", render: (r) => r.items.map((i) => ENTITY_LABELS[i]).join(", ") || "–" },
  { key: "turns", label: "Messages", align: "right" },
  { key: "status", label: "Status", render: (r) => <CaptureStatusChip status={r.status} /> },
  { key: "saved", label: "Saved", render: (r) => r.saved.join(", ") || "–" },
];

/** Administration → AI assistant → what the capture agent was used for. No message text: an administrator may have no
 *  access to the deals behind it. */
export function AgentConversations() {
  const [status, setStatus] = React.useState("");
  const [channel, setChannel] = React.useState("");
  const [user, setUser] = React.useState<string | null>(null);
  const [skip, setSkip] = React.useState(0);
  const query = useConversationLog({ status, channel, user_id: user ?? "" }, skip, PAGE);
  const change = (apply: () => void) => {
    apply();
    setSkip(0);
  };
  return (
    <Card title="Capture conversations" subtitle="Drafts made from text or email, newest first. The message text is not shown here.">
      <FilterToolbar
        active={!!(status || channel || user)}
        onReset={() =>
          change(() => {
            setStatus("");
            setChannel("");
            setUser(null);
          })
        }
        className="mb-4"
      >
        <SelectFilter width="lg" aria-label="Status filter" value={status} onChange={(e) => change(() => setStatus(e.target.value))}>
          <option value="">Status [All]</option>
          {Object.entries(CAPTURE_STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Sent by filter" value={channel} onChange={(e) => change(() => setChannel(e.target.value))}>
          <option value="">Sent by [All]</option>
          <option value="web">{CHANNEL_LABELS.web}</option>
          <option value="email">{CHANNEL_LABELS.email}</option>
        </SelectFilter>
        <div className="w-64">
          <ResourcePicker className="h-10 text-sm" value={user} activeOnly={false} placeholder="User [All]" onChange={(id) => change(() => setUser(id))} />
        </div>
      </FilterToolbar>
      {query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <LoadingState />
      ) : (
        <>
          <RegisterTable<Row> items={query.data.items as Row[]} columns={COLUMNS} emptyLabel="No conversations for these filters." />
          {query.data.total > PAGE ? <PaginationBar skip={skip} limit={PAGE} total={query.data.total} onPageChange={setSkip} /> : null}
        </>
      )}
    </Card>
  );
}
