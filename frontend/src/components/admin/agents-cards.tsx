"use client";

import * as React from "react";
import Link from "next/link";
import { Download, Play } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { GatedButton } from "@/components/forms/gated-button";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Card, InfoList, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useAgentsAdmin, useRunReview, useUpdateAgentsAdmin, type AgentsAdmin, type AgentSwitch, type ReviewRun } from "@/lib/api/agents";
import { downloadFile } from "@/lib/download";
import { formatDateTime } from "@/lib/format-date";
import { usePageBanner } from "@/stores/page-banner";

// Administration → AI assistant → AI agents (docs/AI_AGENTS.md 11; designed by dev). The server settings come from the
// backend .env and are read-only here. CRM text goes to the model, so switching one on says so.

export function AgentsCards() {
  const admin = useAgentsAdmin();
  if (admin.isError) return <QueryErrorState error={admin.error} onRetry={() => admin.refetch()} />;
  if (admin.isPending) return <LoadingState />;
  const a = admin.data;
  const model = a.model ? `${a.model} (${a.provider})` : "Not set";
  const s = a.stats;
  const mail = Object.entries(s.mail_24h).map(([k, n]) => `${MAIL_OUTCOMES[k] ?? k} ${n}`);
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Capture agent" subtitle="Drafts records from text or email. Nothing is saved until the user confirms.">
        <InfoList
          rows={[
            ["Enabled on server", a.agents_enabled ? "Yes" : "No"],
            ["Model", model],
            ["Open drafts", s.drafts_open],
            ["Last 7 days", `${s.drafts_confirmed} confirmed, ${s.drafts_cancelled} cancelled, ${s.drafts_expired} expired`],
          ]}
        />
        <AgentToggle a={a} name="capture_agent_enabled" label="Allow the capture agent" server={a.agents_enabled} />
      </Card>
      <Card title="Weekly review" subtitle="Reads open deals and flags the ones whose story does not match. Read-only.">
        <InfoList
          rows={[
            ["Enabled on server", a.agents_enabled ? "Yes" : "No"],
            ["Schedule", a.review_schedule],
            ["Last run", <LastRun key="run" run={s.last_run} />],
            ["Flagged, 30 days", `${s.deals_flagged} deals: ${pct(s.applied_pct)} applied, ${pct(s.dismissed_pct)} dismissed`],
          ]}
        />
        <AgentToggle a={a} name="review_agent_enabled" label="Allow the weekly review" server={a.agents_enabled} />
        <RunNow a={a} />
      </Card>
      <Card title="Email channel" subtitle="Questions and capture requests sent to the assistant's mailbox.">
        <InfoList
          rows={[
            ["Enabled on server", a.mail_enabled ? "Yes" : "No"],
            ["Mailbox", a.mailbox || "Not set"],
            ["Last check", a.last_poll_at ? formatDateTime(a.last_poll_at) : "Not since the server started"],
            ...(a.last_poll_error ? ([["Problem", <span key="e" className="text-danger">{a.last_poll_error}</span>]] as [string, React.ReactNode][]) : []),
            ["Last 24 hours", mail.length ? mail.join(", ") : "No messages"],
          ]}
        />
        <AgentToggle a={a} name="email_channel_enabled" label="Answer email" server={a.mail_enabled} />
      </Card>
    </div>
  );
}

