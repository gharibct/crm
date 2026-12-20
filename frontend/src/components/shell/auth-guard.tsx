"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { rememberReturnPath } from "@/lib/return-path";
import { useSession } from "@/stores/session";

// No user in the session store (nothing signed in yet, or the persisted
// localStorage session was cleared) bounces to /login instead of rendering
// the app shell. See stores/session.ts.
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const user = useSession((s) => s.user);
  // useSession.persist is undefined during SSR (zustand omits it server-side);
  // hasHydrated() is a synchronous flag read once we're on the client, so it's
  // safe inside useState's lazy initializer as long as we don't touch `.persist`
  // before we know we're client-side.
  const [hydrated, setHydrated] = React.useState(() =>
    typeof window === "undefined" ? false : useSession.persist.hasHydrated()
  );

  React.useEffect(() => {
    return useSession.persist.onFinishHydration(() => setHydrated(true));
  }, []);

  React.useEffect(() => {
    // Read the store directly instead of trusting `user` from this render's
    // closure: the persist middleware writes the rehydrated user into the store a
    // tick before it flips hasHydrated(), so the render that first sees
    // hydrated=true can still hold a stale (pre-rehydration) `user`. Redirecting
    // off that stale read would log a valid session straight out after a reload.
    if (hydrated && !useSession.getState().user) {
      rememberReturnPath();
      router.replace("/login");
    }
  }, [hydrated, user, router]);

  if (!hydrated || !user) {
    return null;
  }

  return <>{children}</>;
}
