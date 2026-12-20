"use client";

import * as React from "react";
import { toast } from "sonner";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState } from "@/components/shared/page-shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMcpGrants, useRevokeGrant, type McpGrant } from "@/lib/api/mcp";
import { APP_NAME } from "@/lib/app-config";
import { formatDateTime } from "@/lib/format-date";

// Profile menu → Connected apps (docs/MCP_SERVER.md 9.2; designed by dev): the signed-in person's own Claude
// connections, also under Work as (a connector always acts as the person who signed in).

export function ConnectedAppsDialog({ onClose }: { onClose: () => void }) {
  const grants = useMcpGrants();
  const revoke = useRevokeGrant();
  const [asking, setAsking] = React.useState<McpGrant | null>(null);
  return (
    <>
      <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Connected apps</DialogTitle>
            <DialogDescription>Apps that can read the {APP_NAME} data you can see. They cannot change anything.</DialogDescription>
          </DialogHeader>
          {grants.isError ? (
            <div className="space-y-3 text-center">
              <EmptyState>Your connected apps couldn&apos;t be loaded.</EmptyState>
              <Button variant="outline" onClick={() => grants.refetch()}>
                Try again
              </Button>
            </div>
          ) : grants.isPending ? (
            <LoadingState />
          ) : grants.data.length === 0 ? (
            <EmptyState>No connected apps. Connect from Claude: Settings, Connectors, {APP_NAME}.</EmptyState>
          ) : (
            <ul className="divide-y divide-line-soft">
              {grants.data.map((g) => (
                <li key={g.id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{g.client_name}</p>
                    <p className="text-xs text-ink-muted">
                      Connected {formatDateTime(g.connected_at)} ·{" "}
                      {g.last_used_at ? `last used ${formatDateTime(g.last_used_at)}` : "not used yet"}
                    </p>
                  </div>
                  <Button variant="outline" onClick={() => setAsking(g)}>
                    Disconnect
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmationDialog
        open={asking !== null}
        onOpenChange={(o) => (o ? undefined : setAsking(null))}
        title={`Disconnect ${asking?.client_name ?? "this app"}?`}
        message={`It can no longer read your ${APP_NAME} data. You can connect it again from Claude.`}
        confirmLabel="Disconnect"
        confirmDisabled={revoke.isPending}
        onConfirm={() =>
          asking &&
          revoke.mutate(asking.id, {
            onSuccess: () => toast.success("Disconnected."),
            onError: (err) => toast.error(err.message),
            onSettled: () => setAsking(null),
          })
        }
      />
    </>
  );
}