const MAIL_OUTCOMES: Record<string, string> = {
  question: "Questions",
  capture: "Records",
  rejected_sender: "Rejected senders",
  other: "Other",
  failed: "Failed",
};
const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v)}%`);

function LastRun({ run }: { run: ReviewRun | null }) {
  if (!run) return "Never";
  if (run.status === "running") return `Running since ${formatDateTime(run.started_at)}`;
  return (
    <span>
      {formatDateTime(run.started_at)}: {run.status === "failed" ? <span className="text-danger">failed</span> : `${run.deals ?? 0} deals of ${run.owners ?? 0} people`}
      {run.owner_id ? " (one person)" : ""}
      {run.error ? <span className="block text-xs text-danger">{run.error}</span> : null}
    </span>
  );
}

/** For testing: the weekly run at once, for everyone or one person. */
function RunNow({ a }: { a: AgentsAdmin }) {
  const run = useRunReview();
  const banner = usePageBanner();
  const [owner, setOwner] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState(false);
  const running = a.stats.last_run?.status === "running";
  const reason = !a.agents_enabled
    ? "Not enabled on the server."
    : !a.review_agent_enabled
      ? "Allow the weekly review first."
      : running
        ? "A review is running."
        : null;
  return (
    <div className="mt-4 space-y-3 border-t border-line-soft pt-4">
      <ResourcePicker className="h-10 text-sm" value={owner} placeholder="Everyone" onChange={setOwner} />
      <div className="flex flex-wrap gap-2">
        <GatedButton variant="outline" reason={reason} disabled={run.isPending} onClick={() => setAsking(true)}>
          {run.isPending || running ? <ButtonSpinner /> : <Play className="size-4" />}
          Run now
        </GatedButton>
        <Button
          variant="outline"
          onClick={() => downloadFile("/agents/admin/pilot-export", "ai-agents-pilot.xlsx").catch((e: Error) => banner.showError(e.message))}
        >
          <Download className="size-4" /> Pilot numbers
        </Button>
      </div>
      <ConfirmationDialog
        open={asking}
        onOpenChange={setAsking}
        title="Run the weekly review now?"
        message={
          owner
            ? "The open deals of this person, including their notes, go to the model. Only they get the result."
            : "The open deals of everyone with the permission, including their notes, go to the model, and they are notified as every week."
        }
        confirmLabel="Run now"
        confirmDisabled={run.isPending}
        onConfirm={() =>
          run.mutate(owner, {
            onSuccess: () => banner.showSuccess("The review has started. This card shows when it is finished."),
            onError: (err) => banner.showError(err.message),
            onSettled: () => setAsking(false),
          })
        }
      />
    </div>
  );
}

const TEXT: Record<AgentSwitch, { what: string; on: string; off: string }> = {
  capture_agent_enabled: {
    what: "the capture agent",
    on: "Text that permitted users send, and the CRM details needed to draft records, go to the model. Only switch it on where this is approved.",
    off: "Users can no longer create records from text or email. Open drafts are kept until they expire.",
  },
  review_agent_enabled: {
    what: "the weekly review",
    on: "Every week the open deals of permitted users, including their notes, go to the model. Only switch it on where this is approved.",
    off: "The weekly run is skipped. Past reviews stay.",
  },
  email_channel_enabled: {
    what: "the email channel",
    on: "The assistant answers email from active users, and only them.",
    off: "New messages stay unread in the mailbox until it is switched on again.",
  },
};

function AgentToggle({ a, name, label, server }: { a: AgentsAdmin; name: AgentSwitch; label: string; server: boolean }) {
  const update = useUpdateAgentsAdmin();
  const banner = usePageBanner();
  const [asking, setAsking] = React.useState<boolean | null>(null);
  const text = TEXT[name];
  const apply = (on: boolean) =>
    update.mutate(
      { [name]: on },
      {
        onSuccess: () => {
          if (on && !server) banner.showWarning("Allowed, but it is not enabled on the server yet.");
          else banner.showSuccess(`Switched ${on ? "on" : "off"} ${text.what}.`);
        },
        onError: (err) => banner.showError(err.message),
        onSettled: () => setAsking(null),
      },
    );
  return (
    <div className="mt-4 space-y-3 border-t border-line-soft pt-4">
      <label className="flex items-start gap-3">
        <Checkbox checked={a[name]} onCheckedChange={(v) => setAsking(v === true)} aria-describedby={`${name}-hint`} />
        <span>
          <span className="block text-sm font-medium text-ink">{label}</span>
          <span id={`${name}-hint`} className="block text-xs text-ink-muted">
            {server ? "Applies at once." : "It is not enabled on the server, so nothing happens until it is."}
          </span>
        </span>
      </label>
      {name === "email_channel_enabled" ? null : (
        <p className="text-xs text-ink-muted">
          Who can use it is set per role in{" "}
          <Link href="/roles" className="font-medium text-forecast-commit underline-offset-2 hover:underline">
            Role Management
          </Link>{" "}
          (AI agents). No role has it by default.
        </p>
      )}
      <ConfirmationDialog
        open={asking !== null}
        onOpenChange={(o) => (o ? undefined : setAsking(null))}
        title={`Switch ${asking ? "on" : "off"} ${text.what}?`}
        message={asking ? text.on : text.off}
        confirmLabel={asking ? "Switch on" : "Switch off"}
        confirmDisabled={update.isPending}
        onConfirm={() => asking !== null && apply(asking)}
      />
    </div>
  );
}
