"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { ApiError } from "@/lib/api/client";
import { useMe } from "@/lib/api/auth";
import { APP_NAME } from "@/lib/app-config";
import { homeRouteFor } from "@/lib/menu-config";
import { takeReturnPath } from "@/lib/return-path";
import { useSession } from "@/stores/session";

// Landing spot for the backend's Entra callback redirect (entra_callback in
// backend/app/api/v1/endpoints/auth.py). By the time the browser lands here the
// session cookie is already set; this page fetches /auth/me to hydrate the
// session store, then routes home, mirroring login-form.tsx's success path.
export default function LoginCallbackPage() {
  const router = useRouter();
  const setSessionUser = useSession((s) => s.signIn);
  const me = useMe(true);

  React.useEffect(() => {
    if (!me.data) return;
    setSessionUser(me.data);
    router.replace(takeReturnPath() ?? homeRouteFor(me.data.permissions));
  }, [me.data, router, setSessionUser]);

  const error = me.isError
    ? me.error instanceof ApiError && me.error.status === 403
      ? `Your Microsoft account is not registered in ${APP_NAME}. Contact your administrator.`
      : "Sign-in could not be completed. Try again."
    : null;

  return (
    <div className="flex min-h-dvh flex-1 items-center justify-center bg-surface px-6 py-12">
      <div className="w-full max-w-md text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-login-from ring-1 ring-white/15">
          <ShieldCheck className="size-6 text-white" />
        </div>

        {error ? (
          <>
            <p className="mt-6 text-sm font-medium text-red-600">{error}</p>
            <a
              href="/login"
              className="mt-4 inline-block text-sm font-medium text-ink-body underline underline-offset-2 hover:text-ink"
            >
              Back to sign in
            </a>
          </>
        ) : (
          <p className="mt-6 text-sm text-ink-muted">Completing sign-in…</p>
        )}
      </div>
    </div>
  );
}
