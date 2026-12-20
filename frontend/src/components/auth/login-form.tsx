"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api/client";
import { useAuthConfig, useLogin } from "@/lib/api/auth";
import { homeRouteFor } from "@/lib/menu-config";
import { takeReturnPath } from "@/lib/return-path";
import { useSession } from "@/stores/session";

export function LoginForm() {
  const router = useRouter();
  const [showPassword, setShowPassword] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const authConfig = useAuthConfig();
  const login = useLogin();
  const setSessionUser = useSession((s) => s.signIn);

  // auth_type="no_password": the identifier just has to resolve to an active
  // user, the password box is ignored. auth_type="password": both are checked
  // server-side (see backend/app/api/v1/endpoints/auth.py).
  const passwordRequired = authConfig.data?.auth_type === "password";

  const signIn = () => {
    setError(null);
    if (!email.trim()) {
      setError("Enter your corporate email or LDAP username.");
      return;
    }
    if (passwordRequired && !password) {
      setError("Enter your password.");
      return;
    }
    login.mutate(
      { identifier: email.trim(), password },
      {
        onSuccess: (user) => {
          setSessionUser(user);
          router.push(takeReturnPath() ?? homeRouteFor(user.permissions));
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 401) {
            setError(passwordRequired ? "Invalid email or password." : "Sign-in failed. Try again.");
          } else if (err instanceof ApiError && err.status === 404) {
            setError("No active user found for that identifier.");
          } else {
            setError("Sign-in failed. Try again.");
          }
        },
      },
    );
  };

  if (authConfig.isPending) {
    return null;
  }

  if (authConfig.data?.auth_type === "entra") {
    return (
      <div>
        <h2 className="text-3xl font-bold tracking-tight text-ink">
          Sign In
        </h2>

        <p className="mt-4 text-sm text-ink-body">
          This app signs in through your organization&apos;s Microsoft account.
        </p>

        <Button
          type="button"
          onClick={() => {
            window.location.href = "/api/v1/auth/entra/login";
          }}
          className="mt-8 h-12 w-full rounded-lg bg-login-button text-sm font-semibold tracking-[0.08em] text-white uppercase hover:bg-login-button-hover"
        >
          Sign in with Microsoft
        </Button>
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-3xl font-bold tracking-tight text-ink">
        Sign In
      </h2>

      <form
        className="mt-10"
        onSubmit={(e) => {
          e.preventDefault();
          signIn();
        }}
      >
        <div>
          <Label
            htmlFor="email"
            className="text-sm font-semibold text-ink"
          >
            Corporate Email
          </Label>
          <div className="relative mt-2">
            <Mail className="absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-field-placeholder" />
            <Input
              id="email"
              type="email"
              placeholder="name@company.com"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-12 rounded-lg bg-surface-subtle pl-11 text-ink placeholder:text-field-placeholder"
            />
          </div>
        </div>

        {error ? <p className="mt-3 text-sm font-medium text-red-600">{error}</p> : null}

        <div className="mt-6">
          <div className="flex items-center justify-between">
            <Label
              htmlFor="password"
              className="text-sm font-semibold text-ink"
            >
              Password
            </Label>
          </div>
          <div className="relative mt-2">
            <Lock className="absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-field-placeholder" />
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              placeholder="••••••••"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 rounded-lg bg-surface-subtle pr-12 pl-11 text-ink placeholder:text-field-placeholder"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-muted hover:text-ink-body"
            >
              {showPassword ? (
                <EyeOff className="size-5" />
              ) : (
                <Eye className="size-5" />
              )}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          className="mt-8 h-12 w-full gap-2 rounded-lg bg-login-button text-sm font-semibold tracking-[0.08em] text-white uppercase hover:bg-login-button-hover"
        >
          Sign in
          <ArrowRight className="size-4" />
        </Button>
      </form>
    </div>
  );
}
