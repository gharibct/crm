"use client";

import * as React from "react";
import { LayoutGrid, TriangleAlert } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { InfoList, LoadingState } from "@/components/shared/page-shell";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";
import { useConsent, useConsentRequest, type Consent } from "@/lib/api/mcp";
import { APP_NAME } from "@/lib/app-config";

// The page Claude's sign-in opens (docs/MCP_SERVER.md 9.1; designed by dev). What decides who gets access is where the
// answer is sent (the redirect host), so that is shown; the name a local program gives itself is marked as unverified.

export function ConsentView({ req }: { req: string }) {
  const request = useConsentRequest(req);
  return (
    <main className="flex min-h-dvh flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg rounded-card border border-glass-line bg-glass-card p-6 shadow-card sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-control bg-brand text-white">
            <LayoutGrid className="size-5" aria-hidden />
          </span>
          <span className="text-lg font-semibold text-ink">{APP_NAME}</span>
          {request.data ? (
            <span className="ml-auto rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-ink ring-1 ring-line">
              {request.data.environment_label} environment
            </span>
          ) : null}
        </div>
        {!req ? (
          <EmptyState>Open this page from Claude: add the {APP_NAME} connector there and choose Connect.</EmptyState>
        ) : request.isError ? (
          <EmptyState>{problem(request.error)}</EmptyState>
        ) : request.isPending ? (
          <LoadingState />
        ) : (
          <Decision req={req} consent={request.data} />
        )}
      </div>
    </main>
  );
}

function problem(error: Error): string {
  if (error instanceof ApiError && error.status === 404) return "The Claude connector is not enabled on this server.";
  return error instanceof ApiError ? error.message : "This request couldn't be loaded. Go back to Claude and connect again.";
}

function Decision({ req, consent }: { req: string; consent: Consent }) {
  const decide = useConsent();
  // Stays set while the browser leaves for Claude, so the buttons can't be pressed twice.
  const [choice, setChoice] = React.useState<"allow" | "deny" | null>(null);
  const answer = (approve: boolean) => {
    setChoice(approve ? "allow" : "deny");
    decide.mutate(
      { req, approve },
      { onSuccess: ({ redirect }) => window.location.assign(redirect), onError: () => setChoice(null) },
    );
  };
  const blocked = consent.blocked_message;
  return (
    <>
      <h1 className="text-xl font-semibold text-ink">
        {consent.local ? "A program on this computer" : "Claude"} wants to read your {APP_NAME} data
      </h1>
      {consent.local ? (
        <div className="mt-4 flex gap-2.5 rounded-control border border-line bg-surface-subtle p-3 text-sm text-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p>
            It calls itself “{consent.client_name ?? "unnamed"}”, which {APP_NAME} can&apos;t verify. Allow it only if you just
            started this yourself, for example from Claude Code.
          </p>
        </div>
      ) : null}
      <div className="mt-5">
        <InfoList
          rows={[
            ["Access goes to", consent.local ? `${consent.redirect_host} (this computer)` : consent.redirect_host],
            ["Signed in as", consent.user_name],
          ]}
        />
      </div>
      <div className="mt-5 space-y-2 text-sm text-ink-body">
        <p>
          Read your sales figures, opportunities, leads, accounts and activities that you can see in {APP_NAME}. It cannot
          change anything.
        </p>
        <p>
          What Claude reads is sent to Anthropic to answer you. You can disconnect at any time in your profile menu, Connected
          apps.
        </p>
      </div>
      {blocked ? (
        <div className="mt-5">
          <EmptyState>{blocked}</EmptyState>
        </div>
      ) : null}
      {decide.isError ? <p className="mt-4 text-sm font-medium text-destructive">{problem(decide.error)}</p> : null}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" disabled={choice !== null} onClick={() => answer(false)}>
          {choice === "deny" ? <ButtonSpinner /> : null}
          Deny
        </Button>
        <Button disabled={choice !== null || !!blocked} title={blocked ?? undefined} onClick={() => answer(true)}>
          {choice === "allow" ? <ButtonSpinner /> : null}
          Allow
        </Button>
      </div>
    </>
  );
}
