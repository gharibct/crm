"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Briefcase } from "lucide-react";
import { toast } from "sonner";

import { ResourcePicker } from "@/components/forms/resource-picker";
import { useWorkAs } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { homeRouteFor } from "@/lib/menu-config";
import { useSession } from "@/stores/session";

/** "Work as" for role administrators, for testing and simulating issues (not a sales feature): pick any active
 *  person and the app runs as them. The server switches the session, so the menu, actions, data visibility and Home
 *  are all theirs until you switch back (clear the picker, or "Back to …"). Sits at the top of the sidebar, above
 *  the Dashboards group (the redesign has no top header; user decision 2026-11-23). Hidden on the icon rail, where
 *  the picker cannot fit: expand the sidebar to switch. */
export function WorkAs({ rail = false }: { rail?: boolean }) {
  const user = useSession((s) => s.user);
  const signIn = useSession((s) => s.signIn);
  const workAs = useWorkAs();
  const queryClient = useQueryClient();
  const router = useRouter();
  if (!user || !user.can_work_as || rail) return null;
  const signedIn = user.signed_in_user;

  const switchTo = (userId: string | null) => {
    workAs.mutate(userId === signedIn?.id ? null : userId, {
      onSuccess: (session) => {
        // Every cached query belongs to the previous person; drop them so nothing leaks across.
        queryClient.clear();
        signIn(session);
        router.push(homeRouteFor(session.permissions));
        toast.success(session.signed_in_user ? `Working as ${session.full_name}` : "Back to your own session");
      },
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not switch user."),
    });
  };

  return (
    <div className="flex flex-col gap-1 px-1.5 pb-3">
      <label htmlFor="work-as" className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
        <Briefcase className="size-3.5" aria-hidden />
        Work as
      </label>
      <ResourcePicker
        id="work-as"
        value={user.id}
        initialLabel={signedIn ? user.full_name : `${user.full_name} (me)`}
        onChange={(id) => (id ? id !== user.id && switchTo(id) : signedIn && switchTo(null))}
        disabled={workAs.isPending}
        className="text-sm font-medium"
      />
      {signedIn ? (
        <button
          type="button"
          onClick={() => switchTo(null)}
          disabled={workAs.isPending}
          className="self-start text-xs font-medium text-brand hover:underline disabled:opacity-60"
        >
          Back to {signedIn.full_name}
        </button>
      ) : null}
    </div>
  );
}
