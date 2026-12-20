"use client";

import * as React from "react";
import Link from "next/link";
import { Copy } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { Card, InfoList, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useMcpAdmin, useRevokeAllGrants, useUpdateMcpAdmin, type McpAdmin } from "@/lib/api/mcp";
import { usePageBanner } from "@/stores/page-banner";

// Administration → AI assistant → Claude connector (docs/MCP_SERVER.md 9.3; designed by dev). Unlike Ask CRMpulse this
// sends CRM data to Claude, so the confirmation says so. Who may use it: Ask CRMpulse › Use from Claude.

export function McpCard() {
  const admin = useMcpAdmin();
  if (admin.isError) return <QueryErrorState error={admin.error} onRetry={() => admin.refetch()} />;
  return (
    <Card title="Claude connector (MCP)" subtitle="Lets Claude read CRM data as the signed-in user. Read-only.">
      {admin.isPending ? <LoadingState /> : <Body a={admin.data} />}
    </Card>
  );
}

function Body({ a }: { a: McpAdmin }) {
  const update = useUpdateMcpAdmin();
  const revokeAll = useRevokeAllGrants();
  const banner = usePageBanner();
  const [asking, setAsking] = React.useState<"on" | "off" | "revoke" | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(a.connector_url);
      banner.showSuccess("Connector URL copied.");
    } catch {
      banner.showError("The URL couldn't be copied. Select it and copy it by hand.");
    }
  };
  const confirm = () => {
    if (asking === "revoke") {
      revokeAll.mutate(undefined, {
        onSuccess: ({ revoked }) => banner.showSuccess(`Connections ended: ${revoked}.`),
        onError: (err) => banner.showError(err.message),
        onSettled: () => setAsking(null),
      });
      return;
    }
    const on = asking === "on";
    update.mutate(on, {
      onSuccess: () => {
        if (on && !a.server_enabled) banner.showWarning("Claude connector allowed, but it is not enabled on the server yet.");
        else banner.showSuccess(on ? "Claude connector switched on." : "Claude connector switched off.");
      },
      onError: (err) => banner.showError(err.message),
      onSettled: () => setAsking(null),
    });
  };
  const text = {
    on: {
      title: "Switch on the Claude connector?",
      message: "CRM data that a permitted user asks Claude about is sent to Anthropic. Only switch it on where this is approved.",
      label: "Switch on",
    },
    off: {
      title: "Switch off the Claude connector?",
      message: "Claude can no longer read CRM data for anyone. Connections are kept and work again when it is switched on.",
      label: "Switch off",
    },
    revoke: {
      title: "End all connections?",
      message: "Every user has to connect Claude again and allow access.",
      label: "Revoke all",
    },
  }[asking ?? "off"];

  return (
    <div className="space-y-5">
      <InfoList
        rows={[
          ["Enabled on server", a.server_enabled ? "Yes" : "No"],
          ["Environment", a.environment_label],
          [
            "Connector URL (for the Claude owner)",
            <span key="url" className="flex items-center gap-2">
              <span className="min-w-0 break-all">{a.connector_url}</span>
              <Button variant="outline" size="icon" aria-label="Copy connector URL" title="Copy" onClick={copy}>
                <Copy className="size-4" />
              </Button>
            </span>,
          ],
          ["Active connections", String(a.active_connections)],
        ]}
      />
      <label className="flex items-start gap-3">
        <Checkbox
          checked={a.mcp_enabled}
          onCheckedChange={(v) => setAsking(v === true ? "on" : "off")}
          aria-describedby="mcp-switch-hint"
        />
        <span>
          <span className="block text-sm font-medium text-ink">Allow Claude connector</span>
          <span id="mcp-switch-hint" className="block text-xs text-ink-muted">
            {a.server_enabled ? "Applies at once to everyone with the permission." : "It is not enabled on the server, so Claude can't connect until it is."}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-4">
        <Button
          variant="outline"
          disabled={a.active_connections === 0}
          title={a.active_connections === 0 ? "There are no active connections." : undefined}
          onClick={() => setAsking("revoke")}
        >
          Revoke all
        </Button>
        <p className="text-xs text-ink-muted">
          Who can use it is set per role in{" "}
          <Link href="/roles" className="font-medium text-forecast-commit underline-offset-2 hover:underline">
            Role Management
          </Link>{" "}
          (Ask CRMpulse › Use from Claude). No role has it by default.
        </p>
      </div>
      <ConfirmationDialog
        open={asking !== null}
        onOpenChange={(o) => (o ? undefined : setAsking(null))}
        title={text.title}
        message={text.message}
        confirmLabel={text.label}
        confirmDisabled={update.isPending || revokeAll.isPending}
        onConfirm={confirm}
      />
    </div>
  );
}
